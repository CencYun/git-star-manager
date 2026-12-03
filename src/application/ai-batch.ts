import {
  aiBatchControlSchema,
  aiBatchReviewSchema,
  type AiBatch,
  type AiBatchControl,
  type AiBatchItem,
  type AiBatchReview,
} from './ai-batch-types';
import {
  applyChanges,
  previewRecord,
  projectRef,
  type AiProjectRef,
} from './ai-tools';
import { result } from './idb-request';
import type {
  LocalSearchResult,
  RecordFields,
  StarManagementApplication,
  StarProject,
} from './types';
import { ApplicationError, validated } from './validation';
import { z } from 'zod';

export const aiBatchStore = 'ai-batches';
const batchSize = 3;

type ProjectSnapshot = { project: StarProject; contextRevision: string | null };
export interface AiProjectAccess {
  snapshot: StarManagementApplication['snapshot'];
  search: StarManagementApplication['search'];
  projectStores: string[];
  loadProject(tx: IDBTransaction, id: string): Promise<ProjectSnapshot>;
  writeRecord(
    tx: IDBTransaction,
    project: StarProject,
    fields: RecordFields,
  ): Promise<void>;
}
export type AiTransaction = <T>(
  stores: string[],
  mode: IDBTransactionMode,
  work: (tx: IDBTransaction) => Promise<T>,
  trackGist?: (value: T) => boolean,
) => Promise<T>;

type Generate = (
  project: StarProject,
  signal: AbortSignal,
) => Promise<Partial<RecordFields>>;
interface RunningBatch {
  controller: AbortController;
  operation?: Promise<void>;
}

export function batchScope({
  projects,
  query,
  total,
  completeness,
  coverage,
}: LocalSearchResult) {
  return {
    scopeRevision: crypto.randomUUID(),
    scope: { query, total, completeness, coverage },
    items: projects.map((project): AiBatchItem => ({
      project: projectRef(project),
      status: 'queued',
    })),
  };
}

function sameScope(expected: AiProjectRef, current: StarProject) {
  const { scope } = current;
  const previous = expected.scope;
  if (current.repository.platform !== expected.platform) return false;
  switch (scope.kind) {
    case 'platform-account':
      return (
        previous.kind === scope.kind && previous.accountId === scope.accountId
      );
    case 'pending-account':
      return (
        previous.kind === scope.kind &&
        previous.login === scope.login &&
        previous.platformUserId === scope.platformUserId
      );
    case 'unclaimed':
      return previous.kind === scope.kind && previous.id === scope.id;
  }
}

function errorCode(error: unknown) {
  return error instanceof ApplicationError ? error.code : 'ai-provider';
}

function interrupt(batch: AiBatch) {
  batch.status = 'interrupted';
  batch.items = batch.items.map((item) =>
    item.status === 'running'
      ? { project: item.project, status: 'interrupted' }
      : item,
  );
}

export function createAiBatches(
  transaction: AiTransaction,
  projects: AiProjectAccess,
  prepareRequest: (batch: AiBatch) => Promise<Generate>,
) {
  const active = new Map<string, RunningBatch>();

  async function withBatch<T>(
    id: string,
    work: (
      batch: AiBatch,
      tx: IDBTransaction,
      checkpoint: () => Promise<unknown>,
    ) => Promise<T>,
    stores: string[] = [],
    trackGist: (value: T) => boolean = () => false,
  ) {
    return transaction(
      [aiBatchStore, ...stores],
      'readwrite',
      async (tx) => {
        const store = tx.objectStore(aiBatchStore);
        const batch = await result<AiBatch | undefined>(store.get(id));
        if (!batch) throw new ApplicationError('not-found');
        const checkpoint = () => result(store.put(batch));
        if (
          !active.has(id) &&
          (batch.status === 'running' || batch.status === 'pausing')
        ) {
          interrupt(batch);
          await checkpoint();
        }
        return work(batch, tx, checkpoint);
      },
      trackGist,
    );
  }

  async function loadMember(tx: IDBTransaction, member: AiProjectRef) {
    try {
      const current = await projects.loadProject(tx, member.id);
      return sameScope(member, current.project) ? current : null;
    } catch (error) {
      if (error instanceof ApplicationError && error.code === 'not-found')
        return null;
      throw error;
    }
  }

  async function reserveGroup(id: string) {
    return withBatch(
      id,
      async (batch, tx, checkpoint) => {
        const group: { index: number; snapshot: ProjectSnapshot }[] = [];
        if (batch.status !== 'running') return group;
        for (const [index, item] of batch.items.entries()) {
          if (item.status !== 'queued') continue;
          const snapshot = await loadMember(tx, item.project);
          if (!snapshot) {
            batch.items[index] = {
              project: item.project,
              status: 'failed',
              error: 'conflict',
            };
            continue;
          }
          batch.items[index] = { project: item.project, status: 'running' };
          group.push({ index, snapshot });
          if (group.length === batchSize) break;
        }
        // A reservation is durable before any request can leave the device.
        await checkpoint();
        return group;
      },
      projects.projectStores,
    );
  }

  async function generateItem(
    id: string,
    index: number,
    snapshot: ProjectSnapshot,
    generate: Generate,
    signal: AbortSignal,
  ) {
    const { project, contextRevision } = snapshot;
    let output:
      | { suggestion: ReturnType<typeof previewRecord> }
      | { error: ApplicationError['code'] };
    try {
      signal.throwIfAborted();
      output = {
        suggestion: previewRecord(
          project,
          await generate(project, signal),
          contextRevision,
        ),
      };
    } catch (error) {
      output = { error: errorCode(error) };
    }
    if (signal.aborted) return;
    await withBatch(
      id,
      async (batch, tx, checkpoint) => {
        const item = batch.items[index];
        if (signal.aborted || item?.status !== 'running') return;
        if ('error' in output) {
          batch.items[index] = {
            ...item,
            status: 'failed',
            error: output.error,
          };
        } else {
          const { suggestion } = output;
          const current = await loadMember(tx, item.project);
          const stale =
            !current ||
            current.project.record.revision !== suggestion.revision ||
            current.contextRevision !== contextRevision;
          batch.items[index] = {
            ...item,
            status: 'generated',
            previewId: crypto.randomUUID(),
            suggestion: stale
              ? {
                  ...suggestion,
                  status: 'stale',
                  contextRevision,
                  changes: 'changes' in suggestion ? suggestion.changes : {},
                }
              : suggestion,
          };
        }
        await checkpoint();
      },
      projects.projectStores,
    );
  }

  async function run(id: string, plan: AiBatch, signal: AbortSignal) {
    try {
      while (!signal.aborted) {
        const proceed = await withBatch(id, async (batch, _tx, checkpoint) => {
          if (batch.status !== 'running' && batch.status !== 'pausing')
            return false;
          if (!batch.items.some((item) => item.status === 'queued')) {
            batch.status = 'finished';
          } else if (batch.status === 'pausing') {
            batch.status = 'paused';
          } else {
            return true;
          }
          await checkpoint();
          return false;
        });
        if (!proceed || signal.aborted) return;
        let generate: Generate;
        try {
          generate = await prepareRequest(plan);
        } catch (error) {
          await withBatch(id, async (batch, _tx, checkpoint) => {
            if (
              signal.aborted ||
              (batch.status !== 'running' && batch.status !== 'pausing')
            )
              return;
            batch.status = 'paused';
            batch.error = errorCode(error);
            await checkpoint();
          });
          return;
        }
        if (signal.aborted) return;
        const group = await reserveGroup(id);
        const settled = await Promise.allSettled(
          group.map(({ index, snapshot }) =>
            generateItem(id, index, snapshot, generate, signal),
          ),
        );
        if (settled.some((entry) => entry.status === 'rejected'))
          throw new ApplicationError('storage');
      }
    } catch (error) {
      if (signal.aborted) return;
      await withBatch(id, async (batch, _tx, checkpoint) => {
        if (batch.status !== 'running' && batch.status !== 'pausing') return;
        interrupt(batch);
        batch.error = errorCode(error);
        await checkpoint();
      });
    }
  }

  async function control(raw: AiBatchControl) {
    const { id, scopeRevision, command } = validated(aiBatchControlSchema, raw);
    const begins = command === 'start' || command === 'resume';
    const running = begins
      ? ({ controller: new AbortController() } satisfies RunningBatch)
      : undefined;
    try {
      const refreshed =
        command === 'refresh'
          ? await withBatch(id, async (batch) => {
              if (
                batch.status !== 'awaiting-send' ||
                batch.scopeRevision !== scopeRevision
              )
                throw new ApplicationError('conflict');
              return batch.scope.query;
            }).then(async (query) => batchScope(await projects.search(query)))
          : undefined;
      const batch = await withBatch(id, async (batch, _tx, checkpoint) => {
        if (batch.scopeRevision !== scopeRevision)
          throw new ApplicationError('conflict');
        switch (command) {
          case 'refresh':
            if (batch.status !== 'awaiting-send')
              throw new ApplicationError('conflict');
            Object.assign(batch, refreshed);
            break;
          case 'pause':
            if (batch.status !== 'running')
              throw new ApplicationError('conflict');
            batch.status = 'pausing';
            break;
          case 'cancel':
            if (batch.status === 'finished' || batch.status === 'cancelled')
              return batch;
            batch.status = 'cancelled';
            batch.items = batch.items.map((item) =>
              item.status === 'queued' || item.status === 'running'
                ? { project: item.project, status: 'cancelled' }
                : item,
            );
            delete batch.error;
            break;
          case 'start':
          case 'resume':
            if (active.has(id)) throw new ApplicationError('ai-busy');
            if (
              (command === 'start'
                ? batch.status !== 'awaiting-send'
                : batch.status !== 'paused' &&
                  batch.status !== 'interrupted') ||
              !batch.items.some((item) => item.status === 'queued') ||
              !running
            )
              throw new ApplicationError('conflict');
            active.set(id, running);
            batch.status = 'running';
            delete batch.error;
            break;
        }
        await checkpoint();
        return batch;
      });
      if (running) {
        const job = active.get(id);
        if (job === running) {
          job.operation = run(id, batch, job.controller.signal).finally(() =>
            active.delete(id),
          );
          void job.operation.catch(() => undefined);
        }
      } else if (command === 'cancel') {
        active.get(id)?.controller.abort('cancelled');
      }
      return batch;
    } catch (error) {
      if (running && active.get(id) === running) active.delete(id);
      throw error;
    }
  }

  return {
    async read(id: string) {
      validated(z.uuid(), id);
      return withBatch(id, async (batch) => batch);
    },
    control,
    async review(raw: AiBatchReview) {
      const { id, previewIds, decision } = validated(aiBatchReviewSchema, raw);
      const chosen = new Set(previewIds);
      return withBatch(
        id,
        async (batch, tx, checkpoint) => {
          if (batch.status === 'awaiting-send')
            throw new ApplicationError('conflict');
          const items = batch.items.filter(
            (item) => item.status === 'generated' && chosen.has(item.previewId),
          );
          if (items.length !== chosen.size)
            throw new ApplicationError('not-found');
          let applied = 0;
          let changed = false;
          for (const item of items) {
            if (item.status !== 'generated' || !('changes' in item.suggestion))
              continue;
            const { changes, contextRevision, revision, ...summary } =
              item.suggestion;
            if (decision === 'dismiss') {
              changed = true;
              item.suggestion = { ...summary, revision, status: 'dismissed' };
              continue;
            }
            if (item.suggestion.status !== 'pending') continue;
            const current = await loadMember(tx, item.project);
            changed = true;
            if (
              current?.project.record.revision !== revision ||
              current.contextRevision !== contextRevision
            ) {
              item.suggestion.status = 'stale';
            } else {
              await projects.writeRecord(
                tx,
                current.project,
                applyChanges(current.project.record, changes),
              );
              item.suggestion = { ...summary, revision, status: 'applied' };
              applied++;
            }
          }
          if (changed) await checkpoint();
          return { batch, applied };
        },
        decision === 'apply' ? projects.projectStores : [],
        ({ applied }) => applied > 0,
      );
    },
    isRunning: (id: string) => active.has(id),
    hasRunning: () => active.size > 0,
    async stop() {
      const running = [...active.values()];
      for (const job of running) job.controller.abort('interrupted');
      await Promise.allSettled(running.map((job) => job.operation));
    },
  };
}
