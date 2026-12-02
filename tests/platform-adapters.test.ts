import { describe, expect, it, vi } from 'vitest';
import { createPlatformAdapters } from '../src/platform/adapters';

function response(body: unknown, headers?: HeadersInit, status = 200) {
  return new Response(JSON.stringify(body), { status, headers });
}

function githubStar(
  repository: Record<string, unknown> = {},
  starred: Record<string, unknown> = {},
) {
  return {
    starred_at: '2026-11-01T00:00:00Z',
    repo: {
      id: 123,
      name: 'widgets',
      full_name: 'octo/widgets',
      owner: { id: 17, login: 'octo' },
      html_url: 'https://github.com/octo/widgets',
      description: 'Repository description',
      topics: ['tools', 'typescript'],
      updated_at: '2026-11-02T00:00:00Z',
      ...repository,
    },
    ...starred,
  };
}

describe('official GitHub Star adapter', () => {
  it('maps stable identity and timestamped repository metadata', async () => {
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      if (String(input).endsWith('/user'))
        return response({ id: 17, login: 'octocat' });
      return response([githubStar()], {
        Link: '<https://api.github.com/user/starred?per_page=100&page=2>; rel="next", <https://api.github.com/user/starred?per_page=100&page=4>; rel="last"',
      });
    });
    const github = createPlatformAdapters(fetcher).github;

    await expect(github.authenticate('fixture-token')).resolves.toEqual({
      platformUserId: '17',
      login: 'octocat',
    });
    await expect(
      github.starredPage('fixture-token', '1', new AbortController().signal),
    ).resolves.toEqual({
      repositories: [
        {
          url: 'https://github.com/octo/widgets',
          owner: 'octo',
          name: 'widgets',
          stableId: '123',
          platformDescription: 'Repository description',
          topics: ['tools', 'typescript'],
          updatedAt: '2026-11-02T00:00:00Z',
          starredAt: '2026-11-01T00:00:00Z',
        },
      ],
      nextCursor: '2',
    });
    expect(fetcher.mock.calls[0]?.[1]?.headers).toMatchObject({
      Authorization: 'Bearer fixture-token',
      Accept: 'application/vnd.github+json',
    });
    expect(fetcher.mock.calls[1]?.[1]).toMatchObject({
      headers: {
        Authorization: 'Bearer fixture-token',
        Accept: 'application/vnd.github.star+json',
        'X-GitHub-Api-Version': '2026-03-10',
      },
      method: 'GET',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    });
    expect(String(fetcher.mock.calls[1]?.[0])).toBe(
      'https://api.github.com/user/starred?per_page=100&page=1',
    );
  });

  it('reads successive pages and stops when there is no next relation', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        response([githubStar()], {
          Link: '<https://api.github.com/user/starred?page=2&per_page=100>; rel=next',
        }),
      )
      .mockResolvedValueOnce(
        response([githubStar({ id: 456, name: 'second' })], {
          Link: '<https://api.github.com/user/starred?per_page=100&page=1>; rel="prev"',
        }),
      );
    const github = createPlatformAdapters(fetcher).github;
    const signal = new AbortController().signal;
    const first = await github.starredPage('fixture-token', '1', signal);
    expect(first.nextCursor).toBe('2');
    const second = await github.starredPage('fixture-token', '2', signal);
    expect(second.nextCursor).toBeNull();
    expect(second.repositories[0]?.stableId).toBe('456');
    expect(String(fetcher.mock.calls[1]?.[0])).toBe(
      'https://api.github.com/user/starred?per_page=100&page=2',
    );
  });

  it('accepts an empty final page even when the successful request exhausts the rate limit', async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      response([], {
        'X-RateLimit-Remaining': '0',
      }),
    );
    await expect(
      createPlatformAdapters(fetcher).github.starredPage(
        'fixture-token',
        '1',
        new AbortController().signal,
      ),
    ).resolves.toEqual({ repositories: [], nextCursor: null });
  });

  it('preserves unknown fields as null and builds URLs only from validated owner and name', async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      response([
        githubStar(
          {
            id: '9007199254740993',
            html_url: 'https://untrusted.example/ignore-this',
            description: null,
            topics: undefined,
            updated_at: null,
          },
          { starred_at: undefined },
        ),
      ]),
    );
    const page = await createPlatformAdapters(fetcher).github.starredPage(
      'fixture-token',
      '1',
      new AbortController().signal,
    );
    expect(page.repositories[0]).toMatchObject({
      url: 'https://github.com/octo/widgets',
      stableId: '9007199254740993',
      platformDescription: null,
      topics: null,
      updatedAt: null,
      starredAt: null,
    });
  });

  it.each(
    [
      null,
      { message: 'not an array' },
      [null],
      [{}],
      [githubStar({}, { repo: null })],
      [githubStar({ id: 0 })],
      [githubStar({ id: 9007199254740992 })],
      [githubStar(), githubStar({ id: 0 })],
      [githubStar({ owner: { login: '../outside' } })],
      [githubStar({ name: '..' })],
      [githubStar({ name: 'contains/slash' })],
      [githubStar({ description: 42 })],
      [githubStar({ description: undefined })],
      [githubStar({ topics: 'tools' })],
      [githubStar({ topics: [42] })],
      [githubStar({ updated_at: 'not-a-date' })],
      [githubStar({}, { starred_at: '1' })],
    ].map((body) => ({ body })),
  )(
    'rejects malformed repository response %# without returning partial results',
    async ({ body }) => {
      const fetcher = vi.fn<typeof fetch>(async () => response(body));
      await expect(
        createPlatformAdapters(fetcher).github.starredPage(
          'fixture-token',
          '1',
          new AbortController().signal,
        ),
      ).rejects.toMatchObject({ code: 'invalid-response' });
    },
  );

  it('rejects an oversized page rather than trusting a violated pagination contract', async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      response(
        Array.from({ length: 101 }, (_, index) =>
          githubStar({ id: index + 1 }),
        ),
      ),
    );
    await expect(
      createPlatformAdapters(fetcher).github.starredPage(
        'fixture-token',
        '1',
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: 'invalid-response' });
  });

  it.each([
    '',
    '0',
    '01',
    '-1',
    '1.5',
    '1e2',
    '9007199254740992',
    'https://evil.example',
  ])('rejects invalid cursor %s before making a request', async (cursor) => {
    const fetcher = vi.fn<typeof fetch>();
    await expect(
      createPlatformAdapters(fetcher).github.starredPage(
        'fixture-token',
        cursor,
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: 'invalid-response' });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([
    '<https://evil.example/user/starred?per_page=100&page=2>; rel="next"',
    '<http://api.github.com/user/starred?per_page=100&page=2>; rel="next"',
    '<https://api.github.com.evil.example/user/starred?per_page=100&page=2>; rel="next"',
    '<https://user@api.github.com/user/starred?per_page=100&page=2>; rel="next"',
    '<https://api.github.com/user/repos?per_page=100&page=2>; rel="next"',
    '<https://api.github.com/user/starred?per_page=100&page=2#fragment>; rel="next"',
    '<https://api.github.com/user/starred?per_page=100&page=1>; rel="next"',
    '<https://api.github.com/user/starred?per_page=100&page=3>; rel="next"',
    '<https://api.github.com/user/starred?per_page=100&page=02>; rel="next"',
    '<https://api.github.com/user/starred?per_page=100&page=9007199254740992>; rel="next"',
    '<https://api.github.com/user/starred?per_page=1&page=2>; rel="next"',
    '<https://api.github.com/user/starred?per_page=100&page=2&page=3>; rel="next"',
    '<https://api.github.com/user/starred?per_page=100&page=2&access_token=fixture-token>; rel="next"',
    'https://api.github.com/user/starred?per_page=100&page=2; rel="next"',
    '<https://api.github.com/user/starred?per_page=100&page=2>; rel="next", <https://api.github.com/user/starred?per_page=100&page=2>; rel="next"',
  ])(
    'rejects unsafe or incomplete continuation %# without following it',
    async (Link) => {
      const fetcher = vi.fn<typeof fetch>(async () =>
        response([githubStar()], { Link }),
      );
      await expect(
        createPlatformAdapters(fetcher).github.starredPage(
          'fixture-token',
          '1',
          new AbortController().signal,
        ),
      ).rejects.toMatchObject({ code: 'invalid-response' });
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(String(fetcher.mock.calls[0]?.[0])).toBe(
        'https://api.github.com/user/starred?per_page=100&page=1',
      );
    },
  );

  it('does not request an already cancelled page', async () => {
    const fetcher = vi.fn<typeof fetch>();
    const controller = new AbortController();
    controller.abort();
    await expect(
      createPlatformAdapters(fetcher).github.starredPage(
        'fixture-token',
        '1',
        controller.signal,
      ),
    ).rejects.toMatchObject({ code: 'cancelled' });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('maps an interrupted request to cancellation without exposing fetch errors', async () => {
    const controller = new AbortController();
    const fetcher = vi.fn<typeof fetch>(async () => {
      controller.abort();
      throw new Error('request failed with fixture-token');
    });
    await expect(
      createPlatformAdapters(fetcher).github.starredPage(
        'fixture-token',
        '1',
        controller.signal,
      ),
    ).rejects.toMatchObject({ code: 'cancelled', message: 'cancelled' });
  });
  it.each([
    { status: 204, expected: 'starred' },
    { status: 404, expected: 'not-starred' },
  ])(
    'checks explicit Star status $status only for the same accessible repository',
    async ({ status, expected }) => {
      const fetcher = vi.fn<typeof fetch>(async (input) =>
        String(input).includes('/user/starred/')
          ? new Response(null, { status })
          : response(githubStar().repo),
      );
      const check = createPlatformAdapters(fetcher).github.checkRepository;
      if (!check) throw new Error('Missing repository state check');
      await expect(
        check(
          'fixture-token',
          {
            platform: 'github',
            url: 'https://github.com/octo/widgets',
            owner: 'octo',
            name: 'widgets',
            stableId: '123',
            platformDescription: null,
            topics: null,
            updatedAt: null,
          },
          new AbortController().signal,
        ),
      ).resolves.toMatchObject({
        status: expected,
        repository: { stableId: '123', url: 'https://github.com/octo/widgets' },
      });
    },
  );

  it('does not interpret a repository 404 as cancellation or invent a deletion reason', async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      response({ message: 'Not Found' }, undefined, 404),
    );
    const check = createPlatformAdapters(fetcher).github.checkRepository;
    if (!check) throw new Error('Missing repository state check');
    await expect(
      check(
        'fixture-token',
        {
          platform: 'github',
          url: 'https://github.com/octo/widgets',
          owner: 'octo',
          name: 'widgets',
          stableId: '123',
          platformDescription: null,
          topics: null,
          updatedAt: null,
        },
        new AbortController().signal,
      ),
    ).resolves.toEqual({ status: 'inaccessible', repository: null });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('retains uncertainty if repository access disappears during a negative Star check', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(response(githubStar().repo))
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { status: 404 }));
    const check = createPlatformAdapters(fetcher).github.checkRepository;
    if (!check) throw new Error('Missing repository state check');
    await expect(
      check(
        'fixture-token',
        {
          platform: 'github',
          url: 'https://github.com/octo/widgets',
          owner: 'octo',
          name: 'widgets',
          stableId: '123',
          platformDescription: null,
          topics: null,
          updatedAt: null,
        },
        new AbortController().signal,
      ),
    ).resolves.toEqual({ status: 'inaccessible', repository: null });
  });

  it.each([
    { status: 401, code: 'unauthorized' },
    { status: 403, code: 'permission' },
    { status: 429, code: 'rate-limited' },
    { status: 500, code: 'network' },
    { status: 200, code: 'invalid-response' },
  ])(
    'does not convert a failed or malformed Star check ($status) into cancellation',
    async ({ status, code }) => {
      const fetcher = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(response(githubStar().repo))
        .mockResolvedValueOnce(response({}, undefined, status));
      const check = createPlatformAdapters(fetcher).github.checkRepository;
      if (!check) throw new Error('Missing repository state check');
      await expect(
        check(
          'fixture-token',
          {
            platform: 'github',
            url: 'https://github.com/octo/widgets',
            owner: 'octo',
            name: 'widgets',
            stableId: '123',
            platformDescription: null,
            topics: null,
            updatedAt: null,
          },
          new AbortController().signal,
        ),
      ).rejects.toMatchObject({ code });
    },
  );

  it('rejects a reused URL whose repository ID differs before checking its Star state', async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      response(githubStar({ id: 456 }).repo),
    );
    const check = createPlatformAdapters(fetcher).github.checkRepository;
    if (!check) throw new Error('Missing repository state check');
    await expect(
      check(
        'fixture-token',
        {
          platform: 'github',
          url: 'https://github.com/octo/widgets',
          owner: 'octo',
          name: 'widgets',
          stableId: '123',
          platformDescription: null,
          topics: null,
          updatedAt: null,
        },
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: 'invalid-response' });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('resolves a renamed historical repository by stable ID and checks its canonical address', async () => {
    const urls: string[] = [];
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      urls.push(url);
      return url.includes('/user/starred/')
        ? new Response(null, { status: 404 })
        : response(
            githubStar({ owner: { login: 'transferred' }, name: 'renamed' })
              .repo,
          );
    });
    const check = createPlatformAdapters(fetcher).github.checkRepository;
    if (!check) throw new Error('Missing repository state check');
    await expect(
      check(
        'fixture-token',
        {
          platform: 'github',
          stableId: '123',
          url: 'https://github.com/octo/widgets',
          owner: 'octo',
          name: 'widgets',
          platformDescription: null,
          topics: null,
          updatedAt: null,
        },
        new AbortController().signal,
      ),
    ).resolves.toMatchObject({
      status: 'not-starred',
      repository: {
        stableId: '123',
        owner: 'transferred',
        name: 'renamed',
        url: 'https://github.com/transferred/renamed',
      },
    });
    expect(urls).toEqual([
      'https://api.github.com/repositories/123',
      'https://api.github.com/user/starred/transferred/renamed',
      'https://api.github.com/repositories/123',
    ]);
    for (const [, options] of fetcher.mock.calls)
      expect(options?.redirect).toBe('error');
  });

  it('does not infer cancellation if the canonical address changes during a negative Star check', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(response(githubStar().repo))
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(
        response(githubStar({ owner: { login: 'transferred' } }).repo),
      );
    const check = createPlatformAdapters(fetcher).github.checkRepository;
    if (!check) throw new Error('Missing repository state check');
    await expect(
      check(
        'fixture-token',
        {
          platform: 'github',
          stableId: '123',
          url: 'https://github.com/octo/widgets',
          owner: 'octo',
          name: 'widgets',
          platformDescription: null,
          topics: null,
          updatedAt: null,
        },
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: 'invalid-response' });
  });

  it('rejects external redirects and malformed stable IDs without forwarding the token', async () => {
    const fetcher = vi.fn<typeof fetch>(
      async () =>
        new Response(null, {
          status: 302,
          headers: { Location: 'https://untrusted.invalid/repository' },
        }),
    );
    const check = createPlatformAdapters(fetcher).github.checkRepository;
    if (!check) throw new Error('Missing repository state check');
    const repository = {
      platform: 'github' as const,
      stableId: '123',
      url: 'https://github.com/octo/widgets',
      owner: 'octo',
      name: 'widgets',
      platformDescription: null,
      topics: null,
      updatedAt: null,
    };
    await expect(
      check('fixture-token', repository, new AbortController().signal),
    ).rejects.toMatchObject({ code: 'invalid-response' });
    await expect(
      check(
        'fixture-token',
        { ...repository, stableId: '../untrusted' },
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: 'invalid-response' });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0]?.[0]).toBe(
      'https://api.github.com/repositories/123',
    );
    expect(fetcher.mock.calls[0]?.[1]?.redirect).toBe('error');
  });
});

describe('official Gitee identity adapter', () => {
  it('connects independently but does not replace retired repository Stars with watched repos or gists', async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      response({ id: 42, login: 'gitee-user' }),
    );
    const gitee = createPlatformAdapters(fetcher).gitee;

    await expect(gitee.authenticate('fixture-token+/&?')).resolves.toEqual({
      platformUserId: '42',
      login: 'gitee-user',
    });
    expect(gitee.supportsStarredRepositories).toBe(false);
    await expect(
      gitee.starredPage('fixture-token+/&?', '1', new AbortController().signal),
    ).rejects.toMatchObject({ code: 'unsupported' });
    expect(fetcher).toHaveBeenCalledTimes(1);
    const url = new URL(String(fetcher.mock.calls[0]?.[0]));
    expect(url.origin + url.pathname).toBe('https://gitee.com/api/v5/user');
    expect(url.searchParams.get('access_token')).toBe('fixture-token+/&?');
    expect(fetcher.mock.calls[0]?.[1]).toMatchObject({
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    });
  });
});

describe.each(['github', 'gitee'] as const)(
  '%s token and network boundary',
  (platform) => {
    it.each(
      [
        null,
        [],
        {},
        { id: 0, login: 'user' },
        { id: 9007199254740992, login: 'user' },
        { id: 'not-an-id', login: 'user' },
        { id: 17, login: '' },
        { id: 17, login: 'outside/path' },
      ].map((body) => ({ body })),
    )('rejects malformed identity response %#', async ({ body }) => {
      const fetcher = vi.fn<typeof fetch>(async () => response(body));
      await expect(
        createPlatformAdapters(fetcher)[platform].authenticate('fixture-token'),
      ).rejects.toMatchObject({ code: 'invalid-response' });
    });

    it.each<{ status: number; headers: HeadersInit; code: string }>([
      {
        status: 401,
        headers: { 'X-RateLimit-Remaining': '0' },
        code: 'unauthorized',
      },
      { status: 403, headers: {}, code: 'permission' },
      {
        status: 403,
        headers: { 'X-RateLimit-Remaining': '0' },
        code: 'rate-limited',
      },
      { status: 403, headers: { 'Retry-After': '60' }, code: 'rate-limited' },
      { status: 429, headers: {}, code: 'rate-limited' },
      { status: 500, headers: {}, code: 'network' },
      { status: 404, headers: {}, code: 'invalid-response' },
      {
        status: 302,
        headers: { Location: 'https://evil.example' },
        code: 'invalid-response',
      },
    ])(
      'maps HTTP $status safely to $code',
      async ({ status, headers, code }) => {
        const fetcher = vi.fn<typeof fetch>(async () =>
          response(
            { message: 'untrusted platform response with fixture-token' },
            headers,
            status,
          ),
        );
        await expect(
          createPlatformAdapters(fetcher)[platform].authenticate(
            'fixture-token',
          ),
        ).rejects.toMatchObject({ code, message: code });
        expect(fetcher.mock.calls[0]?.[1]?.redirect).toBe('error');
      },
    );

    it('recognizes a secondary rate-limit message even without rate-limit headers', async () => {
      const fetcher = vi.fn<typeof fetch>(async () =>
        response(
          {
            message:
              'You have exceeded a secondary rate limit. Please wait a few minutes before you try again.',
          },
          undefined,
          403,
        ),
      );
      await expect(
        createPlatformAdapters(fetcher)[platform].authenticate('fixture-token'),
      ).rejects.toMatchObject({
        code: 'rate-limited',
        message: 'rate-limited',
      });
    });

    it('maps fetch failures to a generic network error', async () => {
      const fetcher = vi.fn<typeof fetch>(async () => {
        throw new Error('network failure at a URL containing fixture-token');
      });
      await expect(
        createPlatformAdapters(fetcher)[platform].authenticate('fixture-token'),
      ).rejects.toMatchObject({ code: 'network', message: 'network' });
    });

    it('rejects invalid JSON rather than succeeding with an unknown identity', async () => {
      const fetcher = vi.fn<typeof fetch>(
        async () => new Response('{ invalid JSON'),
      );
      await expect(
        createPlatformAdapters(fetcher)[platform].authenticate('fixture-token'),
      ).rejects.toMatchObject({ code: 'invalid-response' });
    });

    it.each([
      { redirected: true, url: '' },
      { redirected: false, url: 'https://evil.example/user' },
    ])(
      'rejects an unexpected response destination %#',
      async ({ redirected, url }) => {
        const reply = response({ id: 17, login: 'user' });
        Object.defineProperties(reply, {
          redirected: { value: redirected },
          url: { value: url },
        });
        const fetcher = vi.fn<typeof fetch>(async () => reply);
        await expect(
          createPlatformAdapters(fetcher)[platform].authenticate(
            'fixture-token',
          ),
        ).rejects.toMatchObject({
          code: 'invalid-response',
          message: 'invalid-response',
        });
        expect(fetcher).toHaveBeenCalledTimes(1);
      },
    );
  },
);
