import { validateBackupScopes, validateUniqueBackupScopes } from './backup';
import {
  ambiguousSyncKeys,
  blankHeads,
  cloudValues,
  emptySyncValues,
  entriesCover,
  equalValue,
  gistSyncChoiceSchema,
  gistSyncIdSchema,
  indexSyncProjects,
  localEditContext,
  makeSyncFile,
  mergeSyncEntries,
  packHeads,
  portableScopeKey,
  projectMetadata,
  readSyncCloud,
  recordChanges,
  resolveField,
  seedEntry,
  syncConflicts,
  syncFields,
  valuesOf,
  versionChanges,
  type SyncEntry,
  type SyncHeads,
  type SyncProject,
  type SyncValues,
} from './gist-sync-versions';
import { result } from './idb-request';
import type { GistSyncUnlockStore } from './platform-sync';
import type {
  BackupProject,
  BackupScopeSelection,
  GistBackupOperations,
  GistSyncChoice,
  GistSyncConflict,
  GistSyncStatus,
} from './types';
import { ApplicationError, validated } from './validation';

const CONFIG = 'gist-sync';
const DEBOUNCE = 2_000;
const POLL_INTERVAL = 60_000;
const RATE_LIMIT_DELAY = 5 * POLL_INTERVAL;
export const gistSyncStore = 'gist-sync-checkpoints';

type Config = {
  targetId: string;
  scopes: BackupScopeSelection[];
  enabled: boolean;
  generation: string;
  pending: boolean;
  due: number;
  nextCheck: number;
  lastSuccessAt: string | null;
  error: GistSyncStatus['error'];
};
type Tracked = {
  project: SyncProject;
  localId: string | null;
  values: SyncValues;
  head: SyncHeads;
};
type Conflict = { key: string; view: GistSyncConflict; head: SyncHeads };
type Checkpoint = {
  id: string;
  baseline: string | null;
  device: string;
  tick: number;
  authored: SyncEntry[];
  enrolled: LocalProject[];
  deletions: { id: string; project: SyncProject }[];
  tracked: Tracked[];
  conflicts: Conflict[];
};
type LocalProject = { id: string; project: BackupProject };
type LocalSnapshot = {
  selectedScopes: Set<string>;
  projects: LocalProject[];
  allIds: Set<string>;
};
type Storage = {
  transaction<T>(
    mode: IDBTransactionMode,
    work: (tx: IDBTransaction) => Promise<T>,
  ): Promise<T>;
  snapshot(
    tx: IDBTransaction,
    scopes: BackupScopeSelection[],
  ): Promise<LocalSnapshot>;
  apply(
    tx: IDBTransaction,
    previous: LocalProject | undefined,
    metadata: SyncProject,
    values: SyncValues,
  ): Promise<string | null>;
};

function scopeKey(project: SyncProject) {
  return portableScopeKey(project.repository.platform, project.scope);
}

async function config(tx: IDBTransaction): Promise<Config | undefined> {
  return (
    await result<{ value: Config } | undefined>(
      tx.objectStore('settings').get(CONFIG),
    )
  )?.value;
}

function putConfig(tx: IDBTransaction, value: Config) {
  return result(tx.objectStore('settings').put({ id: CONFIG, value }));
}

async function checkpoint(tx: IDBTransaction, id: string): Promise<Checkpoint> {
  return (
    (await result<Checkpoint | undefined>(
      tx.objectStore(gistSyncStore).get(id),
    )) ?? {
      id,
      baseline: null,
      device: crypto.randomUUID(),
      tick: 0,
      authored: [],
      enrolled: [],
      deletions: [],
      tracked: [],
      conflicts: [],
    }
  );
}

// Include the checkpoint marker in the same commit as a local edit. An MV3
// suspension between the commit and the alarm notification cannot lose the edit.
export async function markGistSyncDirty(
  tx: IDBTransaction,
  now: number,
): Promise<boolean> {
  const current = await config(tx);
  if (!current?.enabled) return false;
  await putConfig(tx, { ...current, pending: true, due: now + DEBOUNCE });
  return true;
}

function nextTime(current: Config): number {
  return current.pending && !current.error
    ? current.due
    : Math.max(current.nextCheck, current.pending ? current.due : 0);
}

function indexRecords<T extends { project: SyncProject }>(
  items: T[],
  key: (project: SyncProject) => string,
  ambiguous: Set<string>,
): Map<string, T> {
  const indexed = new Map<string, T>();
  for (const item of items) {
    const id = key(item.project);
    if (indexed.has(id)) ambiguous.add(id);
    indexed.set(id, item);
  }
  return indexed;
}

function firstChanges(
  local: SyncValues,
  seed: SyncEntry | undefined,
  remote: SyncHeads | undefined,
): Partial<SyncValues> {
  if (!remote) return { ...local };
  if (!cloudValues(remote).present && remote.fields.present.length) return {};
  const changes: Partial<SyncValues> = {};
  for (const field of syncFields) {
    if (
      !equalValue(local[field], emptySyncValues[field]) &&
      !equalValue(
        local[field],
        seed?.fields[field]?.value ?? emptySyncValues[field],
      ) &&
      !remote.fields[field].some((version) =>
        equalValue(version.value, local[field]),
      )
    )
      Object.assign(changes, { [field]: local[field] });
  }
  return changes;
}

function sameMetadata(a: SyncProject, b: SyncProject): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

async function reconcile(
  tx: IDBTransaction,
  storage: Storage,
  current: Config,
  saved: Checkpoint,
  cloud: Awaited<ReturnType<typeof readSyncCloud>>,
) {
  const local = await storage.snapshot(tx, current.scopes);
  const inScope = (project: SyncProject) =>
    local.selectedScopes.has(scopeKey(project));
  const seed = cloud.seed.projects.map(seedEntry);
  const published = cloud.versions.flatMap((version) => version.entries);
  const projectReferences = [
    ...seed,
    ...published,
    ...saved.authored,
    ...saved.tracked,
    ...saved.enrolled,
    ...saved.deletions,
    ...local.projects,
  ]
    .map(({ project }) => project)
    .filter(inScope);
  const key = indexSyncProjects(projectReferences);
  const ambiguous = ambiguousSyncKeys(projectReferences, key);
  const select = <T extends { project: SyncProject }>(items: T[]) =>
    items.filter(({ project }) => inScope(project));
  const localByKey = indexRecords(local.projects, key, ambiguous);
  const priorByKey = indexRecords(select(saved.tracked), key, ambiguous);
  const initialByKey = indexRecords(select(saved.enrolled), key, ambiguous);
  const deletedByKey = new Map(
    select(saved.deletions).map((entry) => [key(entry.project), entry]),
  );
  const seedByKey = indexRecords(select(seed), key, ambiguous);
  const eligible = (project: SyncProject) =>
    inScope(project) && !ambiguous.has(key(project));
  const selected = <T extends { project: SyncProject }>(items: T[]) =>
    items.filter(({ project }) => eligible(project));
  const base = selected(seed);
  const own = selected(saved.authored);
  const remote = selected(published);
  const seedHeads = mergeSyncEntries(base, key);
  // Never regress behind a version already observed in a durable checkpoint.
  const seen = packHeads(
    new Map(
      selected(saved.tracked).map(({ project, head }) => [key(project), head]),
    ),
  );
  const remoteHeads = mergeSyncEntries([...base, ...seen, ...remote], key);
  const priorOwn = mergeSyncEntries(own, key);
  const additions: SyncEntry[] = [];
  const tick = saved.tick + 1;
  const retainedReplacements = new Set<string>();

  for (const id of new Set([
    ...localByKey.keys(),
    ...priorByKey.keys(),
    ...initialByKey.keys(),
    ...deletedByKey.keys(),
  ])) {
    if (ambiguous.has(id)) continue;
    const item = localByKey.get(id);
    const prior = priorByKey.get(id);
    const initialItem = initialByKey.get(id);
    const deleted = deletedByKey.get(id);
    const previousLocalId = prior?.localId ?? initialItem?.id;
    // A claim can move a record into a different scope without deleting it.
    if (
      !item &&
      !deleted &&
      previousLocalId &&
      local.allIds.has(previousLocalId)
    )
      continue;
    const project = item
      ? projectMetadata(item.project)
      : (prior?.project ?? initialItem?.project ?? deleted?.project);
    if (!project) continue;
    const values = item ? valuesOf(item.project) : emptySyncValues;
    const before =
      prior?.values ?? (initialItem && valuesOf(initialItem.project));
    const cloudHead = remoteHeads.get(id);
    const hasPersonalContent = syncFields.some(
      (field) => !equalValue(values[field], emptySyncValues[field]),
    );
    const isReappearance = item && before && !before.present;
    const editedReplacement =
      deleted && item && item.id !== deleted.id && hasPersonalContent;
    if (editedReplacement) retainedReplacements.add(id);
    let changes: Partial<SyncValues>;
    if (editedReplacement || (isReappearance && hasPersonalContent))
      changes = { ...values };
    else if (deleted || (!item && before?.present))
      changes = { present: false };
    else if (isReappearance) changes = {};
    else if (prior) changes = recordChanges(prior.values, values);
    else
      changes = {
        ...firstChanges(values, seedByKey.get(id), cloudHead),
        ...(before && recordChanges(before, values)),
      };
    // A personal edit also asserts existence against a concurrent removal.
    if (
      !deleted &&
      before?.present &&
      item &&
      syncFields.some((field) => changes[field] !== undefined)
    )
      changes.present = true;
    const metadataChanged =
      item &&
      (!deleted || editedReplacement) &&
      !isReappearance &&
      (prior ? !sameMetadata(prior.project, project) : !cloudHead);
    if (!Object.keys(changes).length && !metadataChanged) continue;
    const lastDisplayed =
      prior?.head.fields ?? (initialItem && seedHeads.get(id)?.fields);
    const branch =
      before && lastDisplayed
        ? localEditContext(lastDisplayed, before, saved.device)
        : blankHeads();
    const authored = priorOwn.get(id)?.fields ?? blankHeads();
    const context = {
      present: [...branch.present, ...authored.present],
      note: [...branch.note, ...authored.note],
      explanation: [...branch.explanation, ...authored.explanation],
      tags: [...branch.tags, ...authored.tags],
    };
    additions.push(
      versionChanges(
        project,
        changes,
        context,
        saved.device,
        tick,
        metadataChanged ? (prior?.head.metadata ?? {}) : undefined,
      ),
    );
  }

  const localAuthored = mergeSyncEntries([...own, ...additions], key);
  const selectedAuthored = packHeads(localAuthored);
  const merged = mergeSyncEntries(
    [...base, ...seen, ...remote, ...selectedAuthored],
    key,
  );
  const tracked = saved.tracked.filter(({ project }) => !eligible(project));
  const conflicts = saved.conflicts.filter(
    ({ head }) => !inScope(head.project),
  );
  for (const [id, head] of merged) {
    const item = localByKey.get(id);
    const localValues =
      deletedByKey.has(id) && !retainedReplacements.has(id)
        ? emptySyncValues
        : item
          ? valuesOf(item.project)
          : undefined;
    const values = cloudValues(head, localValues);
    const localId = await storage.apply(tx, item, head.project, values);
    tracked.push({
      project: item ? projectMetadata(item.project) : head.project,
      localId,
      values,
      head,
    });
    for (const view of syncConflicts(id, head, values))
      conflicts.push({ key: id, view, head });
  }
  const deviceFiles = cloud.versions.filter(
    (version) => version.device === saved.device,
  );
  const publishedOwn = deviceFiles.flatMap((version) =>
    selected(version.entries),
  );
  const remoteOwn = mergeSyncEntries(publishedOwn, key);
  const outgoing = entriesCover(remoteOwn, selectedAuthored, key)
    ? null
    : packHeads(mergeSyncEntries([...publishedOwn, ...selectedAuthored], key));
  const compacted = outgoing && mergeSyncEntries(outgoing, key);
  const superseded = compacted
    ? deviceFiles
        .filter(({ entries }) => entriesCover(compacted, entries, key))
        .map(({ name }) => name)
    : [];
  await result(
    tx.objectStore(gistSyncStore).put({
      ...saved,
      baseline: cloud.baseline,
      tick: additions.length ? tick : saved.tick,
      authored: [
        ...saved.authored.filter(({ project }) => !eligible(project)),
        ...selectedAuthored,
      ],
      enrolled: saved.enrolled.filter(({ project }) => !eligible(project)),
      deletions: saved.deletions.filter(({ project }) => !eligible(project)),
      tracked,
      conflicts,
    } satisfies Checkpoint),
  );
  return { outgoing, superseded, hasAmbiguity: ambiguous.size > 0 };
}

export function createGistSync(
  storage: Storage,
  getService: () => GistBackupOperations,
  unlockStore: GistSyncUnlockStore | undefined,
  now: () => number,
  notify: () => void,
) {
  let active:
    | { controller: AbortController; generation: string; task: Promise<void> }
    | undefined;
  let policy: Promise<unknown> = Promise.resolve();
  let memoryUnlock: { gistId: string; password: string } | null = null;
  const passwords = unlockStore ?? {
    async get() {
      return memoryUnlock;
    },
    async set(value: typeof memoryUnlock) {
      memoryUnlock = value;
    },
  };

  function changePolicy<T>(work: () => Promise<T>): Promise<T> {
    const change = policy.catch(() => undefined).then(work);
    policy = change;
    return change;
  }

  function abort() {
    active?.controller.abort();
  }

  async function currentRun(
    tx: IDBTransaction,
    original: Config,
    signal: AbortSignal,
  ) {
    signal.throwIfAborted();
    const current = await config(tx);
    if (!current?.enabled || current.generation !== original.generation)
      throw new ApplicationError('conflict');
    return current;
  }

  async function disarmUnless(id: string | null) {
    return changePolicy(async () => {
      const setup = await storage.transaction('readonly', config);
      if (!setup?.enabled || setup.targetId === id) return;
      abort();
      await passwords.set(null);
      await storage.transaction('readwrite', async (tx) => {
        await putConfig(tx, {
          ...setup,
          enabled: false,
          generation: crypto.randomUUID(),
        });
      });
      notify();
    });
  }

  async function status(): Promise<GistSyncStatus> {
    const stored = await storage.transaction('readonly', async (tx) => {
      const setup = await config(tx);
      if (!setup) return null;
      if (!setup.enabled) return { setup, count: 0 };
      const saved = await checkpoint(tx, setup.targetId);
      const local = await storage.snapshot(tx, setup.scopes);
      const count = saved.conflicts.filter(({ head }) =>
        local.selectedScopes.has(scopeKey(head.project)),
      ).length;
      return { setup, count };
    });
    if (!stored)
      return {
        targetId: null,
        scopes: [],
        enabled: false,
        state: 'disabled',
        pending: false,
        nextRunAt: null,
        lastSuccessAt: null,
        error: null,
        conflictCount: 0,
      };
    const { setup, count } = stored;
    const unlocked =
      setup.enabled && (await passwords.get())?.gistId === setup.targetId;
    const running =
      active?.generation === setup.generation &&
      !active.controller.signal.aborted;
    return {
      targetId: setup.targetId,
      scopes: setup.scopes,
      enabled: setup.enabled,
      state: !setup.enabled
        ? 'disabled'
        : !unlocked
          ? 'locked'
          : running
            ? 'syncing'
            : setup.error
              ? 'failed'
              : setup.pending
                ? 'pending'
                : 'success',
      pending: setup.pending,
      nextRunAt: unlocked ? nextTime(setup) : null,
      lastSuccessAt: setup.lastSuccessAt,
      error: setup.error,
      conflictCount: count,
    };
  }

  async function perform(
    original: Config,
    password: string,
    signal: AbortSignal,
  ) {
    try {
      const previous = await storage.transaction('readonly', async (tx) => {
        await currentRun(tx, original, signal);
        return checkpoint(tx, original.targetId);
      });
      const service = getService();
      const selected = await service.getStatus();
      if (selected.target?.id !== original.targetId || !selected.identity)
        throw new ApplicationError('unauthorized');
      signal.throwIfAborted();
      const response = await service.readSync(original.targetId, signal);
      const cloud = await readSyncCloud(
        original.targetId,
        response,
        password,
        previous.baseline ?? undefined,
      );
      const prepared = await storage.transaction('readwrite', async (tx) => {
        const setup = await currentRun(tx, original, signal);
        const saved = await checkpoint(tx, setup.targetId);
        const publication = await reconcile(tx, storage, setup, saved, cloud);
        // Leave dirty through encryption/HTTP and across worker interruption.
        await putConfig(tx, { ...setup, pending: true, due: 0 });
        return { ...publication, device: saved.device };
      });
      if (prepared.outgoing) {
        const file = await makeSyncFile(
          original.targetId,
          cloud.baseline,
          prepared.device,
          prepared.outgoing,
          password,
        );
        await storage.transaction('readonly', (tx) =>
          currentRun(tx, original, signal),
        );
        signal.throwIfAborted();
        await service.writeSync(
          original.targetId,
          file,
          prepared.superseded,
          response.pinnedBaseline
            ? null
            : {
                name: `star-manager-sync-baseline-${cloud.baseline}.json`,
                content: response.base,
              },
          signal,
        );
      }
      await storage.transaction('readwrite', async (tx) => {
        const setup = await currentRun(tx, original, signal);
        await putConfig(tx, {
          ...setup,
          pending: setup.due > 0 || prepared.hasAmbiguity,
          error: prepared.hasAmbiguity ? 'gist-sync-identity' : null,
          lastSuccessAt: prepared.hasAmbiguity
            ? setup.lastSuccessAt
            : new Date(now()).toISOString(),
          nextCheck:
            setup.due > 0 && !prepared.hasAmbiguity ? 0 : now() + POLL_INTERVAL,
        });
      });
    } catch (error) {
      if (signal.aborted) return;
      const code = error instanceof ApplicationError ? error.code : 'storage';
      if (code === 'backup-decrypt')
        await changePolicy(async () => {
          if (!signal.aborted) await passwords.set(null);
        });
      if (signal.aborted) return;
      await storage.transaction('readwrite', async (tx) => {
        const setup = await currentRun(tx, original, signal);
        await putConfig(tx, {
          ...setup,
          error: code,
          nextCheck:
            now() +
            (code === 'rate-limited' ? RATE_LIMIT_DELAY : POLL_INTERVAL),
        });
      });
    }
  }

  return {
    status,
    async recordDeletions(tx: IDBTransaction, ids: Set<string>) {
      if (!ids.size) return;
      const setup = await config(tx);
      if (!setup?.enabled) return;
      const local = await storage.snapshot(tx, setup.scopes);
      const removed = local.projects
        .filter(({ id }) => ids.has(id))
        .map(({ id, project }) => ({ id, project: projectMetadata(project) }));
      if (!removed.length) return;
      const saved = await checkpoint(tx, setup.targetId);
      const deletions = [...saved.deletions, ...removed];
      const key = indexSyncProjects(deletions.map(({ project }) => project));
      saved.deletions = [
        ...new Map(
          deletions.map((entry) => [key(entry.project), entry]),
        ).values(),
      ];
      await result(tx.objectStore(gistSyncStore).put(saved));
    },
    disarmUnless,
    abort,
    async configure(
      gistId: string,
      input: BackupScopeSelection[],
      enabled: boolean,
    ) {
      return changePolicy(async () => {
        validated(gistSyncIdSchema, gistId);
        if (typeof enabled !== 'boolean') throw new ApplicationError('invalid');
        const service = await getService().getStatus();
        if (
          service.target?.id !== gistId ||
          !service.identity ||
          (enabled && service.target.public)
        )
          throw new ApplicationError('gist-sync-base');
        const scopes = enabled ? validateBackupScopes(input) : [];
        validateUniqueBackupScopes(scopes);
        abort();
        const unlocked = await passwords.get();
        if (!enabled || unlocked?.gistId !== gistId) await passwords.set(null);
        await storage.transaction('readwrite', async (tx) => {
          const previous = await config(tx);
          if (enabled) {
            const local = await storage.snapshot(tx, scopes);
            const saved = await checkpoint(tx, gistId);
            const known = [...saved.tracked, ...saved.enrolled].map(
              ({ project }) => project,
            );
            const key = indexSyncProjects([
              ...known,
              ...local.projects.map(({ project }) => project),
            ]);
            const knownKeys = new Set(known.map(key));
            saved.enrolled.push(
              ...local.projects.filter(
                ({ project }) => !knownKeys.has(key(project)),
              ),
            );
            await result(tx.objectStore(gistSyncStore).put(saved));
          }
          await putConfig(tx, {
            targetId: gistId,
            enabled,
            generation: crypto.randomUUID(),
            scopes: enabled ? scopes : (previous?.scopes ?? []),
            pending: enabled || Boolean(previous?.pending),
            due: enabled ? now() + DEBOUNCE : 0,
            nextCheck: 0,
            lastSuccessAt:
              previous?.targetId === gistId ? previous.lastSuccessAt : null,
            error: null,
          });
        });
        notify();
      });
    },
    async lock() {
      return changePolicy(async () => {
        abort();
        await passwords.set(null);
        await storage.transaction('readwrite', async (tx) => {
          const setup = await config(tx);
          if (setup?.enabled)
            await putConfig(tx, { ...setup, generation: crypto.randomUUID() });
        });
        notify();
      });
    },
    async unlock(gistId: string, password: string) {
      return changePolicy(async () => {
        if (
          typeof password !== 'string' ||
          !password.length ||
          password.length > 1024
        )
          throw new ApplicationError('invalid');
        const current = await storage.transaction('readonly', config);
        if (!current?.enabled || current.targetId !== gistId)
          throw new ApplicationError('conflict');
        abort();
        await passwords.set({ gistId, password });
        await storage.transaction('readwrite', async (tx) => {
          const setup = await config(tx);
          if (!setup || setup.generation !== current.generation)
            throw new ApplicationError('conflict');
          await putConfig(tx, {
            ...setup,
            generation: crypto.randomUUID(),
            error: null,
            nextCheck: 0,
          });
        });
        notify();
      });
    },
    async run(force = false) {
      await policy.catch(() => undefined);
      const setup = await storage.transaction('readonly', config);
      if (!setup?.enabled) return;
      const unlocked = await passwords.get();
      if (unlocked?.gistId !== setup.targetId) return;
      if (active && !active.controller.signal.aborted) return active.task;
      if (!force && nextTime(setup) > now()) return;
      const controller = new AbortController();
      const task = perform(setup, unlocked.password, controller.signal).finally(
        () => {
          if (active?.controller === controller) active = undefined;
          notify();
        },
      );
      active = { controller, generation: setup.generation, task };
      notify();
      return task;
    },
    conflicts: () =>
      storage.transaction('readonly', async (tx) => {
        const setup = await config(tx);
        if (!setup?.enabled) return [];
        const local = await storage.snapshot(tx, setup.scopes);
        const saved = await checkpoint(tx, setup.targetId);
        return saved.conflicts
          .filter(({ head }) =>
            local.selectedScopes.has(scopeKey(head.project)),
          )
          .map(({ view }) => view);
      }),
    async resolve(input: GistSyncChoice) {
      const choice = validated(gistSyncChoiceSchema, input);
      await storage.transaction('readwrite', async (tx) => {
        const setup = await config(tx);
        if (!setup?.enabled) throw new ApplicationError('conflict');
        const local = await storage.snapshot(tx, setup.scopes);
        const saved = await checkpoint(tx, setup.targetId);
        const conflict = saved.conflicts.find(
          ({ view }) => view.id === choice.id,
        );
        if (
          !conflict ||
          !local.selectedScopes.has(scopeKey(conflict.head.project))
        )
          throw new ApplicationError('conflict');
        const key = indexSyncProjects([
          conflict.head.project,
          ...local.projects.map(({ project }) => project),
          ...saved.tracked.map(({ project }) => project),
          ...saved.authored.map(({ project }) => project),
        ]);
        const tracked = saved.tracked.find(
          (item) => key(item.project) === conflict.key,
        );
        const item = local.projects.find(
          (candidate) => key(candidate.project) === conflict.key,
        );
        const field = conflict.view.field;
        if (
          !tracked ||
          (item?.id ?? null) !== tracked.localId ||
          (field !== 'present' && !item)
        )
          throw new ApplicationError('conflict');
        const values = item ? valuesOf(item.project) : emptySyncValues;
        if (!equalValue(values[field], tracked.values[field]))
          throw new ApplicationError('conflict');
        const tick = saved.tick + 1;
        const revision = resolveField(
          conflict.head,
          field,
          choice.version,
          saved.device,
          tick,
        );
        const head = mergeSyncEntries(
          [...packHeads(new Map([[conflict.key, tracked.head]])), revision],
          key,
        ).get(conflict.key);
        if (!head) throw new ApplicationError('invalid');
        const resolved = cloudValues(head, values);
        const next =
          field === 'present'
            ? resolved
            : { ...values, [field]: resolved[field] };
        tracked.localId = await storage.apply(
          tx,
          item,
          conflict.head.project,
          next,
        );
        tracked.values = {
          ...tracked.values,
          ...(field === 'present' ? next : { [field]: next[field] }),
        };
        tracked.head = head;
        saved.tick = tick;
        saved.authored = packHeads(
          mergeSyncEntries([...saved.authored, revision], key),
        );
        saved.conflicts = [
          ...saved.conflicts.filter(({ key }) => key !== conflict.key),
          ...syncConflicts(conflict.key, head, tracked.values).map((view) => ({
            key: conflict.key,
            view,
            head,
          })),
        ];
        await result(tx.objectStore(gistSyncStore).put(saved));
        await putConfig(tx, {
          ...setup,
          pending: true,
          due: now() + DEBOUNCE,
          nextCheck: 0,
        });
      });
      notify();
    },
  };
}
