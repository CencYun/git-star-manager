import type {
  AppSnapshot,
  PageObservation,
  Preferences,
  ProjectRecord,
  ProjectScope,
  RecordFields,
  Repository,
  StarManagementApplication,
  StarProject,
} from './types';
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
}
interface StoredRepository extends Repository {
  id: string;
  scopeKey: string;
}
interface StoredRecord extends ProjectRecord {
  id: string;
}
const projectStores = ['projects', 'repositories', 'records'];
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

function result<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new ApplicationError('storage'));
  });
}

function openDatabase(name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 2);
    request.onupgradeneeded = (event) => {
      const db = request.result;
      if (event.oldVersion === 0) {
        for (const store of [...projectStores, 'settings']) {
          db.createObjectStore(store, { keyPath: 'id' });
        }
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
      repositories.createIndex('scope-url', ['platform', 'scopeKey', 'url']);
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
  return scope.kind === 'pending-account'
    ? 'pending:' + scope.login
    : 'unclaimed:' + scope.id;
}

function projectView(
  project: StoredProject | undefined,
  repository: StoredRepository | undefined,
  record: StoredRecord | undefined,
): StarProject {
  if (!project || !repository || !record) throw new ApplicationError('invalid');
  const { id: repositoryId, scopeKey, ...metadata } = repository;
  const { id: recordId, ...personal } = record;
  void repositoryId;
  void scopeKey;
  void recordId;
  return { ...project, repository: metadata, record: personal };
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

/** IndexedDB transactions, not worker memory, own identity and write ordering. */
export function createApplication(
  databaseName = 'star-manager',
): StarManagementApplication {
  let database: Promise<IDBDatabase> | undefined;
  const getDatabase = () => (database ??= openDatabase(databaseName));

  async function transaction<T>(
    stores: string[],
    mode: IDBTransactionMode,
    work: (tx: IDBTransaction) => Promise<T>,
  ): Promise<T> {
    const tx = (await getDatabase()).transaction(stores, mode);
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
      if (stableRepository && urlMatch && stableRepository.id !== urlMatch.id)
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
        id,
        scope,
        starState,
        starredAt:
          input.starredAt ??
          (existing?.starState === 'not-starred'
            ? null
            : (existing?.starredAt ?? null)),
      };
      const repository: StoredRepository = {
        id,
        scopeKey,
        ...normalized,
        stableId: input.stableId ?? previous?.stableId ?? null,
        platformDescription:
          input.platformDescription ?? previous?.platformDescription ?? null,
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
          updatedAt: new Date().toISOString(),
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
        updatedAt: new Date().toISOString(),
      };
      await result(tx.objectStore('records').put(record));
      return loadProject(tx, id);
    });
  }

  return {
    async snapshot(): Promise<AppSnapshot> {
      return transaction(
        [...projectStores, 'settings'],
        'readonly',
        async (tx) => {
          const [projects, repositories, records, preferences] =
            await Promise.all([
              result<StoredProject[]>(tx.objectStore('projects').getAll()),
              result<StoredRepository[]>(
                tx.objectStore('repositories').getAll(),
              ),
              result<StoredRecord[]>(tx.objectStore('records').getAll()),
              loadPreferences(tx),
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
          return {
            projects: items,
            preferences,
            syncStatus: 'not-connected',
          };
        },
      );
    },
    preferences() {
      return transaction(['settings'], 'readonly', loadPreferences);
    },
    async observe(input: PageObservation, unclaimedScopeId: string) {
      const observation = validated(observationSchema, input);
      const { platform } = normalizeRepositoryUrl(observation.url);
      if (!unclaimedScopeId || unclaimedScopeId.length > 256)
        throw new ApplicationError('invalid');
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
    async close() {
      if (database) (await database).close();
      database = undefined;
    },
  };
}
