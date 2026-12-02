import { localSearchQuerySchema, searchSnapshot } from './local-search';
import type {
  AccountSyncError,
  AccountSyncState,
  AppSnapshot,
  PageObservation,
  Platform,
  PlatformAccount,
  Preferences,
  ProjectRecord,
  ProjectScope,
  RecordFields,
  Repository,
  StarManagementApplication,
  StarProject,
  SyncSchedule,
  SyncScheduleInput,
} from './types';
import type {
  ApplicationDependencies,
  PlatformIdentity,
  PlatformRepository,
  StarredPage,
  RepositoryCheckResult,
} from './platform-sync';
import { PlatformAdapterError } from './platform-sync';
import {
  ApplicationError,
  normalizeRepositoryUrl,
  observationSchema,
  preferencesSchema,
  recordFieldsSchema,
  validated,
} from './validation';
interface StoredProject {
  id: string;
  scope: ProjectScope;
  starState: StarProject['starState'];
  starredAt: string | null;
  availability?: StarProject['availability'];
  lastCheckedAt?: string | null;
  syncGeneration?: number;
}
interface StoredRepository extends Repository {
  id: string;
  scopeKey: string;
}
interface StoredRecord extends ProjectRecord {
  id: string;
}
interface StoredSyncState extends AccountSyncState {
  id: string;
  cursor: string | null;
  generation: number;
  runId?: string | null;
  leaseOwner?: string | null;
  leaseUntil?: string | null;
  reconciliationIncomplete?: boolean;
  reconciling?: boolean;
}
const projectStores = ['projects', 'repositories', 'records'];
// Credentials live outside IndexedDB, so serialize their changes across app instances.
const credentialWrites = new Map<string, Promise<unknown>>();
const DEFAULT_SYNC_INTERVAL_MINUTES = 30;
const SYNC_LEASE_MS = 5 * 60 * 1000;

const defaultPreferences: Preferences = {
  locale: 'zh-CN',
  theme: 'system',
  pageEnhancements: { github: true, gitee: false },
};

async function loadPreferences(tx: IDBTransaction): Promise<Preferences> {
  const settings = await result<{ id: string; value: Preferences } | undefined>(
    tx.objectStore('settings').get('preferences'),
  );
  return (
    settings?.value ?? {
      ...defaultPreferences,
      pageEnhancements: { ...defaultPreferences.pageEnhancements },
    }
  );
}
function defaultSyncSchedule(): SyncSchedule {
  return {
    enabled: false,
    intervalMinutes: DEFAULT_SYNC_INTERVAL_MINUTES,
    nextRunAt: null,
    lastRunAt: null,
  };
}

function isSyncSchedule(value: unknown): value is SyncSchedule {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.enabled === 'boolean' &&
    typeof candidate.intervalMinutes === 'number' &&
    Number.isSafeInteger(candidate.intervalMinutes) &&
    candidate.intervalMinutes >= 1 &&
    candidate.intervalMinutes <= 1440 &&
    (candidate.nextRunAt === null ||
      (typeof candidate.nextRunAt === 'string' &&
        Number.isFinite(Date.parse(candidate.nextRunAt)))) &&
    (candidate.lastRunAt === null ||
      (typeof candidate.lastRunAt === 'string' &&
        Number.isFinite(Date.parse(candidate.lastRunAt))))
  );
}

async function loadSyncSchedule(tx: IDBTransaction): Promise<SyncSchedule> {
  const setting = await result<{ id: string; value: unknown } | undefined>(
    tx.objectStore('settings').get('sync-schedule'),
  );
  return isSyncSchedule(setting?.value)
    ? { ...setting.value }
    : defaultSyncSchedule();
}

function result<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new ApplicationError('storage'));
  });
}

function openDatabase(name: string): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name, 3);
    request.onupgradeneeded = (event) => {
      const db = request.result;
      if (event.oldVersion === 0) {
        for (const store of [...projectStores, 'settings', 'accounts', 'syncs'])
          db.createObjectStore(store, { keyPath: 'id' });
      } else {
        for (const store of ['accounts', 'syncs'])
          if (!db.objectStoreNames.contains(store))
            db.createObjectStore(store, { keyPath: 'id' });
      }
      const tx = request.transaction;
      if (!tx) throw new ApplicationError('storage');
      const repositories = tx.objectStore('repositories');
      if (event.oldVersion === 1) {
        repositories.deleteIndex('scope-url');
        repositories.deleteIndex('scope-stable-id');
        const projects = tx.objectStore('projects').openCursor();
        projects.onsuccess = () => {
          const cursor = projects.result;
          if (!cursor) return;
          const project = cursor.value as StoredProject;
          cursor.update({ ...project, starredAt: project.starredAt ?? null });
          cursor.continue();
        };
        const settings = tx.objectStore('settings');
        const preferences = settings.get('preferences');
        preferences.onsuccess = () => {
          const previous = preferences.result as
            | { id: string; value: Omit<Preferences, 'pageEnhancements'> }
            | undefined;
          if (previous) {
            settings.put({
              ...previous,
              value: {
                ...previous.value,
                pageEnhancements: { ...defaultPreferences.pageEnhancements },
              },
            });
          }
        };
      }
      const accounts = tx.objectStore('accounts');
      if (!accounts.indexNames.contains('platform-user-id'))
        accounts.createIndex(
          'platform-user-id',
          ['platform', 'platformUserId'],
          {
            unique: true,
          },
        );
      if (!repositories.indexNames.contains('scope-url'))
        repositories.createIndex('scope-url', ['platform', 'scopeKey', 'url']);
      if (!repositories.indexNames.contains('scope-stable-id'))
        repositories.createIndex(
          'scope-stable-id',
          ['platform', 'scopeKey', 'stableId'],
          { unique: true },
        );
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
    request.onerror = () => reject(new ApplicationError('storage'));
    request.onblocked = () => reject(new ApplicationError('storage'));
  });
}

function scopeIdentity(scope: ProjectScope) {
  switch (scope.kind) {
    case 'pending-account':
      return 'pending:' + scope.login;
    case 'unclaimed':
      return 'unclaimed:' + scope.id;
    case 'platform-account':
      return 'account:' + scope.accountId;
  }
}

function validateIdentifier(value: string) {
  if (typeof value !== 'string' || !value.trim() || value.length > 256)
    throw new ApplicationError('invalid');
}

function projectView(
  project: StoredProject | undefined,
  repository: StoredRepository | undefined,
  record: StoredRecord | undefined,
): StarProject {
  if (!project || !repository || !record) throw new ApplicationError('invalid');
  const { id: repositoryId, scopeKey, ...metadata } = repository;
  const { id: recordId, ...personal } = record;
  const { syncGeneration, ...membership } = project;
  void repositoryId;
  void scopeKey;
  void recordId;
  void syncGeneration;
  return {
    ...membership,
    availability: project.availability ?? 'unknown',
    lastCheckedAt: project.lastCheckedAt ?? null,
    repository: {
      ...metadata,
      topics: repository.topics ?? null,
      updatedAt: repository.updatedAt ?? null,
    },
    record: personal,
  };
}

async function loadProject(
  tx: IDBTransaction,
  id: string,
): Promise<StarProject> {
  const [project, repository, record] = await Promise.all([
    result<StoredProject | undefined>(tx.objectStore('projects').get(id)),
    result<StoredRepository | undefined>(
      tx.objectStore('repositories').get(id),
    ),
    result<StoredRecord | undefined>(tx.objectStore('records').get(id)),
  ]);
  return projectView(project, repository, record);
}
function syncView(sync: StoredSyncState): AccountSyncState {
  return {
    status: sync.status,
    page: sync.page,
    readCount: sync.readCount,
    lastSuccessfulAt: sync.lastSuccessfulAt,
    error: sync.error,
    incomplete: sync.incomplete,
    leaseUntil: sync.leaseUntil ?? null,
  };
}

/** IndexedDB transactions, not worker memory, own identity and write ordering. */
export function createApplication(
  databaseName = 'star-manager',
  dependencies: ApplicationDependencies = {},
): StarManagementApplication {
  let database: Promise<IDBDatabase> | undefined;
  let closed = false;
  const instanceId = crypto.randomUUID();
  const clock = dependencies.clock ?? { now: () => new Date() };
  const nowIso = () => clock.now().toISOString();
  const afterMinutes = (value: string, minutes: number) =>
    new Date(Date.parse(value) + minutes * 60 * 1000).toISOString();
  const leaseUntil = (value = nowIso()) =>
    new Date(Date.parse(value) + SYNC_LEASE_MS).toISOString();
  const getDatabase = () => {
    if (closed) throw new ApplicationError('storage');
    return (database ??= openDatabase(databaseName));
  };
  const activeSyncs = new Map<string, AbortController>();
  const activeSyncRuns = new Map<string, Promise<void>>();

  function changeCredentials<T>(work: () => Promise<T>): Promise<T> {
    const operation = (credentialWrites.get(databaseName) ?? Promise.resolve())
      .catch(() => undefined)
      .then(work);
    credentialWrites.set(databaseName, operation);
    void operation
      .finally(() => {
        if (credentialWrites.get(databaseName) === operation)
          credentialWrites.delete(databaseName);
      })
      .catch(() => undefined);
    return operation;
  }

  function stopSync(accountId: string) {
    activeSyncs.get(accountId)?.abort();
    activeSyncs.delete(accountId);
    activeSyncRuns.delete(accountId);
  }

  async function transaction<T>(
    stores: string[],
    mode: IDBTransactionMode,
    work: (tx: IDBTransaction) => Promise<T>,
  ): Promise<T> {
    const db = await getDatabase();
    if (closed) throw new ApplicationError('storage');
    let tx: IDBTransaction;
    try {
      tx = db.transaction(stores, mode);
    } catch {
      throw new ApplicationError('storage');
    }
    const complete = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(new ApplicationError('storage'));
      tx.onabort = () => reject(new ApplicationError('storage'));
    });
    try {
      const value = await work(tx);
      await complete;
      return value;
    } catch (error) {
      try {
        tx.abort();
      } catch {
        /* A failed request may already have aborted it. */
      }
      await complete.catch(() => undefined);
      throw error;
    }
  }

  function saveObservation(
    input: PageObservation,
    scope: ProjectScope,
    starState: 'unconfirmed',
  ): Promise<StarProject>;
  function saveObservation(
    input: PageObservation,
    scope: ProjectScope,
    starState: StarProject['starState'],
  ): Promise<StarProject | null>;
  async function saveObservation(
    input: PageObservation,
    scope: ProjectScope,
    starState: StarProject['starState'],
  ): Promise<StarProject | null> {
    const normalized = normalizeRepositoryUrl(input.url);
    return transaction(projectStores, 'readwrite', async (tx) => {
      const scopeKey = scopeIdentity(scope);
      const table = tx.objectStore('repositories');
      const [stableMatches, urlMatches] = await Promise.all([
        input.stableId === null
          ? undefined
          : result<StoredRepository[]>(
              table
                .index('scope-stable-id')
                .getAll([normalized.platform, scopeKey, input.stableId]),
            ),
        result<StoredRepository[]>(
          table
            .index('scope-url')
            .getAll([normalized.platform, scopeKey, normalized.url]),
        ),
      ]);
      const compatible = urlMatches.filter(
        (repository) =>
          input.stableId === null ||
          repository.stableId === null ||
          repository.stableId === input.stableId,
      );
      if ((stableMatches?.length ?? 0) > 1 || compatible.length > 1)
        throw new ApplicationError('conflict');
      const stableRepository = stableMatches?.[0];
      const urlMatch = compatible[0];
      if (
        stableRepository &&
        urlMatches.some((match) => match.id !== stableRepository.id)
      )
        throw new ApplicationError('conflict');
      const previous = stableRepository ?? urlMatch;
      if (!previous && starState === 'not-starred') return null;
      const id = previous?.id ?? crypto.randomUUID();
      const existing = previous
        ? await result<StoredProject | undefined>(
            tx.objectStore('projects').get(id),
          )
        : undefined;
      if (starState === 'not-starred') {
        if (!existing) return null;
        tx.objectStore('projects').put({ ...existing, starState });
        return loadProject(tx, id);
      }
      const project: StoredProject = {
        ...existing,
        id,
        scope,
        starState:
          existing?.starState === 'api-confirmed' ? 'api-confirmed' : starState,
        starredAt:
          existing?.syncGeneration !== undefined
            ? existing.starredAt
            : (input.starredAt ??
              (existing?.starState === 'not-starred'
                ? null
                : (existing?.starredAt ?? null))),
      };
      const previousUrls =
        previous && previous.url !== normalized.url
          ? [...new Set([...(previous.previousUrls ?? []), previous.url])]
          : previous?.previousUrls;
      const repository: StoredRepository =
        existing?.syncGeneration !== undefined && previous
          ? previous
          : {
              id,
              scopeKey,
              ...normalized,
              stableId: input.stableId ?? previous?.stableId ?? null,
              platformDescription:
                input.platformDescription ??
                previous?.platformDescription ??
                null,
              topics: previous?.topics ?? null,
              updatedAt: previous?.updatedAt ?? null,
              ...(previousUrls?.length ? { previousUrls } : {}),
            };
      tx.objectStore('projects').put(project);
      tx.objectStore('repositories').put(repository);
      if (!existing) {
        const record: StoredRecord = {
          id,
          note: '',
          explanation: '',
          tags: [],
          revision: 0,
          updatedAt: nowIso(),
        };
        tx.objectStore('records').add(record);
      }
      return loadProject(tx, id);
    });
  }

  async function saveRecord(
    id: string,
    input: RecordFields,
    expectedRevision: number,
  ) {
    const fields = validated(recordFieldsSchema, input);
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0)
      throw new ApplicationError('invalid');
    return transaction(projectStores, 'readwrite', async (tx) => {
      const project = await loadProject(tx, id);
      if (project.record.revision !== expectedRevision)
        throw new ApplicationError('conflict');
      const record: StoredRecord = {
        id,
        note: fields.note,
        explanation: fields.explanation,
        tags: [...new Set(fields.tags.filter(Boolean))],
        revision: expectedRevision + 1,
        updatedAt: nowIso(),
      };
      await result(tx.objectStore('records').put(record));
      return loadProject(tx, id);
    });
  }

  function initialSyncState(id: string): StoredSyncState {
    return {
      id,
      status: 'idle',
      cursor: null,
      generation: 0,
      runId: null,
      page: 1,
      readCount: 0,
      lastSuccessfulAt: null,
      error: null,
      incomplete: true,
      leaseOwner: null,
      leaseUntil: null,
    };
  }

  async function saveSyncedRepository(
    tx: IDBTransaction,
    account: PlatformAccount,
    generation: number,
    input: PlatformRepository,
  ) {
    if (
      !input ||
      typeof input.url !== 'string' ||
      typeof input.owner !== 'string' ||
      typeof input.name !== 'string'
    )
      throw new ApplicationError('invalid-response');
    let normalized: Pick<Repository, 'platform' | 'url' | 'owner' | 'name'>;
    try {
      normalized = normalizeRepositoryUrl(input.url);
    } catch {
      throw new ApplicationError('invalid-response');
    }
    const owner =
      account.platform === 'github' ? input.owner.toLowerCase() : input.owner;
    const name =
      account.platform === 'github' ? input.name.toLowerCase() : input.name;
    if (
      normalized.platform !== account.platform ||
      normalized.owner !== owner ||
      normalized.name !== name ||
      (input.stableId !== null &&
        (typeof input.stableId !== 'string' ||
          !/^[1-9]\d{0,29}$/.test(input.stableId))) ||
      (input.platformDescription !== null &&
        (typeof input.platformDescription !== 'string' ||
          input.platformDescription.length > 4000)) ||
      (input.topics !== null &&
        (!Array.isArray(input.topics) ||
          input.topics.some((topic) => typeof topic !== 'string'))) ||
      (input.updatedAt !== null &&
        (typeof input.updatedAt !== 'string' ||
          !Number.isFinite(Date.parse(input.updatedAt)))) ||
      (input.starredAt !== null &&
        (typeof input.starredAt !== 'string' ||
          !Number.isFinite(Date.parse(input.starredAt))))
    )
      throw new ApplicationError('invalid-response');

    const scope: ProjectScope = {
      kind: 'platform-account',
      accountId: account.id,
      login: account.login,
    };
    const scopeKey = scopeIdentity(scope);
    const repositories = tx.objectStore('repositories');
    const [stableMatches, urlMatches] = await Promise.all([
      input.stableId === null
        ? Promise.resolve([] as StoredRepository[])
        : result<StoredRepository[]>(
            repositories
              .index('scope-stable-id')
              .getAll([account.platform, scopeKey, input.stableId]),
          ),
      result<StoredRepository[]>(
        repositories
          .index('scope-url')
          .getAll([account.platform, scopeKey, normalized.url]),
      ),
    ]);
    if (stableMatches.length > 1) throw new ApplicationError('conflict');
    const stableMatch = stableMatches[0];
    const compatibleUrls = urlMatches.filter(
      (repository) =>
        repository.stableId === null ||
        (input.stableId !== null && repository.stableId === input.stableId),
    );
    if (!stableMatch && input.stableId === null && compatibleUrls.length > 1)
      throw new ApplicationError('conflict');
    const urlMatch =
      (urlMatches.length === 1 || input.stableId === null) &&
      compatibleUrls.length === 1
        ? compatibleUrls[0]
        : undefined;
    // URL reuse is not identity: retain both records for explicit matching.
    const previous = stableMatch ?? urlMatch;
    const id = previous?.id ?? crypto.randomUUID();
    const existing = previous
      ? await result<StoredProject | undefined>(
          tx.objectStore('projects').get(id),
        )
      : undefined;
    const project: StoredProject = {
      id,
      scope,
      starState: 'api-confirmed',
      starredAt: input.starredAt,
      syncGeneration: generation,
      availability: 'available',
      lastCheckedAt: nowIso(),
    };
    const previousUrls =
      previous && previous.url !== normalized.url
        ? [...new Set([...(previous.previousUrls ?? []), previous.url])]
        : previous?.previousUrls;
    const repository: StoredRepository = {
      id,
      scopeKey,
      ...normalized,
      stableId: input.stableId ?? previous?.stableId ?? null,
      platformDescription: input.platformDescription,
      topics: input.topics,
      updatedAt: input.updatedAt,
      ...(previousUrls && previousUrls.length > 0 ? { previousUrls } : {}),
    };
    tx.objectStore('projects').put(project);
    repositories.put(repository);
    if (!existing)
      tx.objectStore('records').add({
        id,
        note: '',
        explanation: '',
        tags: [],
        revision: 0,
        updatedAt: nowIso(),
      } satisfies StoredRecord);
    return id;
  }

  async function connectAccount(
    platform: Platform,
    token: string,
  ): Promise<PlatformAccount> {
    if (
      (platform !== 'github' && platform !== 'gitee') ||
      typeof token !== 'string' ||
      !token.trim() ||
      token.length > 4096
    )
      throw new ApplicationError('invalid');
    const adapter = dependencies.adapters?.[platform];
    const credentials = dependencies.credentials;
    if (!adapter || !credentials) throw new ApplicationError('unsupported');
    let identity: PlatformIdentity;
    try {
      identity = await adapter.authenticate(token);
    } catch (error) {
      throw new ApplicationError(
        error instanceof PlatformAdapterError && error.code !== 'cancelled'
          ? error.code
          : 'network',
      );
    }
    const loginPattern =
      platform === 'github'
        ? /^[a-z\d][a-z\d-]{0,38}$/i
        : /^[a-z\d][a-z\d_.-]{0,99}$/i;
    if (
      !identity ||
      typeof identity.platformUserId !== 'string' ||
      !/^[1-9]\d{0,29}$/.test(identity.platformUserId) ||
      typeof identity.login !== 'string' ||
      !loginPattern.test(identity.login)
    )
      throw new ApplicationError('invalid-response');

    const connected = await changeCredentials(async () => {
      const reserved = await transaction(
        ['accounts', 'syncs'],
        'readwrite',
        async (tx) => {
          const accounts = tx.objectStore('accounts');
          const existing = await result<PlatformAccount | undefined>(
            accounts
              .index('platform-user-id')
              .get([platform, identity.platformUserId]),
          );
          const account: PlatformAccount = {
            id: existing?.id ?? crypto.randomUUID(),
            platform,
            platformUserId: identity.platformUserId,
            login: identity.login,
            connected: false,
            starSyncAvailable: adapter.supportsStarredRepositories,
            connectedAt: existing?.connectedAt ?? nowIso(),
          };
          const syncs = tx.objectStore('syncs');
          const previous =
            (await result<StoredSyncState | undefined>(
              syncs.get(account.id),
            )) ?? initialSyncState(account.id);
          const generation = previous.generation + 1;
          await result(accounts.put(account));
          await result(
            syncs.put({
              ...previous,
              generation,
              runId: null,
              leaseOwner: null,
              leaseUntil: null,
              cursor: null,
              page: 1,
              readCount: 0,
              status: 'idle',
              error: null,
              incomplete: true,
            } satisfies StoredSyncState),
          );
          return { account, generation };
        },
      );
      stopSync(reserved.account.id);
      try {
        await credentials.set(reserved.account.id, token);
      } catch {
        throw new ApplicationError('storage');
      }
      const account = await transaction(
        ['accounts', 'syncs'],
        'readwrite',
        async (tx) => {
          const accounts = tx.objectStore('accounts');
          const current = await result<PlatformAccount | undefined>(
            accounts.get(reserved.account.id),
          );
          const sync = await result<StoredSyncState | undefined>(
            tx.objectStore('syncs').get(reserved.account.id),
          );
          if (!current || sync?.generation !== reserved.generation)
            throw new ApplicationError('conflict');
          const value = { ...current, connected: true };
          await result(accounts.put(value));
          return value;
        },
      );
      return { account, generation: reserved.generation };
    });
    dependencies.onSyncProgress?.();
    await syncAccount(connected.account.id, connected.generation);
    return connected.account;
  }

  async function syncAccount(
    accountId: string,
    expectedGeneration?: number,
  ): Promise<void> {
    const existing = activeSyncRuns.get(accountId);
    if (existing) {
      const current = await transaction(['syncs'], 'readonly', (tx) =>
        result<StoredSyncState | undefined>(
          tx.objectStore('syncs').get(accountId),
        ),
      );
      if (activeSyncRuns.get(accountId) !== existing)
        return activeSyncRuns.get(accountId);
      if (
        current?.status === 'syncing' &&
        (!current.leaseUntil ||
          !(Date.parse(current.leaseUntil) > Date.parse(nowIso())))
      )
        stopSync(accountId);
      else return existing;
    }
    const run = performSyncAccount(accountId, expectedGeneration);
    activeSyncRuns.set(accountId, run);
    try {
      await run;
    } finally {
      if (activeSyncRuns.get(accountId) === run)
        activeSyncRuns.delete(accountId);
    }
  }

  async function performSyncAccount(
    accountId: string,
    expectedGeneration?: number,
  ): Promise<void> {
    validateIdentifier(accountId);
    const initial = await transaction(
      ['accounts', 'syncs'],
      'readonly',
      async (tx) => ({
        account: await result<PlatformAccount | undefined>(
          tx.objectStore('accounts').get(accountId),
        ),
        sync: await result<StoredSyncState | undefined>(
          tx.objectStore('syncs').get(accountId),
        ),
      }),
    );
    if (closed) return;
    if (
      expectedGeneration !== undefined &&
      initial.sync?.generation !== expectedGeneration
    )
      return;
    const account = initial.account;
    if (!account) throw new ApplicationError('invalid');
    if (!account.connected) throw new ApplicationError('forbidden');
    const adapter = dependencies.adapters?.[account.platform];
    if (!adapter) throw new ApplicationError('unsupported');
    const controller = new AbortController();
    const runId = crypto.randomUUID();
    activeSyncs.set(accountId, controller);
    let checkpoint: StoredSyncState | null = null;

    async function currentRun(tx: IDBTransaction): Promise<StoredSyncState> {
      const storedAccount = await result<PlatformAccount | undefined>(
        tx.objectStore('accounts').get(accountId),
      );
      const current = await result<StoredSyncState | undefined>(
        tx.objectStore('syncs').get(accountId),
      );
      if (
        controller.signal.aborted ||
        !storedAccount?.connected ||
        !current ||
        !checkpoint ||
        current.runId !== runId ||
        current.leaseOwner !== instanceId ||
        current.generation !== checkpoint.generation ||
        current.cursor !== checkpoint.cursor ||
        current.status !== 'syncing' ||
        !current.leaseUntil ||
        !(Date.parse(current.leaseUntil) > Date.parse(nowIso()))
      )
        throw new PlatformAdapterError('cancelled');
      return current;
    }

    try {
      checkpoint = await transaction(
        ['accounts', 'syncs'],
        'readwrite',
        async (tx) => {
          const storedAccount = await result<PlatformAccount | undefined>(
            tx.objectStore('accounts').get(accountId),
          );
          const syncs = tx.objectStore('syncs');
          const previous =
            (await result<StoredSyncState | undefined>(syncs.get(accountId))) ??
            initialSyncState(accountId);
          if (
            controller.signal.aborted ||
            !storedAccount?.connected ||
            previous.generation !== (initial.sync?.generation ?? 0)
          )
            throw new PlatformAdapterError('cancelled');
          const now = nowIso();
          if (
            previous.status === 'syncing' &&
            previous.leaseUntil !== null &&
            previous.leaseUntil !== undefined &&
            Number.isFinite(Date.parse(previous.leaseUntil)) &&
            Date.parse(previous.leaseUntil) > Date.parse(now)
          )
            return null;
          const supported =
            storedAccount.starSyncAvailable &&
            adapter.supportsStarredRepositories;
          const resume =
            (previous.cursor !== null || previous.reconciling === true) &&
            (previous.status === 'syncing' ||
              (previous.status === 'error' &&
                (previous.error === null ||
                  previous.error === 'network' ||
                  previous.error === 'rate-limited')));
          const next: StoredSyncState = {
            ...previous,
            runId,
            leaseOwner: supported ? instanceId : null,
            leaseUntil: supported ? leaseUntil(now) : null,
            status: supported ? 'syncing' : 'unsupported',
            cursor: supported ? (resume ? previous.cursor : '1') : null,
            generation: resume ? previous.generation : previous.generation + 1,
            page: resume ? previous.page : 1,
            readCount: resume ? previous.readCount : 0,
            reconciliationIncomplete: resume
              ? (previous.reconciliationIncomplete ?? false)
              : false,
            reconciling: resume && previous.reconciling === true,
            error: supported ? null : 'unsupported',
            incomplete: true,
          };
          await result(syncs.put(next));
          return next;
        },
      );
      if (!checkpoint) return;
      dependencies.onSyncProgress?.();
      if (checkpoint.status === 'unsupported') return;
      let token: string | null | undefined;
      try {
        token = await dependencies.credentials?.get(accountId);
      } catch {
        throw new ApplicationError('storage');
      }
      if (typeof token !== 'string' || !token.trim() || token.length > 4096)
        throw new PlatformAdapterError('unauthorized');

      while (checkpoint.cursor !== null) {
        if (controller.signal.aborted)
          throw new PlatformAdapterError('cancelled');
        await transaction(['accounts', 'syncs'], 'readonly', currentRun);
        if (controller.signal.aborted)
          throw new PlatformAdapterError('cancelled');
        const cursor = checkpoint.cursor;
        let page: StarredPage;
        try {
          page = await adapter.starredPage(token, cursor, controller.signal);
        } catch (error) {
          throw error instanceof PlatformAdapterError
            ? error
            : new PlatformAdapterError('network');
        }
        if (controller.signal.aborted)
          throw new PlatformAdapterError('cancelled');
        if (
          !page ||
          !Array.isArray(page.repositories) ||
          (page.nextCursor !== null &&
            (typeof page.nextCursor !== 'string' ||
              !/^[1-9]\d*$/.test(page.nextCursor) ||
              !Number.isSafeInteger(Number(page.nextCursor)) ||
              Number(page.nextCursor) <= Number(cursor)))
        )
          throw new PlatformAdapterError('invalid-response');
        checkpoint = await transaction(
          [...projectStores, 'accounts', 'syncs'],
          'readwrite',
          async (tx) => {
            const current = await currentRun(tx);
            for (const repository of page.repositories) {
              if (controller.signal.aborted)
                throw new PlatformAdapterError('cancelled');
              await saveSyncedRepository(
                tx,
                account,
                current.generation,
                repository,
              );
            }
            if (controller.signal.aborted)
              throw new PlatformAdapterError('cancelled');
            const next: StoredSyncState = {
              ...current,
              cursor: page.nextCursor,
              reconciling: page.nextCursor === null,
              page: page.nextCursor === null ? current.page : current.page + 1,
              readCount: current.readCount + page.repositories.length,
              status: 'syncing',
              leaseOwner: instanceId,
              leaseUntil: leaseUntil(),
              error: null,
              incomplete: true,
            };
            if (page.nextCursor === null) {
              const projects = await result<StoredProject[]>(
                tx.objectStore('projects').getAll(),
              );
              for (const project of projects)
                if (
                  project.scope.kind === 'platform-account' &&
                  project.scope.accountId === accountId &&
                  project.syncGeneration !== current.generation
                )
                  tx.objectStore('projects').put({
                    ...project,
                    availability: 'unknown',
                  });
            }
            if (controller.signal.aborted)
              throw new PlatformAdapterError('cancelled');
            await result(tx.objectStore('syncs').put(next));
            return next;
          },
        );
        dependencies.onSyncProgress?.();
      }
      const missing = await transaction(
        [...projectStores, 'accounts', 'syncs'],
        'readonly',
        async (tx) => {
          const current = await currentRun(tx);
          const projects = await result<StoredProject[]>(
            tx.objectStore('projects').getAll(),
          );
          return Promise.all(
            projects
              .filter(
                (project) =>
                  project.scope.kind === 'platform-account' &&
                  project.scope.accountId === accountId &&
                  project.syncGeneration !== current.generation,
              )
              .map(async (project) => {
                const view = await loadProject(tx, project.id);
                const sameUrl = await result<StoredRepository[]>(
                  tx
                    .objectStore('repositories')
                    .index('scope-url')
                    .getAll([
                      account.platform,
                      scopeIdentity(project.scope),
                      view.repository.url,
                    ]),
                );
                return { project: view, ambiguousUrl: sameUrl.length > 1 };
              }),
          );
        },
      );
      let incomplete =
        (checkpoint.reconciliationIncomplete ?? false) ||
        (missing.length > 0 && !adapter.checkRepository) ||
        missing.some(
          ({ project, ambiguousUrl }) =>
            ambiguousUrl || project.repository.stableId === null,
        );
      for (const { project, ambiguousUrl } of missing) {
        if (!adapter.checkRepository) break;
        if (ambiguousUrl || project.repository.stableId === null) {
          incomplete = true;
          continue;
        }
        await transaction(['accounts', 'syncs'], 'readonly', currentRun);
        let checked: RepositoryCheckResult;
        try {
          checked = await adapter.checkRepository(
            token,
            project.repository,
            controller.signal,
          );
        } catch (error) {
          throw error instanceof PlatformAdapterError
            ? error
            : new PlatformAdapterError('network');
        }
        if (
          !checked ||
          (checked.status !== 'starred' &&
            checked.status !== 'not-starred' &&
            checked.status !== 'inaccessible') ||
          (checked.status === 'inaccessible'
            ? checked.repository !== null
            : !checked.repository ||
              checked.repository.stableId !== project.repository.stableId)
        )
          throw new PlatformAdapterError('invalid-response');
        if (checked.status !== 'not-starred') incomplete = true;
        checkpoint = await transaction(
          [...projectStores, 'accounts', 'syncs'],
          'readwrite',
          async (tx) => {
            const current = await currentRun(tx);
            const stored = await result<StoredProject | undefined>(
              tx.objectStore('projects').get(project.id),
            );
            if (stored) {
              if (checked.repository) {
                const id = await saveSyncedRepository(
                  tx,
                  account,
                  current.generation,
                  {
                    ...checked.repository,
                    starredAt: stored.starredAt,
                  },
                );
                if (id !== project.id) throw new ApplicationError('conflict');
              }
              await result(
                tx.objectStore('projects').put({
                  ...stored,
                  syncGeneration: current.generation,
                  starState:
                    checked.status === 'not-starred'
                      ? 'not-starred'
                      : checked.status === 'starred'
                        ? 'api-confirmed'
                        : stored.starState,
                  availability:
                    checked.status === 'not-starred'
                      ? 'available'
                      : checked.status === 'inaccessible'
                        ? 'inaccessible'
                        : 'unknown',
                  lastCheckedAt: nowIso(),
                } satisfies StoredProject),
              );
            }
            const next = {
              ...current,
              reconciliationIncomplete: incomplete,
              leaseUntil: leaseUntil(),
            };
            await result(tx.objectStore('syncs').put(next));
            return next;
          },
        );
      }
      checkpoint = await transaction(
        ['accounts', 'syncs'],
        'readwrite',
        async (tx) => {
          const current = await currentRun(tx);
          const next: StoredSyncState = {
            ...current,
            status: 'complete',
            reconciling: false,
            leaseOwner: null,
            leaseUntil: null,
            lastSuccessfulAt: incomplete ? current.lastSuccessfulAt : nowIso(),
            incomplete,
          };
          await result(tx.objectStore('syncs').put(next));
          return next;
        },
      );
      dependencies.onSyncProgress?.();
    } catch (error) {
      if (closed && controller.signal.aborted) return;
      const storageError =
        error instanceof ApplicationError && error.code === 'storage';
      if (
        !storageError &&
        (controller.signal.aborted ||
          (error instanceof PlatformAdapterError && error.code === 'cancelled'))
      )
        return;
      const syncError: AccountSyncError | null = storageError
        ? null
        : error instanceof PlatformAdapterError && error.code !== 'cancelled'
          ? error.code
          : error instanceof ApplicationError && error.code === 'conflict'
            ? 'conflict'
            : 'invalid-response';
      const changed = await transaction(
        ['accounts', 'syncs'],
        'readwrite',
        async (tx) => {
          const storedAccount = await result<PlatformAccount | undefined>(
            tx.objectStore('accounts').get(accountId),
          );
          const syncs = tx.objectStore('syncs');
          const current = await result<StoredSyncState | undefined>(
            syncs.get(accountId),
          );
          if (
            !current ||
            current.runId !== runId ||
            current.leaseOwner !== instanceId ||
            current.generation !== checkpoint?.generation ||
            current.status !== 'syncing' ||
            !current.leaseUntil ||
            !(Date.parse(current.leaseUntil) > Date.parse(nowIso()))
          )
            return false;
          await result(
            syncs.put({
              ...current,
              status: storedAccount?.connected ? 'error' : 'disconnected',
              error: storedAccount?.connected ? syncError : null,
              leaseOwner: null,
              leaseUntil: null,
              incomplete: true,
            } satisfies StoredSyncState),
          );
          return true;
        },
      );
      if (changed) dependencies.onSyncProgress?.();
      if (storageError) throw error;
    } finally {
      if (activeSyncs.get(accountId) === controller)
        activeSyncs.delete(accountId);
    }
  }

  function automaticSync(sync: StoredSyncState) {
    return (
      sync.status !== 'unsupported' &&
      sync.status !== 'disconnected' &&
      (sync.status !== 'error' ||
        sync.error === null ||
        sync.error === 'network' ||
        sync.error === 'rate-limited')
    );
  }

  async function connectedAccountIds(
    predicate: (sync: StoredSyncState) => boolean,
  ): Promise<string[]> {
    return transaction(['accounts', 'syncs'], 'readonly', async (tx) => {
      const [accounts, syncs] = await Promise.all([
        result<PlatformAccount[]>(tx.objectStore('accounts').getAll()),
        result<StoredSyncState[]>(tx.objectStore('syncs').getAll()),
      ]);
      const syncById = new Map(syncs.map((sync) => [sync.id, sync]));
      return accounts
        .filter((account) => {
          const sync = syncById.get(account.id);
          return (
            account.connected &&
            account.starSyncAvailable &&
            !!sync &&
            predicate(sync)
          );
        })
        .map((account) => account.id);
    });
  }

  async function syncAccounts(accountIds: string[]): Promise<void> {
    await Promise.all(
      accountIds.map(async (accountId) => {
        try {
          await syncAccount(accountId);
        } catch {
          // The sync state records platform failures; one account must not stop another.
        }
      }),
    );
  }

  async function syncOnOpen(): Promise<void> {
    const accountIds = await connectedAccountIds(automaticSync);
    for (const accountId of accountIds)
      void syncAccount(accountId).catch(() => undefined);
  }

  async function resumeIncompleteSyncs(): Promise<void> {
    const accountIds = await connectedAccountIds(
      (sync) =>
        (sync.status === 'syncing' || sync.status === 'error') &&
        automaticSync(sync),
    );
    await syncAccounts(accountIds);
  }

  async function setSyncSchedule(input: SyncScheduleInput): Promise<void> {
    const intervalMinutes =
      input?.intervalMinutes === undefined
        ? DEFAULT_SYNC_INTERVAL_MINUTES
        : input.intervalMinutes;
    if (
      !input ||
      typeof input.enabled !== 'boolean' ||
      !Number.isSafeInteger(intervalMinutes) ||
      intervalMinutes < 1 ||
      intervalMinutes > 1440
    )
      throw new ApplicationError('invalid');
    const now = nowIso();
    await transaction(['settings'], 'readwrite', async (tx) => {
      const schedule: SyncSchedule = {
        enabled: input.enabled,
        intervalMinutes,
        nextRunAt: input.enabled ? afterMinutes(now, intervalMinutes) : null,
        lastRunAt: (await loadSyncSchedule(tx)).lastRunAt,
      };
      await result(
        tx
          .objectStore('settings')
          .put({ id: 'sync-schedule', value: schedule }),
      );
    });
  }

  async function runScheduledSyncs(): Promise<void> {
    const now = nowIso();
    const dueAccounts = await transaction(
      ['settings', 'accounts', 'syncs'],
      'readwrite',
      async (tx) => {
        const current = await loadSyncSchedule(tx);
        if (
          !current.enabled ||
          !current.nextRunAt ||
          Date.parse(current.nextRunAt) > Date.parse(now)
        )
          return [];
        const accounts = await result<PlatformAccount[]>(
          tx.objectStore('accounts').getAll(),
        );
        const syncs = tx.objectStore('syncs');
        const due: string[] = [];
        for (const account of accounts) {
          if (!account.connected || !account.starSyncAvailable) continue;
          const sync =
            (await result<StoredSyncState | undefined>(
              syncs.get(account.id),
            )) ?? initialSyncState(account.id);
          if (
            !automaticSync(sync) ||
            (sync.status === 'syncing' &&
              sync.leaseUntil &&
              Date.parse(sync.leaseUntil) > Date.parse(now))
          )
            continue;
          // Persist the work with the due time so worker suspension cannot consume it.
          await result(
            syncs.put({
              ...sync,
              status: 'syncing',
              runId: null,
              leaseOwner: null,
              leaseUntil: now,
              incomplete: true,
            } satisfies StoredSyncState),
          );
          due.push(account.id);
        }
        await result(
          tx.objectStore('settings').put({
            id: 'sync-schedule',
            value: {
              ...current,
              nextRunAt: afterMinutes(now, current.intervalMinutes),
              lastRunAt: now,
            } satisfies SyncSchedule,
          }),
        );
        return due;
      },
    );
    await syncAccounts(dueAccounts);
  }

  async function disconnectAccount(accountId: string): Promise<void> {
    validateIdentifier(accountId);
    stopSync(accountId);
    const credentials = dependencies.credentials;
    if (!credentials) throw new ApplicationError('unsupported');
    await changeCredentials(async () => {
      await transaction(['accounts', 'syncs'], 'readwrite', async (tx) => {
        const accounts = tx.objectStore('accounts');
        const account = await result<PlatformAccount | undefined>(
          accounts.get(accountId),
        );
        if (!account) throw new ApplicationError('invalid');
        await result(accounts.put({ ...account, connected: false }));
        const syncs = tx.objectStore('syncs');
        const current =
          (await result<StoredSyncState | undefined>(syncs.get(accountId))) ??
          initialSyncState(accountId);
        await result(
          syncs.put({
            ...current,
            generation: current.generation + 1,
            runId: null,
            leaseOwner: null,
            leaseUntil: null,
            status: 'disconnected',
            cursor: null,
            error: null,
            incomplete: true,
          } satisfies StoredSyncState),
        );
      });
      stopSync(accountId);
      try {
        await credentials.remove(accountId);
      } catch {
        throw new ApplicationError('storage');
      }
    });
    dependencies.onSyncProgress?.();
  }

  async function deleteAccountData(accountId: string): Promise<void> {
    validateIdentifier(accountId);
    stopSync(accountId);
    await transaction(
      [...projectStores, 'accounts', 'syncs'],
      'readwrite',
      async (tx) => {
        const account = await result<PlatformAccount | undefined>(
          tx.objectStore('accounts').get(accountId),
        );
        if (!account) throw new ApplicationError('invalid');
        const projects = await result<StoredProject[]>(
          tx.objectStore('projects').getAll(),
        );
        for (const project of projects)
          if (
            project.scope.kind === 'platform-account' &&
            project.scope.accountId === accountId
          ) {
            tx.objectStore('projects').delete(project.id);
            tx.objectStore('repositories').delete(project.id);
            tx.objectStore('records').delete(project.id);
          }
        const syncs = tx.objectStore('syncs');
        const current =
          (await result<StoredSyncState | undefined>(syncs.get(accountId))) ??
          initialSyncState(accountId);
        await result(
          syncs.put({
            ...initialSyncState(accountId),
            status: !account.starSyncAvailable
              ? 'unsupported'
              : account.connected
                ? 'idle'
                : 'disconnected',
            generation: current.generation + 1,
            error: !account.starSyncAvailable ? 'unsupported' : null,
          }),
        );
      },
    );
    stopSync(accountId);
    dependencies.onSyncProgress?.();
  }

  async function claimProject(
    projectId: string,
    accountId: string,
    targetProjectId?: string,
  ): Promise<StarProject> {
    validateIdentifier(projectId);
    validateIdentifier(accountId);
    if (targetProjectId !== undefined) validateIdentifier(targetProjectId);
    return transaction(
      [...projectStores, 'accounts'],
      'readwrite',
      async (tx) => {
        const source = await loadProject(tx, projectId);
        const account = await result<PlatformAccount | undefined>(
          tx.objectStore('accounts').get(accountId),
        );
        if (
          !account ||
          (source.scope.kind === 'platform-account' &&
            (source.scope.accountId !== accountId ||
              targetProjectId === undefined)) ||
          source.repository.platform !== account.platform
        )
          throw new ApplicationError('unconfirmed');
        const scopeKey = scopeIdentity({
          kind: 'platform-account',
          accountId,
          login: account.login,
        });
        const repositories = tx.objectStore('repositories');
        let targetId = targetProjectId;
        if (targetId === undefined) {
          const [stableMatches, urlMatches] = await Promise.all([
            source.repository.stableId === null
              ? Promise.resolve([] as StoredRepository[])
              : result<StoredRepository[]>(
                  repositories
                    .index('scope-stable-id')
                    .getAll([
                      account.platform,
                      scopeKey,
                      source.repository.stableId,
                    ]),
                ),
            result<StoredRepository[]>(
              repositories
                .index('scope-url')
                .getAll([account.platform, scopeKey, source.repository.url]),
            ),
          ]);
          if (stableMatches.length > 1 || urlMatches.length > 1)
            throw new ApplicationError('conflict');
          const stableMatch = stableMatches[0];
          const urlMatch = urlMatches[0];
          if (stableMatch && urlMatch && stableMatch.id !== urlMatch.id)
            throw new ApplicationError('conflict');
          targetId = (stableMatch ?? urlMatch)?.id;
        }
        if (!targetId || targetId === source.id)
          throw new ApplicationError('unconfirmed');
        const target = await loadProject(tx, targetId);
        if (
          target.scope.kind !== 'platform-account' ||
          target.scope.accountId !== accountId ||
          target.repository.platform !== account.platform ||
          target.starState !== 'api-confirmed' ||
          target.availability !== 'available' ||
          (source.repository.stableId !== null &&
            target.repository.stableId !== null &&
            source.repository.stableId !== target.repository.stableId)
        )
          throw new ApplicationError('unconfirmed');
        const note =
          source.record.note &&
          target.record.note &&
          source.record.note !== target.record.note
            ? null
            : source.record.note || target.record.note;
        const explanation =
          source.record.explanation &&
          target.record.explanation &&
          source.record.explanation !== target.record.explanation
            ? null
            : source.record.explanation || target.record.explanation;
        if (note === null || explanation === null)
          throw new ApplicationError('conflict');
        const tags = [
          ...new Set([...target.record.tags, ...source.record.tags]),
        ];
        if (tags.length > 50) throw new ApplicationError('conflict');
        const stableId =
          target.repository.stableId ?? source.repository.stableId;
        if (stableId !== null) {
          const owner = await result<StoredRepository | undefined>(
            repositories
              .index('scope-stable-id')
              .get([account.platform, scopeKey, stableId]),
          );
          if (owner && owner.id !== source.id && owner.id !== target.id)
            throw new ApplicationError('conflict');
        }
        await result(
          tx.objectStore('records').put({
            id: target.id,
            note,
            explanation,
            tags,
            revision: target.record.revision + 1,
            updatedAt: nowIso(),
          } satisfies StoredRecord),
        );
        const targetRepository = await result<StoredRepository | undefined>(
          repositories.get(target.id),
        );
        if (!targetRepository) throw new ApplicationError('invalid');
        const previousUrls = [
          ...new Set([
            ...(targetRepository.previousUrls ?? []),
            ...(source.repository.previousUrls ?? []),
            source.repository.url,
          ]),
        ].filter((url) => url !== targetRepository.url);
        await result(repositories.delete(projectId));
        await result(
          repositories.put({ ...targetRepository, stableId, previousUrls }),
        );
        tx.objectStore('projects').delete(projectId);
        tx.objectStore('records').delete(projectId);
        return loadProject(tx, target.id);
      },
    );
  }

  return {
    async snapshot(): Promise<AppSnapshot> {
      return transaction(
        [...projectStores, 'settings', 'accounts', 'syncs'],
        'readonly',
        async (tx) => {
          const [
            projects,
            repositories,
            records,
            preferences,
            accounts,
            syncs,
            syncSchedule,
          ] = await Promise.all([
            result<StoredProject[]>(tx.objectStore('projects').getAll()),
            result<StoredRepository[]>(tx.objectStore('repositories').getAll()),
            result<StoredRecord[]>(tx.objectStore('records').getAll()),
            loadPreferences(tx),
            result<PlatformAccount[]>(tx.objectStore('accounts').getAll()),
            result<StoredSyncState[]>(tx.objectStore('syncs').getAll()),
            loadSyncSchedule(tx),
          ]);
          const repositoryById = new Map(
            repositories.map((repository) => [repository.id, repository]),
          );
          const recordById = new Map(
            records.map((record) => [record.id, record]),
          );
          const items = projects.map((project) =>
            projectView(
              project,
              repositoryById.get(project.id),
              recordById.get(project.id),
            ),
          );
          items.sort(
            (left, right) =>
              right.record.updatedAt.localeCompare(left.record.updatedAt) ||
              left.id.localeCompare(right.id),
          );
          const syncValues = syncs.map(syncView);
          const syncStatus =
            accounts.length === 0
              ? 'not-connected'
              : syncValues.some((state) => state.status === 'syncing')
                ? 'syncing'
                : syncValues.some((state) => state.status === 'error')
                  ? 'error'
                  : syncValues.some((state) => state.incomplete)
                    ? 'incomplete'
                    : 'complete';
          return {
            projects: items,
            preferences,
            accounts,
            syncs: Object.fromEntries(
              syncs.map((sync) => [sync.id, syncView(sync)]),
            ),
            syncStatus,
            syncSchedule,
          };
        },
      );
    },
    async search(input) {
      const query = validated(localSearchQuerySchema, input);
      return searchSnapshot(await this.snapshot(), query);
    },
    preferences() {
      return transaction(['settings'], 'readonly', loadPreferences);
    },
    async observe(input: PageObservation, unclaimedScopeId: string) {
      const observation = validated(observationSchema, input);
      const { platform } = normalizeRepositoryUrl(observation.url);
      validateIdentifier(unclaimedScopeId);
      const scope: ProjectScope =
        observation.viewerLogin === null
          ? { kind: 'unclaimed', id: unclaimedScopeId }
          : {
              kind: 'pending-account',
              login:
                platform === 'github'
                  ? observation.viewerLogin.toLowerCase()
                  : observation.viewerLogin,
            };
      return saveObservation(
        observation,
        scope,
        observation.starred ? 'page-confirmed' : 'not-starred',
      );
    },
    async addProject(url: string) {
      if (typeof url !== 'string') throw new ApplicationError('invalid');
      return saveObservation(
        {
          url,
          stableId: null,
          platformDescription: null,
          viewerLogin: null,
          starred: true,
        },
        { kind: 'unclaimed', id: 'manual:' + crypto.randomUUID() },
        'unconfirmed',
      );
    },
    saveRecord,
    clearRecord: (id, expectedRevision) =>
      saveRecord(id, { note: '', explanation: '', tags: [] }, expectedRevision),
    async setPreferences(preferences: Preferences) {
      const value = validated(preferencesSchema, preferences);
      await transaction(['settings'], 'readwrite', async (tx) => {
        await result(
          tx.objectStore('settings').put({ id: 'preferences', value }),
        );
      });
    },
    setSyncSchedule,
    syncOnOpen,
    resumeIncompleteSyncs,
    runScheduledSyncs,
    connectAccount,
    syncAccount,
    disconnectAccount,
    deleteAccountData,
    claimProject,
    async close() {
      for (const controller of activeSyncs.values()) controller.abort();
      if (database) {
        try {
          await transaction(['syncs'], 'readwrite', async (tx) => {
            const syncs = tx.objectStore('syncs');
            const states = await result<StoredSyncState[]>(syncs.getAll());
            const now = nowIso();
            for (const state of states)
              if (state.status === 'syncing' && state.leaseOwner === instanceId)
                await result(
                  syncs.put({
                    ...state,
                    leaseUntil: now,
                  } satisfies StoredSyncState),
                );
          });
        } catch {
          /* A failed close still fences this application instance locally. */
        }
        (await database).close();
      }
      closed = true;
      activeSyncs.clear();
      activeSyncRuns.clear();
      database = undefined;
    },
  };
}
