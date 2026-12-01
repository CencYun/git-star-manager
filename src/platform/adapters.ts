import type { Platform } from '../application/types';
import type {
  PlatformAdapter,
  PlatformIdentity,
  PlatformRepository,
} from '../application/platform-sync';
import { PlatformAdapterError } from '../application/platform-sync';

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

async function requestJson(
  fetcher: typeof fetch,
  url: string,
  headers: HeadersInit,
  signal?: AbortSignal,
): Promise<{ response: Response; body: unknown }> {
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
  } catch {
    if (signal?.aborted) throw new PlatformAdapterError('cancelled');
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
  if (!response.ok)
    throw new PlatformAdapterError(
      response.status >= 500 ? 'network' : 'invalid-response',
    );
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
    async authenticate(token) {
      const { body } = await requestJson(
        fetcher,
        'https://api.github.com/user',
        {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${token}`,
          'X-GitHub-Api-Version': '2026-03-10',
        },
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
  };
}

function giteeAdapter(fetcher: typeof fetch): PlatformAdapter {
  return {
    // Gitee retired both repository Star-list endpoints on 2025-07-03.
    supportsStarredRepositories: false,
    async authenticate(token) {
      const url = new URL('https://gitee.com/api/v5/user');
      url.searchParams.set('access_token', token);
      const { body } = await requestJson(fetcher, url.href, {
        Accept: 'application/json',
      });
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
