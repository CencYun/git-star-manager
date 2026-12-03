import { z } from 'zod';
import {
  backupScopeSelectionSchema,
  MAX_BACKUP_SCOPES,
  validateBackupScopes,
  validateUniqueBackupScopes,
} from '../application/backup';
import {
  syncBaselineFilePattern,
  syncFilePattern,
} from '../application/gist-sync-versions';
import { ApplicationError } from '../application/validation';
import type {
  BackupScopeSelection,
  GistBackupIdentity,
  GistBackupStatus,
  GistSummary,
  GistSyncFile,
} from '../application/types';

const API_ORIGIN = 'https://api.github.com';
const GIST_ORIGIN = 'https://gist.githubusercontent.com';
const BACKUP_FILENAME = 'star-manager-backup.json';
export const MAX_GIST_BACKUP_BYTES = 9 * 1024 * 1024;
const gistId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const identitySchema = z.object({
  id: z.number().int().positive(),
  login: z.string().min(1).max(100),
});
const summarySchema = z.strictObject({
  id: gistId,
  url: z.string().url(),
  owner: z.string().min(1).max(100),
  description: z.string().max(1000).nullable(),
  public: z.boolean(),
  updatedAt: z.string().datetime({ offset: true }),
});
const gistApiSchema = z.object({
  id: gistId,
  public: z.boolean(),
  description: z.string().max(1000).nullable(),
  updated_at: z.string().datetime({ offset: true }),
  owner: z.object({
    id: z.number().int().positive(),
    login: z.string().min(1).max(100),
  }),
  truncated: z.boolean().optional(),
  files: z
    .record(
      z.string(),
      z.object({
        content: z.string().optional(),
        truncated: z.boolean().optional(),
        raw_url: z.string().url().optional(),
      }),
    )
    .optional(),
});
const storedSchema = z.strictObject({
  token: z.string().min(1).max(4096).nullable(),
  identity: identitySchema.nullable(),
  target: summarySchema.nullable(),
  scopes: z.array(backupScopeSelectionSchema).max(MAX_BACKUP_SCOPES),
  encrypted: z.boolean(),
  lastSuccessAt: z.string().datetime({ offset: true }).nullable(),
});
const initialState: z.infer<typeof storedSchema> = {
  token: null,
  identity: null,
  target: null,
  scopes: [],
  encrypted: true,
  lastSuccessAt: null,
};

export interface GistBackupStorage {
  get(): Promise<unknown>;
  set(value: unknown): Promise<void>;
}

type GistFetch = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

function preserveApplicationError(error: unknown): never {
  if (error instanceof ApplicationError) throw error;
  throw new ApplicationError('network');
}

function checkResponse(response: Response): void {
  if (response.ok) return;
  if (response.status === 401) throw new ApplicationError('unauthorized');
  if (response.status === 429 || response.headers.has('retry-after'))
    throw new ApplicationError('rate-limited');
  if (response.status === 403) {
    throw new ApplicationError(
      response.headers.get('x-ratelimit-remaining') === '0'
        ? 'rate-limited'
        : 'permission',
    );
  }
  if (response.status === 404) throw new ApplicationError('not-found');
  if (response.status === 422) throw new ApplicationError('invalid');
  throw new ApplicationError('invalid-response');
}

function parseGist(value: unknown) {
  const parsed = gistApiSchema.safeParse(value);
  if (!parsed.success) throw new ApplicationError('invalid-response');
  return parsed.data;
}

function gistSummary(value: ReturnType<typeof parseGist>): GistSummary {
  return {
    id: value.id,
    url: `https://gist.github.com/${value.id}`,
    owner: value.owner.login,
    description: value.description,
    public: value.public,
    updatedAt: value.updated_at,
  };
}

function isGistId(value: string): boolean {
  return gistId.safeParse(value).success;
}

export function createGistBackupService(
  fetcher: GistFetch,
  storage: GistBackupStorage,
  now: () => Date = () => new Date(),
) {
  async function state(): Promise<z.infer<typeof storedSchema>> {
    const stored = await storage.get();
    if (stored === undefined) return { ...initialState };
    const parsed = storedSchema.safeParse(stored);
    if (!parsed.success) throw new ApplicationError('storage');
    if (
      parsed.data.target &&
      parsed.data.target.url !==
        `https://gist.github.com/${parsed.data.target.id}`
    )
      throw new ApplicationError('storage');
    return parsed.data;
  }

  async function saveState(value: z.infer<typeof storedSchema>) {
    await storage.set(value);
  }
  let stateWrites: Promise<void> = Promise.resolve();
  async function mutateState<T>(
    update: (current: z.infer<typeof storedSchema>) => {
      next: z.infer<typeof storedSchema> | null;
      result: T;
    },
  ): Promise<T> {
    const operation = stateWrites.then(async () => {
      const current = await state();
      const { next, result } = update(current);
      if (next) await saveState(next);
      return result;
    });
    stateWrites = operation.then(
      () => undefined,
      () => undefined,
    );
    return operation;
  }
  let selectionGeneration = 0;
  let authorizationGeneration = 0;

  function status(value: z.infer<typeof storedSchema>): GistBackupStatus {
    return {
      identity: value.identity,
      target: value.target,
      scopes: value.scopes,
      encrypted: value.encrypted,
      lastSuccessAt: value.lastSuccessAt,
    };
  }

  async function request(
    token: string,
    path: string,
    init: RequestInit = {},
  ): Promise<Response> {
    let response: Response;
    try {
      response = await fetcher(new URL(path, API_ORIGIN), {
        ...init,
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${token}`,
          'X-GitHub-Api-Version': '2022-11-28',
          ...(init.body ? { 'Content-Type': 'application/json' } : {}),
          ...Object.fromEntries(new Headers(init.headers).entries()),
        },
      });
    } catch (error) {
      preserveApplicationError(error);
    }
    checkResponse(response);
    return response;
  }

  async function json(response: Response): Promise<unknown> {
    try {
      return await response.json();
    } catch {
      throw new ApplicationError('invalid-response');
    }
  }

  function requireAuthorization(value: z.infer<typeof storedSchema>) {
    if (!value.token || !value.identity)
      throw new ApplicationError('unauthorized');
    return { token: value.token, identity: value.identity };
  }

  function requireOwner(
    gist: ReturnType<typeof parseGist>,
    identity: GistBackupIdentity,
  ) {
    if (gist.owner.id !== identity.id) throw new ApplicationError('permission');
  }

  async function fetchGist(
    token: string,
    identity: GistBackupIdentity,
    id: string,
    signal?: AbortSignal,
  ) {
    if (!isGistId(id)) throw new ApplicationError('invalid');
    const gist = parseGist(
      await json(
        await request(token, `/gists/${id}`, { signal, cache: 'no-store' }),
      ),
    );
    if (gist.id !== id) throw new ApplicationError('invalid-response');
    requireOwner(gist, identity);
    return gist;
  }

  function backupFiles(gist: ReturnType<typeof parseGist>) {
    if (gist.truncated) throw new ApplicationError('gist-too-large');
    const files = Object.entries(gist.files ?? {});
    const pins = files.filter(([name]) => syncBaselineFilePattern.test(name));
    if (pins.length > 1) throw new ApplicationError('gist-sync-base');
    const [name, pin] = pins[0] ?? [];
    const pinnedBaseline = name && syncBaselineFilePattern.exec(name)?.[1];
    return {
      base: pin ?? gist.files?.[BACKUP_FILENAME],
      pinnedBaseline,
      versions: files
        .filter(([name]) => syncFilePattern.test(name))
        .sort(([a], [b]) => a.localeCompare(b)),
    };
  }

  async function readFile(
    file: NonNullable<ReturnType<typeof backupFiles>['base']>,
    signal?: AbortSignal,
  ): Promise<string> {
    let content = file.content;
    if (file.truncated) {
      if (!file.raw_url) throw new ApplicationError('invalid-response');
      let url: URL;
      try {
        url = new URL(file.raw_url);
      } catch {
        throw new ApplicationError('invalid-response');
      }
      if (url.origin !== GIST_ORIGIN || url.username || url.password)
        throw new ApplicationError('invalid-response');
      let response: Response;
      try {
        response = await fetcher(url, {
          headers: { Accept: 'text/plain' },
          signal,
          redirect: 'error',
        });
      } catch (error) {
        preserveApplicationError(error);
      }
      checkResponse(response);
      try {
        content = await response.text();
      } catch {
        throw new ApplicationError('invalid-response');
      }
    }
    if (typeof content !== 'string')
      throw new ApplicationError('invalid-response');
    if (new TextEncoder().encode(content).byteLength > MAX_GIST_BACKUP_BYTES)
      throw new ApplicationError('gist-too-large');
    return content;
  }

  return {
    async getStatus() {
      return status(await state());
    },
    async authorize(input: string) {
      const generation = ++authorizationGeneration;
      const token = input.trim();
      if (!token || token.length > 4096) throw new ApplicationError('invalid');
      const user = identitySchema.safeParse(
        await json(await request(token, '/user')),
      );
      if (!user.success) throw new ApplicationError('invalid-response');
      return mutateState((previous) => {
        if (generation !== authorizationGeneration)
          return { next: null, result: status(previous) };
        const sameIdentity =
          previous.identity?.id === user.data.id ||
          (previous.identity === null &&
            previous.target?.owner.toLowerCase() ===
              user.data.login.toLowerCase());
        const next = {
          ...previous,
          token,
          identity: user.data,
          ...(sameIdentity
            ? {}
            : {
                target: null,
                scopes: [],
                encrypted: true,
                lastSuccessAt: null,
              }),
        };
        return { next, result: status(next) };
      });
    },
    async disconnect() {
      authorizationGeneration += 1;
      return mutateState((current) => {
        const next = { ...current, token: null, identity: null };
        return { next, result: status(next) };
      });
    },
    async list(): Promise<GistSummary[]> {
      const { token, identity } = requireAuthorization(await state());
      const result: GistSummary[] = [];
      for (let page = 1; ; page += 1) {
        const response = await request(
          token,
          `/gists?per_page=100&page=${page}`,
        );
        const parsed = z.array(gistApiSchema).safeParse(await json(response));
        if (!parsed.success) throw new ApplicationError('invalid-response');
        for (const item of parsed.data)
          if (item.owner.id === identity.id) result.push(gistSummary(item));
        if (
          !response.headers
            .get('link')
            ?.split(',')
            .some((link) => /;\s*rel="?next"?/.test(link))
        )
          break;
      }
      return result;
    },
    async select(id: string | null): Promise<GistBackupStatus> {
      const selection = ++selectionGeneration;
      const authorization = authorizationGeneration;
      if (id === null)
        return mutateState((current) => {
          if (
            selection !== selectionGeneration ||
            authorization !== authorizationGeneration
          )
            return { next: null, result: status(current) };
          const next = {
            ...current,
            target: null,
            scopes: [],
            encrypted: true,
            lastSuccessAt: null,
          };
          return { next, result: status(next) };
        });
      const current = await state();
      const { token, identity } = requireAuthorization(current);
      const gist = await fetchGist(token, identity, id);
      return mutateState((latest) => {
        if (
          selection !== selectionGeneration ||
          authorization !== authorizationGeneration
        )
          return { next: null, result: status(latest) };
        if (latest.token !== token || latest.identity?.id !== identity.id)
          throw new ApplicationError('conflict');
        const sameTarget = latest.target?.id === gist.id;
        const next = {
          ...latest,
          target: gistSummary(gist),
          ...(sameTarget
            ? {}
            : { scopes: [], encrypted: true, lastSuccessAt: null }),
        };
        return { next, result: status(next) };
      });
    },
    async upload(
      content: string,
      inputScopes: BackupScopeSelection[],
      encrypted: boolean,
      createSeparate: boolean,
      targetId: string | null,
    ): Promise<GistBackupStatus> {
      const scopes = validateBackupScopes(inputScopes);
      validateUniqueBackupScopes(scopes);
      if (new TextEncoder().encode(content).byteLength > MAX_GIST_BACKUP_BYTES)
        throw new ApplicationError('gist-too-large');
      const current = await state();
      const { token, identity } = requireAuthorization(current);
      const gistId = createSeparate ? null : targetId;
      const create = gistId === null;
      const target =
        gistId === null ? null : await fetchGist(token, identity, gistId);
      if (target) {
        const { pinnedBaseline, versions } = backupFiles(target);
        if (pinnedBaseline || versions.length)
          throw new ApplicationError('gist-sync-active');
      }
      if (!encrypted && target?.public) throw new ApplicationError('invalid');
      const body = JSON.stringify({
        ...(create
          ? { description: 'Star Manager backup', public: false }
          : {}),
        files: { [BACKUP_FILENAME]: { content } },
      });
      const response = create
        ? await request(token, '/gists', { method: 'POST', body })
        : await request(token, `/gists/${targetId}`, { method: 'PATCH', body });
      const gist = parseGist(await json(response));
      requireOwner(gist, identity);
      return mutateState((latest) => {
        if (latest.token !== token || latest.identity?.id !== identity.id)
          throw new ApplicationError('conflict');
        const next = {
          ...latest,
          target: gistSummary(gist),
          scopes,
          encrypted,
          lastSuccessAt: now().toISOString(),
        };
        return { next, result: status(next) };
      });
    },
    async read(gistId: string): Promise<{ content: string; public: boolean }> {
      const current = await state();
      const { token, identity } = requireAuthorization(current);
      const gist = await fetchGist(token, identity, gistId);
      const file = gist.files?.[BACKUP_FILENAME];
      if (!file) throw new ApplicationError('not-found');
      return { content: await readFile(file), public: gist.public };
    },
    async readSync(gistId: string, signal?: AbortSignal) {
      const { token, identity } = requireAuthorization(await state());
      const gist = await fetchGist(token, identity, gistId, signal);
      const { base, pinnedBaseline, versions } = backupFiles(gist);
      if (!base) throw new ApplicationError('not-found');
      return {
        public: gist.public,
        ...(pinnedBaseline && { pinnedBaseline }),
        base: await readFile(base, signal),
        versions: await Promise.all(
          versions.map(async ([name, file]) => ({
            name,
            content: await readFile(file, signal),
          })),
        ),
      };
    },
    async writeSync(
      gistId: string,
      file: GistSyncFile,
      superseded: string[],
      baseline: GistSyncFile | null,
      signal: AbortSignal,
    ) {
      const device = syncFilePattern.exec(file.name)?.[1];
      if (
        !device ||
        !isGistId(gistId) ||
        (baseline && !syncBaselineFilePattern.test(baseline.name)) ||
        superseded.some(
          (name) =>
            name === file.name || syncFilePattern.exec(name)?.[1] !== device,
        )
      )
        throw new ApplicationError('invalid');
      if (
        new TextEncoder().encode(file.content).byteLength >
        MAX_GIST_BACKUP_BYTES
      )
        throw new ApplicationError('gist-too-large');
      const current = await state();
      const { token, identity } = requireAuthorization(current);
      if (current.target?.id !== gistId || current.target.public)
        throw new ApplicationError('conflict');
      signal.throwIfAborted();
      // PATCH changes only named files. Delete only this device's observed files
      // whose contents are carried forward in the new, uniquely named checkpoint.
      const response = await request(token, `/gists/${gistId}`, {
        method: 'PATCH',
        signal,
        body: JSON.stringify({
          files: {
            ...Object.fromEntries(superseded.map((name) => [name, null])),
            ...(baseline && { [baseline.name]: { content: baseline.content } }),
            [file.name]: { content: file.content },
          },
        }),
      });
      const gist = parseGist(await json(response));
      requireOwner(gist, identity);
      if (
        gist.id !== gistId ||
        gist.public ||
        !gist.files?.[file.name] ||
        (baseline && !gist.files?.[baseline.name])
      )
        throw new ApplicationError('invalid-response');
    },
    async needsRawContent(gistId: string): Promise<boolean> {
      const current = await state();
      const { token, identity } = requireAuthorization(current);
      const gist = await fetchGist(token, identity, gistId);
      const { base, versions } = backupFiles(gist);
      if (!base) throw new ApplicationError('not-found');
      return Boolean(
        base.truncated || versions.some(([, file]) => file.truncated),
      );
    },
    async delete(id: string): Promise<GistBackupStatus> {
      const current = await state();
      const { token, identity } = requireAuthorization(current);
      await fetchGist(token, identity, id);
      await request(token, `/gists/${id}`, { method: 'DELETE' });
      return mutateState((latest) => {
        if (latest.token !== token || latest.identity?.id !== identity.id)
          throw new ApplicationError('conflict');
        if (latest.target?.id !== id)
          return { next: null, result: status(latest) };
        const next = {
          ...latest,
          target: null,
          scopes: [],
          encrypted: true,
          lastSuccessAt: null,
        };
        return { next, result: status(next) };
      });
    },
  };
}
