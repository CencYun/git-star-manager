import type { Platform } from '../application/types';
import type {
  PlatformAdapter,
  PlatformIdentity,
  PlatformRepository,
  PlatformSearchRepository,
  PlatformSearchResult,
} from '../application/platform-sync';
import {
  maxDiscoveryResults,
  PlatformAdapterError,
} from '../application/platform-sync';

function object(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    throw new PlatformAdapterError('invalid-response');
  return value as Record<string, unknown>;
}

function identifier(value: unknown): string {
  if (
    (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) ||
    (typeof value === 'string' && /^[1-9]\d{0,29}$/.test(value))
  )
    return String(value);
  throw new PlatformAdapterError('invalid-response');
}

function requiredString(value: unknown, pattern: RegExp): string {
  if (typeof value !== 'string' || !pattern.test(value))
    throw new PlatformAdapterError('invalid-response');
  return value;
}

function optionalDate(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(
      value,
    ) ||
    !Number.isFinite(Date.parse(value))
  )
    throw new PlatformAdapterError('invalid-response');
  return value;
}

async function requestResponse(
  fetcher: typeof fetch,
  url: string,
  headers: HeadersInit,
  signal?: AbortSignal,
  allowNotFound = false,
): Promise<Response> {
  if (signal?.aborted) throw new PlatformAdapterError('cancelled');
  let response: Response;
  try {
    response = await fetcher(url, {
      method: 'GET',
      headers,
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal,
    });
  } catch (error) {
    if (signal?.aborted) throw new PlatformAdapterError('cancelled');
    if (error instanceof PlatformAdapterError) throw error;
    throw new PlatformAdapterError('network');
  }
  if (signal?.aborted) throw new PlatformAdapterError('cancelled');
  if (response.redirected || (response.url && response.url !== url))
    throw new PlatformAdapterError('invalid-response');
  if (response.status === 401) throw new PlatformAdapterError('unauthorized');
  if (
    response.status === 429 ||
    (!response.ok &&
      (response.headers.get('Retry-After') !== null ||
        response.headers.get('X-RateLimit-Remaining') === '0'))
  )
    throw new PlatformAdapterError('rate-limited');
  if (response.status === 403) {
    const body: unknown = await response.json().catch(() => null);
    if (signal?.aborted) throw new PlatformAdapterError('cancelled');
    const message =
      body !== null && typeof body === 'object' && 'message' in body
        ? body.message
        : null;
    throw new PlatformAdapterError(
      typeof message === 'string' && /secondary rate limit/i.test(message)
        ? 'rate-limited'
        : 'permission',
    );
  }
  if (allowNotFound && response.status === 404) return response;
  if (!response.ok)
    throw new PlatformAdapterError(
      response.status >= 500 ? 'network' : 'invalid-response',
    );
  return response;
}

async function requestJson(
  fetcher: typeof fetch,
  url: string,
  headers: HeadersInit,
  signal?: AbortSignal,
  repositorySearch = false,
): Promise<{ response: Response; body: unknown }> {
  const response = await requestResponse(
    fetcher,
    url,
    headers,
    signal,
    repositorySearch,
  );
  if (repositorySearch && response.status === 404)
    throw new PlatformAdapterError('unsupported');
  try {
    const body: unknown = await response.json();
    if (signal?.aborted) throw new PlatformAdapterError('cancelled');
    return { response, body };
  } catch (error) {
    if (signal?.aborted) throw new PlatformAdapterError('cancelled');
    throw new PlatformAdapterError(
      error instanceof SyntaxError ? 'invalid-response' : 'network',
    );
  }
}

function githubIdentity(value: unknown): PlatformIdentity {
  const user = object(value);
  return {
    platformUserId: identifier(user.id),
    login: requiredString(user.login, /^[a-z\d][a-z\d-]{0,38}$/i),
  };
}

function giteeIdentity(value: unknown): PlatformIdentity {
  const user = object(value);
  return {
    platformUserId: identifier(user.id),
    login: requiredString(user.login, /^[a-z\d][a-z\d_.-]{0,99}$/i),
  };
}

function githubRepository(value: unknown): PlatformRepository {
  const starred = object(value);
  const repository = object(starred.repo);
  const owner = requiredString(
    object(repository.owner).login,
    /^[a-z\d][a-z\d-]{0,38}$/i,
  );
  const name = requiredString(
    repository.name,
    /^(?!\.{1,2}$)[a-z\d_.-]{1,100}$/i,
  );
  const description = repository.description;
  if (description !== null && typeof description !== 'string')
    throw new PlatformAdapterError('invalid-response');
  const topics = repository.topics;
  if (
    topics !== undefined &&
    topics !== null &&
    (!Array.isArray(topics) ||
      topics.some((topic) => typeof topic !== 'string'))
  )
    throw new PlatformAdapterError('invalid-response');
  return {
    url: `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`,
    owner,
    name,
    stableId: identifier(repository.id),
    platformDescription: description,
    topics: topics === undefined || topics === null ? null : topics,
    updatedAt: optionalDate(repository.updated_at),
    starredAt: optionalDate(starred.starred_at),
  };
}

function optionalText(value: unknown, max: number): string | null {
  return typeof value === 'string' && value.trim() ? value.slice(0, max) : null;
}

function searchMetadata(
  description: unknown,
  stars: unknown,
  language: unknown,
  license: unknown,
) {
  return {
    platformDescription: optionalText(description, 4000),
    stars:
      typeof stars === 'number' && Number.isSafeInteger(stars) && stars >= 0
        ? stars
        : null,
    language: optionalText(language, 100),
    license: optionalText(license, 100),
  };
}

function searchRows(
  rows: unknown,
  incomplete: boolean,
  repository: (row: Record<string, unknown>) => PlatformSearchRepository,
): PlatformSearchResult {
  if (!Array.isArray(rows) || rows.length > maxDiscoveryResults)
    throw new PlatformAdapterError('invalid-response');
  const repositories = rows.flatMap((row) => {
    try {
      return [repository(object(row))];
    } catch (error) {
      if (!(error instanceof PlatformAdapterError)) throw error;
      return [];
    }
  });
  if (rows.length && !repositories.length)
    throw new PlatformAdapterError('invalid-response');
  return {
    repositories,
    incomplete: incomplete || rows.length !== repositories.length,
  };
}

function githubSearchRepository(
  row: Record<string, unknown>,
): PlatformSearchRepository {
  if (
    row.private !== false ||
    (row.visibility !== undefined && row.visibility !== 'public')
  )
    throw new PlatformAdapterError('invalid-response');
  const license =
    row.license && typeof row.license === 'object' && 'spdx_id' in row.license
      ? row.license.spdx_id
      : null;
  return {
    stableId: identifier(row.id),
    url: requiredString(row.html_url, /^https:\/\//),
    owner: requiredString(object(row.owner).login, /^[a-z\d][a-z\d-]{0,38}$/i),
    name: requiredString(row.name, /^(?!\.{1,2}$)[a-z\d_.-]{1,100}$/i),
    displayName: optionalText(row.name, 100),
    topics: Array.isArray(row.topics)
      ? row.topics.filter((topic): topic is string => typeof topic === 'string')
      : null,
    updatedAt: optionalDate(row.updated_at),
    ...searchMetadata(
      row.description,
      row.stargazers_count,
      row.language,
      license === 'NOASSERTION' ? null : license,
    ),
  };
}

function giteeSearchRepository(
  row: Record<string, unknown>,
): PlatformSearchRepository {
  return {
    stableId: identifier(row.id),
    url: requiredString(row.url, /^https:\/\//),
    owner: requiredString(row.owner, /^[a-z\d][a-z\d_.-]{0,99}$/i),
    name: requiredString(row.path, /^(?!\.{1,2}$)[a-z\d_.-]{1,100}$/i),
    displayName: optionalText(row.name, 100),
    topics: null,
    updatedAt: null,
    ...searchMetadata(
      row.description,
      row.stars,
      Array.isArray(row.languages) ? row.languages[0] : null,
      row.license,
    ),
  };
}

function pageNumber(cursor: string): number {
  if (!/^[1-9]\d*$/.test(cursor) || !Number.isSafeInteger(Number(cursor)))
    throw new PlatformAdapterError('invalid-response');
  return Number(cursor);
}

function githubNextCursor(response: Response, cursor: string): string | null {
  const link = response.headers.get('Link');
  if (!link) return null;
  let nextCursor: string | null = null;
  for (const part of link.split(/,(?=\s*<)/)) {
    const match = /^\s*<([^<>]+)>\s*;\s*rel=(?:"([^"]+)"|([a-z]+))\s*$/.exec(
      part,
    );
    if (!match?.[1]) throw new PlatformAdapterError('invalid-response');
    if (!(match[2] ?? match[3] ?? '').split(/\s+/).includes('next')) continue;
    let url: URL;
    try {
      url = new URL(match[1]);
    } catch {
      throw new PlatformAdapterError('invalid-response');
    }
    const nextPage = url.searchParams.get('page');
    if (
      nextCursor !== null ||
      url.origin !== 'https://api.github.com' ||
      url.pathname !== '/user/starred' ||
      url.username ||
      url.password ||
      url.hash ||
      url.searchParams.size !== 2 ||
      url.searchParams.get('per_page') !== '100' ||
      nextPage === null ||
      pageNumber(nextPage) !== pageNumber(cursor) + 1
    )
      throw new PlatformAdapterError('invalid-response');
    nextCursor = nextPage;
  }
  return nextCursor;
}

function githubAdapter(fetcher: typeof fetch): PlatformAdapter {
  return {
    supportsStarredRepositories: true,
    async searchRepositories(query, signal) {
      const url = new URL('https://api.github.com/search/repositories');
      url.searchParams.set('q', `${query} is:public`);
      url.searchParams.set('per_page', String(maxDiscoveryResults));
      const { body } = await requestJson(
        fetcher,
        url.href,
        {
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2026-03-10',
        },
        signal,
        true,
      );
      const search = object(body);
      if (typeof search.incomplete_results !== 'boolean')
        throw new PlatformAdapterError('invalid-response');
      return searchRows(
        search.items,
        search.incomplete_results,
        githubSearchRepository,
      );
    },
    async authenticate(token, signal) {
      const { body } = await requestJson(
        fetcher,
        'https://api.github.com/user',
        {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${token}`,
          'X-GitHub-Api-Version': '2026-03-10',
        },
        signal,
      );
      return githubIdentity(body);
    },
    async starredPage(token, cursor, signal) {
      pageNumber(cursor);
      const url = new URL('https://api.github.com/user/starred');
      url.searchParams.set('per_page', '100');
      url.searchParams.set('page', cursor);
      const { response, body } = await requestJson(
        fetcher,
        url.href,
        {
          Accept: 'application/vnd.github.star+json',
          Authorization: `Bearer ${token}`,
          'X-GitHub-Api-Version': '2026-03-10',
        },
        signal,
      );
      if (!Array.isArray(body) || body.length > 100)
        throw new PlatformAdapterError('invalid-response');
      return {
        repositories: body.map(githubRepository),
        nextCursor: githubNextCursor(response, cursor),
      };
    },
    async checkRepository(token, repository, signal) {
      if (repository.platform !== 'github')
        throw new PlatformAdapterError('invalid-response');
      const stableId = identifier(repository.stableId);
      const headers = {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2026-03-10',
      };
      async function accessible(): Promise<PlatformRepository | null> {
        const response = await requestResponse(
          fetcher,
          `https://api.github.com/repositories/${stableId}`,
          headers,
          signal,
          true,
        );
        if (response.status === 404) return null;
        if (response.status !== 200)
          throw new PlatformAdapterError('invalid-response');
        let body: unknown;
        try {
          body = await response.json();
        } catch {
          throw new PlatformAdapterError('invalid-response');
        }
        if (signal.aborted) throw new PlatformAdapterError('cancelled');
        const remote = githubRepository({ repo: body, starred_at: null });
        if (
          repository.stableId === null ||
          remote.stableId !== repository.stableId
        )
          throw new PlatformAdapterError('invalid-response');
        return remote;
      }
      const remote = await accessible();
      if (!remote) return { status: 'inaccessible', repository: null };
      const path = `${encodeURIComponent(remote.owner)}/${encodeURIComponent(remote.name)}`;
      const response = await requestResponse(
        fetcher,
        `https://api.github.com/user/starred/${path}`,
        headers,
        signal,
        true,
      );
      if (response.status === 204)
        return { status: 'starred', repository: remote };
      if (response.status !== 404)
        throw new PlatformAdapterError('invalid-response');
      // A Star 404 is reliable only while the same repository remains accessible.
      const confirmed = await accessible();
      if (!confirmed) return { status: 'inaccessible', repository: null };
      if (confirmed.url !== remote.url)
        throw new PlatformAdapterError('invalid-response');
      return { status: 'not-starred', repository: confirmed };
    },
  };
}

function giteeAdapter(fetcher: typeof fetch): PlatformAdapter {
  return {
    // Gitee retired both repository Star-list endpoints on 2025-07-03.
    supportsStarredRepositories: false,
    async searchRepositories(query, signal) {
      const url = new URL('https://gitee.com/api/v5/search/repos');
      url.searchParams.set('q', query);
      url.searchParams.set('size', String(maxDiscoveryResults));
      const { body } = await requestJson(
        fetcher,
        url.href,
        { Accept: 'application/json' },
        signal,
        true,
      );
      const search = object(body);
      return searchRows(search.data, false, giteeSearchRepository);
    },
    async authenticate(token, signal) {
      const url = new URL('https://gitee.com/api/v5/user');
      url.searchParams.set('access_token', token);
      const { body } = await requestJson(
        fetcher,
        url.href,
        {
          Accept: 'application/json',
        },
        signal,
      );
      return giteeIdentity(body);
    },
    async starredPage() {
      throw new PlatformAdapterError('unsupported');
    },
  };
}

export function createPlatformAdapters(
  fetcher: typeof fetch = fetch,
): Record<Platform, PlatformAdapter> {
  return {
    github: githubAdapter(fetcher),
    gitee: giteeAdapter(fetcher),
  };
}
