import {
  parseBackup,
  MAX_BACKUP_BYTES,
  MAX_BACKUP_PROJECTS,
  validateBackupScopes,
  validateBackupStrategy,
  validateUniqueBackupScopes,
} from './backup';
import { aiStores, createAiChat, type AiDependencies } from './ai-chat';
import { aiBatchStore } from './ai-batch';
import {
  candidateConfirmationSchema,
  candidatePromotionPlan,
  candidatePromotionSchema,
  candidatePreviewStore,
  candidateStore,
  candidateViews,
  createCandidateEdits,
  getCandidate,
  type CandidateConfirmation,
  type CandidatePromotion,
  type StoredCandidatePreview,
} from './candidates';
import {
  aiMediaStore,
  visualCardKey,
  type StoredVisualCard,
} from './ai-visual-types';
import { localSearchQuerySchema, searchSnapshot } from './local-search';
import type {
  AccountSyncError,
  AccountSyncState,
  AppSnapshot,
  BackupDocument,
  BackupImportResult,
  BackupMergeStrategy,
  BackupPreview,
  BackupPreviewItem,
  BackupProject,
  BackupProjectScope,
  BackupScopeSelection,
  GistBackupOperations,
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
import { decryptBackup, encryptBackup } from './gist-crypto';
import { createGistSync, gistSyncStore, markGistSyncDirty } from './gist-sync';
import { readSyncCloud, restoreSyncDocument } from './gist-sync-versions';
import { result } from './idb-request';
import type {
  Clock,
  CredentialStore,
  GistSyncUnlockStore,
  PlatformAdapter,
  PlatformIdentity,
  PlatformRepository,
  StarredPage,
  RepositoryCheckResult,
} from './platform-sync';
import { PlatformAdapterError } from './platform-sync';
import {
  ApplicationError,
  normalizeRepositoryUrl,
  normalizePlatformRepositoryIdentity,
  observationSchema,
  preferencesSchema,
  recordFieldsSchema,
  validated,
} from './validation';
export interface ApplicationDependencies {
  ai?: AiDependencies;
  adapters?: Record<Platform, PlatformAdapter>;
  credentials?: CredentialStore;
  clock?: Clock;
  onSyncProgress?: () => void;
  gistBackup?: GistBackupOperations;
  gistSyncUnlock?: GistSyncUnlockStore;
  onGistSyncProgress?: () => void;
}

interface StoredProject {
  id: string;
  scope: ProjectScope;
  starState: StarProject['starState'];
  starredAt: string | null;
  availability?: StarProject['availability'];
  lastCheckedAt?: string | null;
  syncGeneration?: number;
  candidateStarCheck?: string;
}
interface StoredRepository extends Repository {
  aiContextRevision?: string;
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

function openDatabase(name: string): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name, 8);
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
      if (event.oldVersion < 4)
        db.createObjectStore(gistSyncStore, { keyPath: 'id' });
      if (event.oldVersion < 5)
        for (const store of aiStores)
          db.createObjectStore(store, { keyPath: 'id' });
      if (event.oldVersion < 6)
        db.createObjectStore(aiBatchStore, { keyPath: 'id' });
      if (event.oldVersion < 7)
        db.createObjectStore(aiMediaStore, { keyPath: 'id' });
      if (event.oldVersion < 8)
        for (const store of [candidateStore, candidatePreviewStore])
          db.createObjectStore(store, { keyPath: 'id' });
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

function normalizedLogin(platform: Platform, login: string) {
  return platform === 'github' ? login.toLowerCase() : login;
}

function scopeIdentity(scope: ProjectScope) {
  switch (scope.kind) {
    case 'pending-account':
      return scope.platformUserId
        ? 'user:' + scope.platformUserId
        : 'pending:' + scope.login;
    case 'unclaimed':
      return 'unclaimed:' + scope.id;
    case 'platform-account':
      return 'account:' + scope.accountId;
  }
}

function backupScopeIdentity(
  platform: Platform,
  scope: ProjectScope | BackupProjectScope | BackupScopeSelection,
  accounts: Map<string, PlatformAccount>,
) {
  if (scope.kind === 'pending-account')
    return scope.platformUserId
      ? `${platform}:user:${scope.platformUserId}`
      : `${platform}:pending:${normalizedLogin(platform, scope.login)}`;
  if (scope.kind === 'unclaimed') return `${platform}:unclaimed:${scope.id}`;
  if ('accountId' in scope) {
    const account = accounts.get(scope.accountId);
    if (!account || account.platform !== platform)
      throw new ApplicationError('invalid');
    return `${platform}:user:${account.platformUserId}`;
  }
  if (scope.kind === 'platform-account')
    return `${platform}:user:${scope.platformUserId}`;
  throw new ApplicationError('invalid');
}

function portableBackupScope(
  project: StarProject,
  accounts: Map<string, PlatformAccount>,
): BackupProjectScope {
  if (project.scope.kind === 'unclaimed')
    return { kind: 'unclaimed', id: project.scope.id };
  if (project.scope.kind === 'pending-account')
    return {
      kind: 'pending-account',
      login: project.scope.login,
      platformUserId: project.scope.platformUserId ?? null,
    };
  const account = accounts.get(project.scope.accountId);
  if (!account || account.platform !== project.repository.platform)
    throw new ApplicationError('invalid');
  return {
    kind: 'platform-account',
    login: account.login,
    platformUserId: account.platformUserId,
  };
}

function importedProjectScope(scope: BackupProjectScope): ProjectScope {
  if (scope.kind === 'unclaimed') return { ...scope };
  return {
    kind: 'pending-account',
    login: scope.login,
    ...(scope.platformUserId ? { platformUserId: scope.platformUserId } : {}),
  };
}

function backupUrls(project: BackupProject | StarProject) {
  return new Set([
    project.repository.url,
    ...(project.repository.previousUrls ?? []),
  ]);
}

function validateBackupReferences(document: BackupDocument) {
  const accounts = new Map<string, PlatformAccount>();
  const stableIdsByScope = new Map<string, Set<string>>();
  const urlsByScope = new Map<
    string,
    Map<string, { stableIds: Set<string>; hasUnknownId: boolean }>
  >();
  for (const project of document.projects) {
    const scope = backupScopeIdentity(
      project.repository.platform,
      project.scope,
      accounts,
    );
    const stableId = project.repository.stableId;
    if (stableId !== null) {
      const identities = stableIdsByScope.get(scope) ?? new Set<string>();
      if (identities.has(stableId)) throw new ApplicationError('invalid');
      identities.add(stableId);
      stableIdsByScope.set(scope, identities);
    }
    const urls =
      urlsByScope.get(scope) ??
      new Map<string, { stableIds: Set<string>; hasUnknownId: boolean }>();
    for (const url of backupUrls(project)) {
      const identity = urls.get(url) ?? {
        stableIds: new Set<string>(),
        hasUnknownId: false,
      };
      if (
        (stableId === null &&
          (identity.hasUnknownId || identity.stableIds.size > 0)) ||
        (stableId !== null &&
          (identity.hasUnknownId || identity.stableIds.has(stableId)))
      )
        throw new ApplicationError('invalid');
      if (stableId === null) identity.hasUnknownId = true;
      else identity.stableIds.add(stableId);
      urls.set(url, identity);
    }
    urlsByScope.set(scope, urls);
  }
}

function findBackupMatch(
  imported: BackupProject,
  candidates:
    | {
        byStableId: Map<string, StarProject[]>;
        byUrl: Map<string, StarProject[]>;
      }
    | undefined,
) {
  const stableMatches =
    imported.repository.stableId === null
      ? []
      : (candidates?.byStableId.get(imported.repository.stableId) ?? []);
  const urlMatches = new Set<StarProject>();
  for (const url of backupUrls(imported))
    for (const project of candidates?.byUrl.get(url) ?? [])
      urlMatches.add(project);
  if (
    imported.repository.stableId !== null &&
    [...urlMatches].some(
      (project) =>
        project.repository.stableId !== null &&
        project.repository.stableId !== imported.repository.stableId,
    )
  )
    return { project: null, ambiguous: true };
  const compatibleUrls = [...urlMatches].filter(
    (project) =>
      imported.repository.stableId === null ||
      project.repository.stableId === null ||
      imported.repository.stableId === project.repository.stableId,
  );
  if (stableMatches.length > 1) return { project: null, ambiguous: true };
  const stableMatch = stableMatches[0];
  if (stableMatch) {
    return compatibleUrls.some((project) => project.id !== stableMatch.id)
      ? { project: null, ambiguous: true }
      : { project: stableMatch, ambiguous: false };
  }
  if (compatibleUrls.length > 1) return { project: null, ambiguous: true };
  return { project: compatibleUrls[0] ?? null, ambiguous: false };
}

function mergeBackupRecord(
  local: RecordFields,
  imported: RecordFields,
  strategy: BackupMergeStrategy,
): RecordFields {
  if (strategy === 'keep-local') return local;
  if (strategy === 'use-import') return imported;
  return {
    note: local.note || imported.note,
    explanation: local.explanation || imported.explanation,
    tags: [...new Set([...local.tags, ...imported.tags])],
  };
}

function sameRecordFields(left: RecordFields, right: RecordFields) {
  return (
    left.note === right.note &&
    left.explanation === right.explanation &&
    left.tags.length === right.tags.length &&
    left.tags.every((tag, index) => tag === right.tags[index])
  );
}

function backupPlan(
  document: BackupDocument,
  projects: StarProject[],
  accountList: PlatformAccount[],
  strategy: BackupMergeStrategy,
) {
  const accounts = new Map(accountList.map((account) => [account.id, account]));
  const projectsByScope = new Map<
    string,
    {
      byStableId: Map<string, StarProject[]>;
      byUrl: Map<string, StarProject[]>;
    }
  >();
  for (const project of projects) {
    const scope = backupScopeIdentity(
      project.repository.platform,
      project.scope,
      accounts,
    );
    const group = projectsByScope.get(scope) ?? {
      byStableId: new Map<string, StarProject[]>(),
      byUrl: new Map<string, StarProject[]>(),
    };
    const stableId = project.repository.stableId;
    if (stableId !== null) {
      const matches = group.byStableId.get(stableId) ?? [];
      matches.push(project);
      group.byStableId.set(stableId, matches);
    }
    for (const url of backupUrls(project)) {
      const matches = group.byUrl.get(url) ?? [];
      matches.push(project);
      group.byUrl.set(url, matches);
    }
    projectsByScope.set(scope, group);
  }
  const operations: {
    index: number;
    projectId?: string;
    result: RecordFields | null;
  }[] = [];
  const items: BackupPreviewItem[] = document.projects.map(
    (imported, index) => {
      const scope = backupScopeIdentity(
        imported.repository.platform,
        imported.scope,
        accounts,
      );
      const match = findBackupMatch(imported, projectsByScope.get(scope));
      const importedFields: RecordFields = {
        note: imported.record.note,
        explanation: imported.record.explanation,
        tags: imported.record.tags,
      };
      if (match.ambiguous) {
        operations.push({ index, result: null });
        return {
          index,
          status: 'ambiguous',
          reason: 'identity',
          repository: imported.repository,
          local: null,
          imported: importedFields,
          result: null,
          differences: [],
        };
      }
      if (!match.project) {
        operations.push({ index, result: importedFields });
        return {
          index,
          status: 'new',
          repository: imported.repository,
          local: null,
          imported: importedFields,
          result: importedFields,
          differences: (['note', 'explanation', 'tags'] as const).map(
            (field) => ({
              field,
              local: field === 'tags' ? [] : '',
              imported: importedFields[field],
              result: importedFields[field],
            }),
          ),
        };
      }
      const local: RecordFields = {
        note: match.project.record.note,
        explanation: match.project.record.explanation,
        tags: match.project.record.tags,
      };
      const result = mergeBackupRecord(local, importedFields, strategy);
      if (result.tags.length > 50) {
        operations.push({ index, projectId: match.project.id, result: null });
        return {
          index,
          status: 'ambiguous',
          reason: 'tags-limit',
          repository: imported.repository,
          local,
          imported: importedFields,
          result: null,
          differences: [],
        };
      }
      operations.push({ index, projectId: match.project.id, result });
      const differences: BackupPreviewItem['differences'] = [];
      for (const field of ['note', 'explanation', 'tags'] as const) {
        if (
          JSON.stringify(local[field]) !== JSON.stringify(importedFields[field])
        )
          differences.push({
            field,
            local: local[field],
            imported: importedFields[field],
            result: result[field],
          });
      }
      return {
        index,
        status: 'matched',
        repository: imported.repository,
        local,
        imported: importedFields,
        result,
        differences,
      };
    },
  );
  return {
    operations,
    preview: {
      format: document.format,
      version: document.version,
      strategy,
      counts: {
        added: items.filter((item) => item.status === 'new').length,
        matched: items.filter((item) => item.status === 'matched').length,
        ambiguous: items.filter((item) => item.status === 'ambiguous').length,
      },
      items,
    } satisfies BackupPreview,
  };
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
  const {
    id: repositoryId,
    scopeKey,
    aiContextRevision,
    ...metadata
  } = repository;
  const { id: recordId, ...personal } = record;
  const { syncGeneration, candidateStarCheck, ...membership } = project;
  void repositoryId;
  void scopeKey;
  void aiContextRevision;
  void recordId;
  void syncGeneration;
  void candidateStarCheck;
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

async function loadProjectSnapshot(tx: IDBTransaction) {
  const [storedProjects, repositories, records, accountList] =
    await Promise.all([
      result<StoredProject[]>(tx.objectStore('projects').getAll()),
      result<StoredRepository[]>(tx.objectStore('repositories').getAll()),
      result<StoredRecord[]>(tx.objectStore('records').getAll()),
      result<PlatformAccount[]>(tx.objectStore('accounts').getAll()),
    ]);
  const repositoryById = new Map(repositories.map((item) => [item.id, item]));
  const recordById = new Map(records.map((item) => [item.id, item]));
  return {
    projects: storedProjects.map((item) =>
      projectView(item, repositoryById.get(item.id), recordById.get(item.id)),
    ),
    accountList,
  };
}

function toBackupProject(
  view: StarProject,
  accounts: Map<string, PlatformAccount>,
): BackupProject {
  const { note, explanation, tags, updatedAt } = view.record;
  const {
    platform,
    url,
    owner,
    name,
    stableId,
    platformDescription,
    topics,
    previousUrls,
  } = view.repository;
  return {
    scope: portableBackupScope(view, accounts),
    repository: {
      platform,
      url,
      owner,
      name,
      stableId,
      platformDescription,
      topics,
      updatedAt: view.repository.updatedAt,
      ...(previousUrls && { previousUrls }),
    },
    starState: view.starState,
    starredAt: view.starredAt,
    availability: view.availability ?? 'unknown',
    lastCheckedAt: view.lastCheckedAt ?? null,
    record: { note, explanation, tags, updatedAt },
  };
}

async function readBackupSelection(
  tx: IDBTransaction,
  scopes: BackupScopeSelection[],
) {
  const { projects, accountList } = await loadProjectSnapshot(tx);
  const accounts = new Map(accountList.map((account) => [account.id, account]));
  const selectedScopes = new Set(
    scopes.map((scope) => backupScopeIdentity(scope.platform, scope, accounts)),
  );
  return {
    selectedScopes,
    allIds: new Set(projects.map((item) => item.id)),
    projects: projects
      .filter((view) =>
        selectedScopes.has(
          backupScopeIdentity(view.repository.platform, view.scope, accounts),
        ),
      )
      .map((view) => ({
        id: view.id,
        project: toBackupProject(view, accounts),
      })),
  };
}

async function loadProjectContext(tx: IDBTransaction, id: string) {
  const [project, repository, record] = await Promise.all([
    result<StoredProject | undefined>(tx.objectStore('projects').get(id)),
    result<StoredRepository | undefined>(
      tx.objectStore('repositories').get(id),
    ),
    result<StoredRecord | undefined>(tx.objectStore('records').get(id)),
  ]);
  return {
    project: projectView(project, repository, record),
    contextRevision: repository?.aiContextRevision ?? null,
  };
}

async function loadProject(
  tx: IDBTransaction,
  id: string,
): Promise<StarProject> {
  return (await loadProjectContext(tx, id)).project;
}

function repositoryWithContextRevision(
  next: StoredRepository,
  previous: StoredRepository | undefined,
) {
  if (!previous) return next;
  const changed =
    previous.url !== next.url ||
    previous.platformDescription !== next.platformDescription ||
    JSON.stringify(previous.topics ?? null) !==
      JSON.stringify(next.topics ?? null);
  return {
    ...next,
    aiContextRevision: changed
      ? crypto.randomUUID()
      : previous.aiContextRevision,
  };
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
  function requireGistBackup() {
    if (!dependencies.gistBackup) throw new ApplicationError('unsupported');
    return dependencies.gistBackup;
  }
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
    trackGist: boolean | ((value: T) => boolean) = true,
  ): Promise<T> {
    const db = await getDatabase();
    if (closed) throw new ApplicationError('storage');
    const track =
      trackGist &&
      dependencies.gistBackup &&
      mode === 'readwrite' &&
      stores.includes('records');
    let tx: IDBTransaction;
    try {
      tx = db.transaction(
        track ? [...new Set([...stores, 'settings'])] : stores,
        mode,
      );
    } catch {
      throw new ApplicationError('storage');
    }
    const complete = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(new ApplicationError('storage'));
      tx.onabort = () =>
        reject(
          new ApplicationError(
            stores.includes(aiMediaStore) &&
              tx.error?.name === 'QuotaExceededError'
              ? 'ai-image-quota'
              : 'storage',
          ),
        );
    });
    try {
      const value = await work(tx);
      const dirty =
        track &&
        (typeof trackGist !== 'function' || trackGist(value)) &&
        (await markGistSyncDirty(tx, clock.now().getTime()));
      await complete;
      if (dirty) dependencies.onGistSyncProgress?.();
      return value;
    } catch (error) {
      try {
        tx.abort();
      } catch {
        /* A failed request may already have aborted it. */
      }
      await complete.catch(() => undefined);
      if (
        stores.includes(aiMediaStore) &&
        error instanceof DOMException &&
        error.name === 'QuotaExceededError'
      )
        throw new ApplicationError('ai-image-quota');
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
      tx.objectStore('repositories').put(
        repositoryWithContextRevision(repository, previous),
      );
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

  async function writeRecord(
    tx: IDBTransaction,
    project: StarProject,
    fields: RecordFields,
  ) {
    const record: StoredRecord = {
      id: project.id,
      note: fields.note,
      explanation: fields.explanation,
      tags: [...new Set(fields.tags.filter(Boolean))],
      revision: project.record.revision + 1,
      updatedAt: nowIso(),
    };
    await result(tx.objectStore('records').put(record));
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
      await writeRecord(tx, project, fields);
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

  function normalizeSyncedRepository(
    platform: Platform,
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
      normalized = normalizePlatformRepositoryIdentity(platform, input);
    } catch {
      throw new ApplicationError('invalid-response');
    }
    if (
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

    return normalized;
  }

  function accountScope({ id, login }: PlatformAccount): ProjectScope {
    return { kind: 'platform-account', accountId: id, login };
  }

  async function matchingSyncedRepository(
    tx: IDBTransaction,
    account: PlatformAccount,
    stableId: string | null,
    url: string,
    requireUnambiguous = false,
  ) {
    const scopeKey = scopeIdentity(accountScope(account));
    const repositories = tx.objectStore('repositories');
    const [stableMatches, urlMatches] = await Promise.all([
      stableId === null
        ? Promise.resolve([] as StoredRepository[])
        : result<StoredRepository[]>(
            repositories
              .index('scope-stable-id')
              .getAll([account.platform, scopeKey, stableId]),
          ),
      result<StoredRepository[]>(
        repositories
          .index('scope-url')
          .getAll([account.platform, scopeKey, url]),
      ),
    ]);
    if (stableMatches.length > 1) throw new ApplicationError('conflict');
    const stableMatch = stableMatches[0];
    if (
      requireUnambiguous &&
      (urlMatches.length > 1 ||
        urlMatches.some((match) =>
          stableMatch ? match.id !== stableMatch.id : match.stableId !== null,
        ))
    )
      throw new ApplicationError('candidate-identity-conflict');
    const compatibleUrls = urlMatches.filter(
      (repository) =>
        repository.stableId === null || repository.stableId === stableId,
    );
    if (!stableMatch && stableId === null && compatibleUrls.length > 1)
      throw new ApplicationError('conflict');
    // URL reuse is not identity: retain both records for explicit matching.
    const urlMatch =
      (urlMatches.length === 1 || stableId === null) &&
      compatibleUrls.length === 1
        ? compatibleUrls[0]
        : undefined;
    return stableMatch ?? urlMatch;
  }

  async function saveSyncedRepository(
    tx: IDBTransaction,
    account: PlatformAccount,
    generation: number | undefined,
    input: PlatformRepository,
  ) {
    const normalized = normalizeSyncedRepository(account.platform, input);
    const previous = await matchingSyncedRepository(
      tx,
      account,
      input.stableId,
      normalized.url,
    );
    const scope = accountScope(account);
    const scopeKey = scopeIdentity(scope);
    const repositories = tx.objectStore('repositories');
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
      syncGeneration: generation ?? existing?.syncGeneration,
      ...(generation === undefined && {
        candidateStarCheck: crypto.randomUUID(),
      }),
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
    repositories.put(repositoryWithContextRevision(repository, previous));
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

  const candidatePromotionStores = [
    candidateStore,
    candidatePreviewStore,
    'accounts',
    'syncs',
    ...projectStores,
  ];

  async function candidateAccount(
    tx: IDBTransaction,
    id: string,
    platform: Platform,
  ) {
    const account = await result<PlatformAccount | undefined>(
      tx.objectStore('accounts').get(id),
    );
    if (!account?.connected || account.platform !== platform)
      throw new ApplicationError('candidate-account');
    const sync = await result<StoredSyncState | undefined>(
      tx.objectStore('syncs').get(id),
    );
    if (!sync) throw new ApplicationError('storage');
    return { account, sync };
  }

  async function verifyCandidateStar(input: CandidatePromotion) {
    const evidence = await transaction(
      [candidateStore, 'accounts', 'syncs'],
      'readonly',
      async (tx) => {
        const candidate = await getCandidate(
          tx.objectStore(candidateStore),
          input.id,
        );
        const state = await candidateAccount(
          tx,
          input.accountId,
          candidate.repository.platform,
        );
        return { candidate, ...state };
      },
    );
    const { candidate, account } = evidence;
    const adapter = dependencies.adapters?.[account.platform];
    if (!adapter?.checkRepository)
      throw new ApplicationError('candidate-star-unsupported');
    let token: string | null | undefined;
    try {
      token = await dependencies.credentials?.get(account.id);
    } catch {
      throw new ApplicationError('storage');
    }
    if (typeof token !== 'string' || !token.trim() || token.length > 4096)
      throw new ApplicationError('unauthorized');
    const signal = AbortSignal.timeout(20_000);
    try {
      const identity = await adapter.authenticate(token, signal);
      if (identity.platformUserId !== account.platformUserId)
        throw new ApplicationError('candidate-account');
      const checked = await adapter.checkRepository(
        token,
        candidate.repository,
        signal,
      );
      if (checked.status === 'not-starred')
        throw new ApplicationError('candidate-not-starred');
      if (
        checked.status !== 'starred' ||
        checked.repository?.stableId !== candidate.repository.stableId
      )
        throw new ApplicationError('candidate-star-unknown');
      const { url } = normalizeSyncedRepository(
        account.platform,
        checked.repository,
      );
      return { ...evidence, repository: checked.repository, url };
    } catch (error) {
      if (error instanceof ApplicationError) throw error;
      if (error instanceof PlatformAdapterError && error.code === 'unsupported')
        throw new ApplicationError('candidate-star-unsupported');
      throw new ApplicationError(
        error instanceof PlatformAdapterError && error.code !== 'cancelled'
          ? error.code
          : 'candidate-star-unknown',
      );
    }
  }

  async function candidatePlan(
    tx: IDBTransaction,
    evidence: Awaited<ReturnType<typeof verifyCandidateStar>>,
  ) {
    const candidate = await getCandidate(
      tx.objectStore(candidateStore),
      evidence.candidate.id,
    );
    const { account, sync } = await candidateAccount(
      tx,
      evidence.account.id,
      candidate.repository.platform,
    );
    if (
      candidate.revision !== evidence.candidate.revision ||
      sync.generation !== evidence.sync.generation ||
      account.platformUserId !== evidence.account.platformUserId
    )
      throw new ApplicationError('conflict');
    const match = await matchingSyncedRepository(
      tx,
      account,
      candidate.repository.stableId,
      evidence.url,
      true,
    );
    const existing = match ? await loadProject(tx, match.id) : undefined;
    const plan = candidatePromotionPlan(
      candidate,
      account,
      evidence.url,
      existing,
    );
    return { account, sync, existing, plan };
  }

  async function previewCandidatePromotion(raw: CandidatePromotion) {
    const input = validated(candidatePromotionSchema, raw);
    const evidence = await verifyCandidateStar(input);
    return transaction(
      candidatePromotionStores,
      'readwrite',
      async (tx) => {
        const { account, plan } = await candidatePlan(tx, evidence);
        const confirmation = { id: input.id, previewId: crypto.randomUUID() };
        const candidateRevision = evidence.candidate.revision;
        await result(
          tx.objectStore(candidatePreviewStore).put({
            ...confirmation,
            accountId: account.id,
            login: plan.login,
            candidateRevision,
            repositoryUrl: plan.repositoryUrl,
            existing: plan.existing,
          } satisfies StoredCandidatePreview),
        );
        return { ...plan, confirmation, candidateRevision };
      },
      false,
    );
  }

  async function loadCandidatePreview(
    tx: IDBTransaction,
    confirmation: CandidateConfirmation,
  ) {
    const stored = await result<StoredCandidatePreview | undefined>(
      tx.objectStore(candidatePreviewStore).get(confirmation.id),
    );
    if (stored?.previewId !== confirmation.previewId)
      throw new ApplicationError('conflict');
    return stored;
  }

  async function confirmCandidatePromotion(raw: CandidateConfirmation) {
    const confirmation = validated(candidateConfirmationSchema, raw);
    const receipt = await transaction(
      [candidatePreviewStore],
      'readonly',
      (tx) => loadCandidatePreview(tx, confirmation),
    );
    const evidence = await verifyCandidateStar({
      id: receipt.id,
      accountId: receipt.accountId,
    });
    return transaction(candidatePromotionStores, 'readwrite', async (tx) => {
      const stored = await loadCandidatePreview(tx, confirmation);
      const { account, sync, existing, plan } = await candidatePlan(
        tx,
        evidence,
      );
      if (
        stored.candidateRevision !== evidence.candidate.revision ||
        stored.login !== plan.login ||
        stored.repositoryUrl !== plan.repositoryUrl ||
        stored.existing?.projectId !== plan.existing?.projectId ||
        stored.existing?.revision !== plan.existing?.revision
      )
        throw new ApplicationError('conflict');
      const projectId = await saveSyncedRepository(tx, account, undefined, {
        ...evidence.repository,
        starredAt: evidence.repository.starredAt ?? existing?.starredAt ?? null,
      });
      // Reconciliation may already have taken its snapshot of missing repositories.
      if (sync.reconciling)
        await result(
          tx
            .objectStore('syncs')
            .put({ ...sync, reconciliationIncomplete: true }),
        );
      if (!existing && (plan.after.note || plan.after.tags.length))
        await writeRecord(tx, await loadProject(tx, projectId), {
          ...plan.after,
          explanation: '',
        });
      if (!plan.candidateKept)
        await result(tx.objectStore(candidateStore).delete(receipt.id));
      await result(tx.objectStore(candidatePreviewStore).delete(receipt.id));
      return { projectId, candidateKept: plan.candidateKept };
    });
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
                return {
                  project: view,
                  ambiguousUrl: sameUrl.length > 1,
                  candidateStarCheck: project.candidateStarCheck,
                };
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
      for (const { project, ambiguousUrl, candidateStarCheck } of missing) {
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
            if (
              stored &&
              stored.syncGeneration !== current.generation &&
              stored.candidateStarCheck === candidateStarCheck
            ) {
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
              reconciliationIncomplete:
                incomplete || current.reconciliationIncomplete === true,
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
          const fullListIncomplete =
            incomplete || current.reconciliationIncomplete === true;
          const next: StoredSyncState = {
            ...current,
            status: 'complete',
            reconciling: false,
            leaseOwner: null,
            leaseUntil: null,
            lastSuccessfulAt: fullListIncomplete
              ? current.lastSuccessfulAt
              : nowIso(),
            incomplete: fullListIncomplete,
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
      [
        ...projectStores,
        'accounts',
        'syncs',
        'settings',
        gistSyncStore,
        aiMediaStore,
      ],
      'readwrite',
      async (tx) => {
        const account = await result<PlatformAccount | undefined>(
          tx.objectStore('accounts').get(accountId),
        );
        if (!account) throw new ApplicationError('invalid');
        const projects = await result<StoredProject[]>(
          tx.objectStore('projects').getAll(),
        );
        const removed = new Set(
          projects
            .filter(
              ({ scope }) =>
                scope.kind === 'platform-account' &&
                scope.accountId === accountId,
            )
            .map(({ id }) => id),
        );
        await gistSync.recordDeletions(tx, removed);
        for (const id of removed) {
          for (const store of projectStores) tx.objectStore(store).delete(id);
          await result(tx.objectStore(aiMediaStore).delete(visualCardKey(id)));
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
      [...projectStores, 'accounts', aiMediaStore],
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
        const media = tx.objectStore(aiMediaStore);
        const sourceKey = visualCardKey(projectId);
        const targetKey = visualCardKey(target.id);
        const card = await result<StoredVisualCard | undefined>(
          media.get(sourceKey),
        );
        if (card && (await result(media.getKey(targetKey))) === undefined)
          await result(
            media.add({
              ...card,
              id: targetKey,
              projectPath: `${target.repository.owner}/${target.repository.name}`,
            }),
            'ai-image-quota',
          );
        await result(media.delete(sourceKey));
        return loadProject(tx, target.id);
      },
    );
  }

  const gistSync = createGistSync(
    {
      transaction: (mode, work) =>
        transaction(
          [...projectStores, 'accounts', 'settings', gistSyncStore],
          mode,
          work,
          false,
        ),
      snapshot: readBackupSelection,
      async apply(tx, previous, metadata, values) {
        if (!values.present) {
          if (previous) {
            for (const store of projectStores)
              await result(tx.objectStore(store).delete(previous.id));
          }
          return null;
        }
        const { note, explanation, tags } = values;
        if (previous) {
          const record = await result<StoredRecord | undefined>(
            tx.objectStore('records').get(previous.id),
          );
          if (!record) throw new ApplicationError('storage');
          if (!sameRecordFields(record, values))
            await result(
              tx.objectStore('records').put({
                ...record,
                note,
                explanation,
                tags,
                revision: record.revision + 1,
                updatedAt: nowIso(),
              } satisfies StoredRecord),
            );
          return previous.id;
        }
        const id = crypto.randomUUID();
        const scope = importedProjectScope(metadata.scope);
        await result(
          tx.objectStore('projects').add({
            id,
            scope,
            starState:
              metadata.starState === 'not-starred'
                ? 'not-starred'
                : 'unconfirmed',
            starredAt: metadata.starredAt,
            availability: 'unknown',
            lastCheckedAt: null,
          } satisfies StoredProject),
        );
        await result(
          tx.objectStore('repositories').add({
            ...metadata.repository,
            id,
            scopeKey: scopeIdentity(scope),
          } satisfies StoredRepository),
        );
        await result(
          tx.objectStore('records').add({
            id,
            note,
            explanation,
            tags,
            revision: 0,
            updatedAt: nowIso(),
          } satisfies StoredRecord),
        );
        return id;
      },
    },
    requireGistBackup,
    dependencies.gistSyncUnlock,
    () => clock.now().getTime(),
    () => dependencies.onGistSyncProgress?.(),
  );

  async function loadCloudBackup(
    gistId: string,
    password: string,
    allowUnencrypted: boolean,
  ) {
    const files = await requireGistBackup().readSync(gistId);
    if (files.versions.length || files.pinnedBaseline) {
      const { seed, versions } = await readSyncCloud(gistId, files, password);
      return restoreSyncDocument(
        seed,
        versions.flatMap((version) => version.entries),
      );
    }
    let value: unknown;
    try {
      value = JSON.parse(files.base);
    } catch {
      throw new ApplicationError('invalid');
    }
    const document = await decryptBackup(
      value,
      password,
      allowUnencrypted && !files.public,
    );
    return { document, syncConflictCount: 0 };
  }

  const aiChat = createAiChat(
    transaction,
    nowIso,
    {
      snapshot: () => app.snapshot(),
      search: (query) => app.search(query),
      projectStores,
      loadProject: loadProjectContext,
      writeRecord,
    },
    {
      ...createCandidateEdits(transaction),
      preview: previewCandidatePromotion,
      confirm: confirmCandidatePromotion,
      list: () =>
        transaction(
          [...projectStores, 'accounts', candidateStore],
          'readonly',
          async (tx) => {
            const { projects, accountList } = await loadProjectSnapshot(tx);
            return {
              rows: await candidateViews(tx, projects, accountList),
              accounts: accountList.map(
                ({ id, platform, login, connected }) => ({
                  id,
                  platform,
                  login,
                  connected,
                }),
              ),
              verificationAvailable: {
                github: Boolean(dependencies.adapters?.github.checkRepository),
                gitee: Boolean(dependencies.adapters?.gitee.checkRepository),
              },
            };
          },
        ),
    },
    dependencies.ai,
    dependencies.adapters,
  );
  const app: StarManagementApplication = {
    aiChat,
    getGistSyncStatus: gistSync.status,
    configureGistSync: gistSync.configure,
    unlockGistSync: gistSync.unlock,
    lockGistSync: gistSync.lock,
    runGistSync: gistSync.run,
    getGistSyncConflicts: gistSync.conflicts,
    resolveGistSyncConflict: gistSync.resolve,
    getGistBackupStatus() {
      return requireGistBackup().getStatus();
    },
    async authorizeGistBackup(token) {
      const status = await requireGistBackup().authorize(token);
      await gistSync.disarmUnless(status.target?.id ?? null);
      return status;
    },
    async disconnectGistBackup() {
      await gistSync.disarmUnless(null);
      return requireGistBackup().disconnect();
    },
    listGists() {
      return requireGistBackup().list();
    },
    async selectGist(id) {
      const status = await requireGistBackup().select(id);
      await gistSync.disarmUnless(status.target?.id ?? null);
      return status;
    },
    async saveGistBackup(
      scopes,
      password,
      encrypted,
      createSeparate,
      targetId,
    ) {
      if (!encrypted && password.length) throw new ApplicationError('invalid');
      const setup = await gistSync.status();
      if (!createSeparate && setup.enabled && setup.targetId === targetId)
        throw new ApplicationError('gist-sync-active');
      const document = await app.exportBackup(scopes);
      const content = JSON.stringify(
        encrypted ? await encryptBackup(document, password) : document,
      );
      const status = await requireGistBackup().upload(
        content,
        scopes,
        encrypted,
        createSeparate,
        targetId,
      );
      await gistSync.disarmUnless(status.target?.id ?? null);
      return status;
    },
    async restoreGistBackup(gistId, password, allowUnencrypted, strategy) {
      const restored = await loadCloudBackup(
        gistId,
        password,
        allowUnencrypted,
      );
      return {
        ...restored,
        preview: await app.previewBackup(restored.document, strategy),
      };
    },
    async downloadGistBackup(gistId, password) {
      const files = await requireGistBackup().readSync(gistId);
      if (!files.versions.length && !files.pinnedBaseline) return files.base;
      if (!password) throw new ApplicationError('backup-decrypt');
      const { seed, versions } = await readSyncCloud(gistId, files, password);
      const { document, syncConflictCount } = restoreSyncDocument(
        seed,
        versions.flatMap((version) => version.entries),
      );
      if (syncConflictCount) throw new ApplicationError('conflict');
      return JSON.stringify(await encryptBackup(document, password));
    },
    gistBackupNeedsRawContent(gistId) {
      return requireGistBackup().needsRawContent(gistId);
    },
    async deleteGistBackup(gistId) {
      const setup = await gistSync.status();
      if (setup.enabled && setup.targetId === gistId)
        await gistSync.disarmUnless(null);
      return requireGistBackup().delete(gistId);
    },
    async exportBackup(input) {
      const scopes = validateBackupScopes(input);
      validateUniqueBackupScopes(scopes);
      return transaction(
        [...projectStores, 'accounts'],
        'readonly',
        async (tx) => {
          const { projects: selection } = await readBackupSelection(tx, scopes);
          const projects = selection.map(({ project }) => project);
          if (projects.length > MAX_BACKUP_PROJECTS)
            throw new ApplicationError('invalid');
          const document = {
            format: 'star-manager-backup',
            version: 1,
            exportedAt: nowIso(),
            projects,
          } as const;
          if (
            new TextEncoder().encode(JSON.stringify(document)).byteLength >
            MAX_BACKUP_BYTES
          )
            throw new ApplicationError('invalid');
          return document;
        },
      );
    },
    async previewBackup(input, strategy) {
      const document = parseBackup(input);
      const mergeStrategy = validateBackupStrategy(strategy);
      validateBackupReferences(document);
      return transaction(
        [...projectStores, 'accounts'],
        'readonly',
        async (tx) => {
          const { projects, accountList } = await loadProjectSnapshot(tx);
          return backupPlan(document, projects, accountList, mergeStrategy)
            .preview;
        },
      );
    },
    async importBackup(input, strategy) {
      const document = parseBackup(input);
      const mergeStrategy = validateBackupStrategy(strategy);
      validateBackupReferences(document);
      return transaction(
        [...projectStores, 'accounts'],
        'readwrite',
        async (tx) => {
          const { projects, accountList } = await loadProjectSnapshot(tx);
          const plan = backupPlan(
            document,
            projects,
            accountList,
            mergeStrategy,
          );
          const projectById = new Map(
            projects.map((project) => [project.id, project]),
          );
          let added = 0;
          let updated = 0;
          let unchanged = 0;
          for (const operation of plan.operations) {
            const imported = document.projects[operation.index];
            if (!imported || !operation.result) continue;
            if (operation.projectId) {
              const local = projectById.get(operation.projectId);
              if (!local) throw new ApplicationError('conflict');
              if (!sameRecordFields(operation.result, local.record)) {
                await result(
                  tx.objectStore('records').put({
                    id: local.id,
                    ...operation.result,
                    revision: local.record.revision + 1,
                    updatedAt: nowIso(),
                  } satisfies StoredRecord),
                );
                updated++;
              } else unchanged++;
              continue;
            }
            const scope = importedProjectScope(imported.scope);
            const scopeKey = scopeIdentity(scope);
            const stableId = imported.repository.stableId;
            if (stableId !== null) {
              const existing = await result<StoredRepository | undefined>(
                tx
                  .objectStore('repositories')
                  .index('scope-stable-id')
                  .get([imported.repository.platform, scopeKey, stableId]),
              );
              if (existing) throw new ApplicationError('conflict');
            }
            const id = crypto.randomUUID();
            const repository: StoredRepository = {
              ...imported.repository,
              id,
              scopeKey,
              topics: imported.repository.topics
                ? [...imported.repository.topics]
                : null,
              ...(imported.repository.previousUrls
                ? { previousUrls: [...imported.repository.previousUrls] }
                : {}),
            };
            const project: StoredProject = {
              id,
              scope,
              starState:
                imported.starState === 'not-starred'
                  ? 'not-starred'
                  : 'unconfirmed',
              starredAt: imported.starredAt,
              availability: 'unknown',
              lastCheckedAt: null,
            };
            await result(tx.objectStore('projects').add(project));
            await result(tx.objectStore('repositories').add(repository));
            await result(
              tx.objectStore('records').add({
                id,
                ...operation.result,
                revision: 0,
                updatedAt: imported.record.updatedAt,
              } satisfies StoredRecord),
            );
            added++;
          }
          return {
            added,
            updated,
            unchanged,
            ambiguous: plan.preview.counts.ambiguous,
          } satisfies BackupImportResult;
        },
      );
    },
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
      await aiChat.stop();
      gistSync.abort();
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
  return app;
}
