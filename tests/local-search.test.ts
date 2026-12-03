/// <reference lib="es2024.promise" />
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { createApplication } from '../src/application/application';
import { PlatformAdapterError } from '../src/application/platform-sync';
import type {
  PlatformAdapter,
  PlatformRepository,
  RepositoryCheckResult,
} from '../src/application/platform-sync';
import type {
  LocalSearchField,
  LocalSearchQuery,
  StarManagementApplication,
} from '../src/application/types';

const opened: StarManagementApplication[] = [];
const NOW = '2026-12-02T00:00:00.000Z';
function repository(
  overrides: Partial<PlatformRepository> = {},
): PlatformRepository {
  return {
    url: 'https://github.com/unique-owner/unique-name',
    owner: 'unique-owner',
    name: 'unique-name',
    stableId: '101',
    platformDescription: 'Public database engine',
    topics: ['vectorless-topic'],
    updatedAt: '2026-11-20T00:00:00Z',
    starredAt: '2026-11-21T00:00:00Z',
    ...overrides,
  };
}
function application() {
  const credentials = new Map<string, string>();
  const rows = new Map<string, PlatformRepository[]>();
  let instant = NOW;
  let fail = false;
  let check: RepositoryCheckResult = {
    status: 'inaccessible',
    repository: null,
  };
  const adapter: PlatformAdapter = {
    supportsStarredRepositories: true,
    authenticate: async (token) => ({
      platformUserId: token,
      login: `account-${token}`,
    }),
    starredPage: async (token) => {
      if (fail) throw new PlatformAdapterError('network');
      return { repositories: rows.get(token) ?? [], nextCursor: null };
    },
    checkRepository: async () => check,
  };
  const app = createApplication(crypto.randomUUID(), {
    adapters: {
      github: adapter,
      gitee: { ...adapter, supportsStarredRepositories: false },
    },
    credentials: {
      async get(id) {
        return credentials.get(id) ?? null;
      },
      async set(id, token) {
        credentials.set(id, token);
      },
      async remove(id) {
        credentials.delete(id);
      },
    },
    clock: { now: () => new Date(instant) },
  });
  opened.push(app);
  return {
    app,
    rows,
    setTime(value: string) {
      instant = value;
    },
    setFailure(value: boolean) {
      fail = value;
    },
    setCheck(value: RepositoryCheckResult) {
      check = value;
    },
  };
}
afterEach(async () => {
  await Promise.all(opened.splice(0).map((app) => app.close()));
});

async function savedFixture() {
  const fixture = application();
  fixture.rows.set('1', [repository()]);
  const account = await fixture.app.connectAccount('github', '1');
  const project = (await fixture.app.snapshot()).projects[0];
  if (!project) throw new Error('Expected synced Star project');
  await fixture.app.saveRecord(
    project.id,
    {
      note: 'Review for offline migration',
      explanation: 'Personal planning handbook',
      tags: [' Exact-Tag ', 'JS', 'javascript'],
    },
    0,
  );
  return { ...fixture, account, project };
}

describe('Star Management Application local exact search', () => {
  it.each<[LocalSearchField, string]>([
    ['name', 'UNIQUE-NAME'],
    ['owner', 'unique-owner'],
    ['path', 'unique-owner/unique-name'],
    ['platformDescription', 'database engine'],
    ['topics', 'vectorless-topic'],
    ['note', 'offline migration'],
    ['explanation', 'planning handbook'],
    ['tags', 'exact-tag'],
  ])('searches %s without substituting another field', async (field, text) => {
    const { app, project } = await savedFixture();
    const result = await app.search({ text: `  ${text}  `, fields: [field] });
    expect(result.projectIds).toEqual([project.id]);
    expect(result.total).toBe(1);
    expect(result.query.text).toBe(text);
    expect(result.coverage).toEqual([
      'name',
      'owner',
      'path',
      'platformDescription',
      'topics',
      'note',
      'explanation',
      'tags',
    ]);
    expect(
      (await app.search({ text: 'never-in-any-field', fields: [field] })).total,
    ).toBe(0);
  });

  it('combines terms across selected fields, filters tags exactly, and keeps same-repository accounts isolated', async () => {
    const { app, rows, account, project } = await savedFixture();
    rows.set('2', [repository()]);
    const other = await app.connectAccount('github', '2');
    const result = await app.search({
      text: 'DATABASE offline',
      fields: ['platformDescription', 'note'],
      platform: 'github',
      accountId: account.id,
      tags: [' EXACT-TAG ', 'js', 'js', ''],
      hasNote: true,
      hasExplanation: true,
      availability: 'available',
    });
    expect(result.projectIds).toEqual([project.id]);
    expect(result.query.tags).toEqual(['exact-tag', 'js']);
    expect(result.completeness).toEqual({
      incomplete: false,
      sources: [
        {
          platform: 'github',
          scope: {
            kind: 'platform-account',
            accountId: account.id,
            login: 'account-1',
          },
          status: 'complete',
          lastSuccessfulAt: NOW,
          incomplete: false,
        },
      ],
    });
    expect(
      (await app.search({ accountId: other.id, text: 'offline' })).projectIds,
    ).toEqual([]);
    expect(
      (
        await app.search({
          accountId: other.id,
          hasNote: false,
          hasExplanation: false,
        })
      ).total,
    ).toBe(1);
    expect((await app.search({ tags: ['java'] })).total).toBe(0);
    expect((await app.search({ tags: ['js', 'missing'] })).total).toBe(0);
    expect(
      (await app.search({ text: 'offline', fields: ['platformDescription'] }))
        .total,
    ).toBe(0);
    expect(
      (await app.search({ text: 'database', fields: ['note'] })).total,
    ).toBe(0);
    expect((await app.search({ text: 'offline absent-term' })).total).toBe(0);
  });

  it('separates active, cancelled and unconfirmed Stars without claiming page accounts are synced', async () => {
    const { app } = application();
    const observation = {
      url: 'https://github.com/page/active',
      stableId: null,
      platformDescription: null,
      viewerLogin: 'page-user',
      starred: true,
    };
    const active = await app.observe(observation, 'a');
    const cancelled = await app.observe(
      { ...observation, url: 'https://github.com/page/cancelled' },
      'a',
    );
    await app.observe(
      {
        ...observation,
        url: 'https://github.com/page/cancelled',
        starred: false,
      },
      'a',
    );
    const manual = await app.addProject('https://gitee.com/local/manual');
    expect((await app.search({})).projectIds).toEqual([active?.id]);
    expect((await app.search({ starState: 'cancelled' })).projectIds).toEqual([
      cancelled?.id,
    ]);
    expect((await app.search({ starState: 'unconfirmed' })).projectIds).toEqual(
      [manual.id],
    );
    expect((await app.search({ starState: 'all' })).total).toBe(3);
    const result = await app.search({
      platform: 'gitee',
      starState: 'unconfirmed',
    });
    expect(result.projectIds).toEqual([manual.id]);
    expect(result.projects[0]?.repository).toMatchObject({
      topics: null,
      updatedAt: null,
    });
    expect(result.completeness).toMatchObject({
      incomplete: true,
      sources: [
        { platform: 'gitee', status: 'not-synced', lastSuccessfulAt: null },
      ],
    });
    expect((await app.search({ availability: 'unknown' })).projectIds).toEqual([
      active?.id,
    ]);
    expect((await app.search({ availability: 'inaccessible' })).total).toBe(0);
  });

  it('sorts by real Star, personal modification, repository update or name, with missing times last and stable ties', async () => {
    const { app, rows, setTime } = application();
    rows.set('1', [
      repository({
        url: 'https://github.com/owner/zeta',
        owner: 'owner',
        name: 'zeta',
        stableId: '1',
        starredAt: null,
        updatedAt: '2026-11-29T00:00:00Z',
      }),
      repository({
        url: 'https://github.com/owner/alpha',
        owner: 'owner',
        name: 'alpha',
        stableId: '2',
        starredAt: '2026-11-30T00:00:00Z',
        updatedAt: null,
      }),
      repository({
        url: 'https://github.com/owner/beta',
        owner: 'owner',
        name: 'beta',
        stableId: '3',
        starredAt: '2026-11-28T00:00:00Z',
        updatedAt: '2026-11-27T00:00:00Z',
      }),
    ]);
    await app.connectAccount('github', '1');
    const projects = (await app.snapshot()).projects;
    const alpha = projects.find((p) => p.repository.name === 'alpha');
    const beta = projects.find((p) => p.repository.name === 'beta');
    if (!alpha || !beta) throw new Error('Missing fixtures');
    await app.saveRecord(
      beta.id,
      { note: 'older edit', explanation: '', tags: [] },
      0,
    );
    setTime('2026-12-02T01:00:00.000Z');
    await app.saveRecord(
      alpha.id,
      { note: 'newer edit', explanation: '', tags: [] },
      0,
    );
    const names = async (sort: LocalSearchQuery['sort']) =>
      (await app.search({ sort })).projects.map((p) => p.repository.name);
    expect(await names('starred-desc')).toEqual(['alpha', 'beta', 'zeta']);
    expect(await names('modified-desc')).toEqual(['alpha', 'beta', 'zeta']);
    expect(await names('updated-desc')).toEqual(['zeta', 'beta', 'alpha']);
    expect(await names('name-asc')).toEqual(['alpha', 'beta', 'zeta']);
    const tied = await app.search({ sort: 'starred-desc' });
    expect((await app.search({ sort: 'starred-desc' })).projectIds).toEqual(
      tied.projectIds,
    );
    const zeta = tied.projects.find((p) => p.repository.name === 'zeta');
    expect(zeta?.starredAt).toBeNull();
  });

  it('keeps completeness scoped to selected sources, even for zero hits, unsynced platforms and a failed refresh', async () => {
    const { app, rows, account, setFailure } = await savedFixture();
    rows.set('2', []);
    const second = await app.connectAccount('github', '2');
    await app.disconnectAccount(second.id);
    const gitee = await app.connectAccount('gitee', '3');
    expect((await app.search({})).completeness.incomplete).toBe(true);
    expect(
      (await app.search({ accountId: account.id, text: 'no matches' }))
        .completeness.incomplete,
    ).toBe(false);
    expect(
      (await app.search({ platform: 'gitee' })).completeness,
    ).toMatchObject({
      incomplete: true,
      sources: [
        {
          scope: { accountId: gitee.id },
          status: 'unsupported',
          lastSuccessfulAt: null,
        },
      ],
    });
    expect(
      (await app.search({ accountId: second.id })).completeness,
    ).toMatchObject({
      incomplete: true,
      sources: [{ status: 'disconnected', lastSuccessfulAt: NOW }],
    });
    setFailure(true);
    await app.syncAccount(account.id);
    const failed = await app.search({
      accountId: account.id,
      text: 'database',
    });
    expect(failed.total).toBe(1);
    expect(failed.completeness).toMatchObject({
      incomplete: true,
      sources: [{ status: 'error', lastSuccessfulAt: NOW }],
    });
    expect((await application().app.search({})).completeness).toEqual({
      incomplete: true,
      sources: [],
    });
  });

  it('returns searchable committed edits, clears and later sync changes without a stale side index', async () => {
    const { app, account, project, rows } = await savedFixture();
    const before = await app.search({ text: 'offline' });
    await app.saveRecord(
      project.id,
      { note: 'replacement marker', explanation: '', tags: ['replacement'] },
      1,
    );
    expect((await app.search({ text: 'offline' })).total).toBe(0);
    const after = await app.search({
      text: 'replacement',
      tags: ['replacement'],
    });
    expect(after.projects[0]?.record).toMatchObject({
      note: 'replacement marker',
      revision: 2,
    });
    expect(before.projects[0]?.record.note).toBe(
      'Review for offline migration',
    );
    await app.clearRecord(project.id, 2);
    expect(
      (await app.search({ hasNote: false, hasExplanation: false })).projectIds,
    ).toEqual([project.id]);
    expect((await app.search({ text: 'replacement' })).total).toBe(0);
    rows.set('1', [
      repository({ topics: ['new-topic'], platformDescription: null }),
    ]);
    await app.syncAccount(account.id);
    expect(
      (await app.search({ text: 'new-topic', fields: ['topics'] })).projectIds,
    ).toEqual([project.id]);
    expect((await app.search({ text: 'database' })).total).toBe(0);
  });

  it('filters inaccessible or explicitly cancelled repositories without discarding personal records', async () => {
    const { app, rows, account, project, setCheck } = await savedFixture();
    rows.set('1', []);
    await app.syncAccount(account.id);
    expect(
      (await app.search({ availability: 'inaccessible' })).projectIds,
    ).toEqual([project.id]);
    setCheck({ status: 'not-starred', repository: repository() });
    await app.syncAccount(account.id);
    expect((await app.search({})).total).toBe(0);
    const cancelled = await app.search({
      starState: 'cancelled',
      hasNote: true,
    });
    expect(cancelled.projectIds).toEqual([project.id]);
    expect(cancelled.projects[0]?.record.note).toBe(
      'Review for offline migration',
    );
  });

  it('orders equal or absent timestamps deterministically without using observation time as Star time', async () => {
    const { app, setTime } = application();
    const input = {
      stableId: null,
      platformDescription: null,
      viewerLogin: 'alice',
      starred: true,
    };
    const zeta = await app.observe(
      { ...input, url: 'https://github.com/owner/zeta' },
      'a',
    );
    setTime('2026-12-02T01:00:00.000Z');
    const alpha = await app.observe(
      { ...input, url: 'https://github.com/owner/alpha' },
      'a',
    );
    for (const sort of [
      'starred-desc',
      'updated-desc',
      'modified-desc',
    ] as const) {
      const result = await app.search({ sort });
      expect(result.projectIds).toEqual([alpha?.id, zeta?.id]);
      expect(result.projects.map((project) => project.starredAt)).toEqual([
        null,
        null,
      ]);
    }
  });

  it('searches committed partial pages and edits while sync is blocked, without waiting for the network', async () => {
    const secondPageEntered = Promise.withResolvers<void>();
    const secondPageReleased = Promise.withResolvers<void>();
    const tokens = new Map<string, string>();
    const adapter: PlatformAdapter = {
      supportsStarredRepositories: true,
      authenticate: async () => ({
        platformUserId: '1',
        login: 'partial-account',
      }),
      async starredPage(_token, cursor) {
        if (cursor === '1')
          return { repositories: [repository()], nextCursor: '2' };
        secondPageEntered.resolve();
        await secondPageReleased.promise;
        return { repositories: [], nextCursor: null };
      },
    };
    const app = createApplication(crypto.randomUUID(), {
      adapters: { github: adapter, gitee: adapter },
      credentials: {
        async get(id) {
          return tokens.get(id) ?? null;
        },
        async set(id, token) {
          tokens.set(id, token);
        },
        async remove(id) {
          tokens.delete(id);
        },
      },
      clock: { now: () => new Date(NOW) },
    });
    opened.push(app);
    const connecting = app.connectAccount('github', 'fixture');
    await secondPageEntered.promise;
    try {
      const partial = await app.search({ text: 'database' });
      expect(partial.total).toBe(1);
      expect(partial.completeness).toMatchObject({
        incomplete: true,
        sources: [{ status: 'syncing', lastSuccessfulAt: null }],
      });
      const project = partial.projects[0];
      if (!project) throw new Error('Missing committed first page');
      await app.saveRecord(
        project.id,
        { note: 'edited during sync', explanation: '', tags: ['during-sync'] },
        0,
      );
      const edited = await app.search({
        text: 'edited',
        tags: ['during-sync'],
      });
      expect(edited.projectIds).toEqual([project.id]);
      expect(edited.projects[0]?.record.revision).toBe(1);
    } finally {
      secondPageReleased.resolve();
      await connecting;
    }
    expect((await app.search({ text: 'edited' })).completeness.incomplete).toBe(
      false,
    );
  });

  it('rejects unknown or contradictory structured conditions rather than broadening the search', async () => {
    const { app, account } = await savedFixture();
    const invalid: unknown[] = [
      null,
      [],
      { fields: [] },
      { fields: ['readme'] },
      { fields: ['code'] },
      { text: 1 },
      { text: 'x'.repeat(2001) },
      { platform: 'gitlab' },
      { starState: 'whatever' },
      { sort: 'relevance' },
      { semantic: true },
      { hasNote: 'true' },
      { availability: 'deleted' },
      { tags: 'js' },
      { accountId: 'missing-account' },
      { accountId: crypto.randomUUID() },
      { accountId: account.id, platform: 'gitee' },
      { accountIds: [account.id], platform: 'gitee' },
    ];
    for (const query of invalid)
      await expect(app.search(query as LocalSearchQuery)).rejects.toMatchObject(
        { code: 'invalid' },
      );
  });
});
