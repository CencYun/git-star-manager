import {
  type aiBatchControlSchema,
  aiBatchReviewSchema,
  type AiBatch,
  type AiBatchItem,
  type AiBatchReview,
} from './ai-batch-types';
import {
  applyChanges,
  previewRecord,
  projectRef,
  type AiProjectRef,
  type AiSuggestion,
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

type RedactPreview = (suggestion: AiSuggestion) => AiSuggestion;
type Generate = (
  project: StarProject,
  signal: AbortSignal,
  checkpointDispatch: () => Promise<boolean>,
) => Promise<
  { fields: Partial<RecordFields>; redact: RedactPreview } | undefined
>;
interface RunningBatch {
  controller: AbortController;
  operation: Promise<void>;
}

const localRunLocks = new Set<string>();
async function withRunLock<T>(
  id: string,
  work: (available: boolean) => Promise<T>,
) {
  const locks = globalThis.navigator?.locks;
  if (locks)
    return locks.request(
      `star-manager:ai-batch:${id}`,
      { ifAvailable: true },
      (lock) => work(Boolean(lock)),
    );
  // Node versions without Web Locks only share the test database within this process.
  if (localRunLocks.has(id)) return work(false);
  localRunLocks.add(id);
  try {
    return await work(true);
  } finally {
    localRunLocks.delete(id);
  }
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
  prepareRedaction: () => Promise<RedactPreview>,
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
        return work(batch, tx, () => result(store.put(batch)));
      },
      trackGist,
    );
  }

  function recover(batch: AiBatch) {
    if (batch.status !== 'running' && batch.status !== 'pausing') return false;
    interrupt(batch);
    return true;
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

  async function generateItem(
    id: string,
    index: number,
    generate: Generate,
    signal: AbortSignal,
  ) {
    const snapshot = await withBatch(
      id,
      async (batch, tx, checkpoint) => {
        const item = batch.items[index];
        if (signal.aborted || item?.status !== 'queued') return null;
        const snapshot = await loadMember(tx, item.project);
        if (!snapshot) {
          batch.items[index] = {
            project: item.project,
            status: 'failed',
            error: 'conflict',
          };
          await checkpoint();
        }
        return snapshot;
      },
      projects.projectStores,
    );
    if (!snapshot || signal.aborted) return;

    const checkpointDispatch = () =>
      withBatch(id, async (batch, _tx, checkpoint) => {
        const item = batch.items[index];
        if (signal.aborted || item?.status !== 'queued') return false;
        // Record only this request, after preparing it and just before dispatch.
        batch.items[index] = { project: item.project, status: 'running' };
        await checkpoint();
        return true;
      });
    let output:
      Awaited<ReturnType<Generate>> | { error: ApplicationError['code'] };
    try {
      output = await generate(snapshot.project, signal, checkpointDispatch);
    } catch (error) {
      output = { error: errorCode(error) };
    }
    if (!output || signal.aborted) return;
    const completed = output;
    await withBatch(
      id,
      async (batch, tx, checkpoint) => {
        const item = batch.items[index];
        if (item?.status !== 'running' && item?.status !== 'queued') return;
        if ('error' in completed) {
          batch.items[index] = {
            project: item.project,
            status: 'failed',
            error: completed.error,
          };
        } else {
          const { project, contextRevision } = snapshot;
          const { fields, redact } = completed;
          const current = await loadMember(tx, item.project);
          const preview = previewRecord(project, fields, contextRevision);
          const contextChanged =
            !current || current.contextRevision !== contextRevision;
          const suggestion = contextChanged
            ? {
                ...preview,
                status: 'stale' as const,
                contextRevision,
                changes: 'changes' in preview ? preview.changes : {},
              }
            : current.project.record.revision !== preview.revision
              ? redact(
                  previewRecord(current.project, fields, contextRevision, true),
                )
              : preview;
          batch.items[index] = {
            project: item.project,
            status: 'generated',
            previewId: crypto.randomUUID(),
            suggestion,
            ...(contextChanged ? { contextChanged: true } : {}),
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
        const group = await withBatch(id, async (batch, _tx, checkpoint) => {
          if (batch.status !== 'running' && batch.status !== 'pausing')
            return [];
          const indexes: number[] = [];
          for (const [index, item] of batch.items.entries()) {
            if (item.status === 'queued') indexes.push(index);
            if (indexes.length === batchSize) break;
          }
          if (!indexes.length) batch.status = 'finished';
          else if (batch.status === 'pausing') batch.status = 'paused';
          else return indexes;
          await checkpoint();
          return [];
        });
        if (!group.length || signal.aborted) return;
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
        const settled = await Promise.allSettled(
          group.map((index) => generateItem(id, index, generate, signal)),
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

  function begin(
    id: string,
    scopeRevision: string,
    command: 'start' | 'resume',
  ) {
    if (active.has(id)) throw new ApplicationError('ai-busy');
    const started = Promise.withResolvers<AiBatch>();
    const controller = new AbortController();
    const operation = withRunLock(id, async (available) => {
      if (!available) throw new ApplicationError('ai-busy');
      const plan = await withBatch(id, async (batch, _tx, checkpoint) => {
        recover(batch);
        if (
          batch.scopeRevision !== scopeRevision ||
          (command === 'start'
            ? batch.status !== 'awaiting-send'
            : batch.status !== 'paused' && batch.status !== 'interrupted') ||
          !batch.items.some((item) => item.status === 'queued')
        )
          throw new ApplicationError('conflict');
        batch.status = 'running';
        delete batch.error;
        await checkpoint();
        return batch;
      });
      started.resolve(plan);
      await run(id, plan, controller.signal);
    })
      .catch(started.reject)
      .finally(() => {
        if (active.get(id)?.controller === controller) active.delete(id);
      });
    active.set(id, { controller, operation });
    return started.promise;
  }

  async function control(input: z.output<typeof aiBatchControlSchema>) {
    const { id, scopeRevision, command } = input;
    if (command === 'start' || command === 'resume')
      return begin(id, scopeRevision, command);
    const refreshed =
      command === 'refresh'
        ? await withBatch(id, async (batch) => {
            if (
              batch.status !== 'awaiting-send' ||
              batch.scopeRevision !== scopeRevision
            )
              throw new ApplicationError('conflict');
            const query = batch.scope.query;
            return input.localScope
              ? { tags: input.localScope.tags, accountIds: query.accountIds }
              : query;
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
      }
      await checkpoint();
      return batch;
    });
    if (command === 'cancel') active.get(id)?.controller.abort('cancelled');
    return batch;
  }

  return {
    async read(id: string) {
      validated(z.uuid(), id);
      return withRunLock(id, (available) =>
        withBatch(id, async (batch, _tx, checkpoint) => {
          if (available && recover(batch)) await checkpoint();
          return batch;
        }),
      );
    },
    control,
    async review(raw: AiBatchReview) {
      const { id, previewIds, decision } = validated(aiBatchReviewSchema, raw);
      const chosen = new Set(previewIds);
      const redact =
        decision === 'apply' ? await prepareRedaction() : undefined;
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
            if (item.contextChanged || !redact) continue;
            const current = await loadMember(tx, item.project);
            changed = true;
            if (!current || current.contextRevision !== contextRevision) {
              item.contextChanged = true;
              item.suggestion.status = 'stale';
            } else if (current.project.record.revision !== revision) {
              item.suggestion = redact(
                previewRecord(
                  current.project,
                  applyChanges(current.project.record, changes),
                  contextRevision,
                  true,
                ),
              );
              item.previewId = crypto.randomUUID();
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
