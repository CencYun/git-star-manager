import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createApplication,
  type ApplicationDependencies,
} from '../src/application/application';
import { PlatformAdapterError } from '../src/application/platform-sync';
import type {
  CredentialStore,
  PlatformAdapter,
  PlatformRepository,
  RepositoryCheckResult,
  StarredPage,
} from '../src/application/platform-sync';
import type {
  AppSnapshot,
  Platform,
  StarManagementApplication,
} from '../src/application/types';

const opened: StarManagementApplication[] = [];
const credentials = new Map<string, string>();
const credentialStore: CredentialStore = {
  async get(id) {
    return credentials.get(id) ?? null;
  },
  async set(id, token) {
    credentials.set(id, token);
  },
  async remove(id) {
    credentials.delete(id);
  },
};
function repo(
  platform: Platform,
  stableId: string,
  owner = 'owner',
  name = 'project',
): PlatformRepository {
  return {
    url: `https://${platform === 'github' ? 'github.com' : 'gitee.com'}/${owner}/${name}`,
    stableId,
    owner,
    name,
    platformDescription: `${platform} platform description`,
    topics: ['sync'],
    starredAt: '2026-11-01T00:00:00Z',
    updatedAt: '2026-11-02T00:00:00Z',
  };
}
function deferred<T>() {
  let resolve: (value: T) => void;
  let reject: (reason: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return {
    promise,
    resolve(value: T) {
      resolve(value);
    },
    reject(reason: unknown) {
      reject(reason);
    },
  };
}
function application(
  adapters: Record<Platform, PlatformAdapter>,
  name = crypto.randomUUID(),
  options: Omit<ApplicationDependencies, 'adapters'> = {},
) {
  const app = createApplication(name, {
    adapters,
    credentials: credentialStore,
    ...options,
  });
  opened.push(app);
  return app;
}
function adapter(
  _platform: Platform,
  identity: (token: string) => { platformUserId: string; login: string },
  pages: (
    token: string,
    cursor: string,
    signal: AbortSignal,
  ) => Promise<{
    repositories: PlatformRepository[];
    nextCursor: string | null;
  }>,
  supportsStarredRepositories = true,
): PlatformAdapter {
  return {
    supportsStarredRepositories,
    authenticate: async (token) => identity(token),
    starredPage: pages,
  };
}
function adapters(github: PlatformAdapter, gitee?: PlatformAdapter) {
  return {
    github,
    gitee:
      gitee ??
      adapter(
        'gitee',
        () => ({ platformUserId: '900', login: 'gitee' }),
        async () => ({ repositories: [], nextCursor: null }),
        false,
      ),
  };
}

afterEach(async () => {
  await Promise.all(opened.splice(0).map((app) => app.close()));
  credentials.clear();
});

describe('Star Management Application account sync', () => {
  it('isolates the same repository under separate accounts on the same platform', async () => {
    const shared = repo('github', '55');
    const github = adapter(
      'github',
      (token) => ({
        platformUserId: token === 'account-one-token' ? '1' : '2',
        login: 'same-login',
      }),
      async () => ({ repositories: [shared], nextCursor: null }),
    );
    const app = application(adapters(github));

    const first = await app.connectAccount('github', 'account-one-token');
    const second = await app.connectAccount('github', 'account-two-token');
    const firstProject = (await app.snapshot()).projects.find(
      (project) =>
        project.scope.kind === 'platform-account' &&
        project.scope.accountId === first.id,
    );
    const secondProject = (await app.snapshot()).projects.find(
      (project) =>
        project.scope.kind === 'platform-account' &&
        project.scope.accountId === second.id,
    );
    if (!firstProject || !secondProject)
      throw new Error('Expected both account memberships');

    await app.saveRecord(
      firstProject.id,
      { note: 'work account', explanation: '', tags: [] },
      0,
    );
    const snapshot = await app.snapshot();
    expect(snapshot.accounts).toHaveLength(2);
    expect(firstProject.id).not.toBe(secondProject.id);
    expect(
      snapshot.projects.find((project) => project.id === secondProject.id)
        ?.record.note,
    ).toBe('');
  });

  it('persists page progress and reports completion only after every page succeeds', async () => {
    const calls: string[] = [];
    const github = adapter(
      'github',
      () => ({ platformUserId: '10', login: 'alice' }),
      async (_token, cursor) => {
        calls.push(cursor);
        return cursor === '1'
          ? { repositories: [repo('github', '101')], nextCursor: '2' }
          : {
              repositories: [repo('github', '102', 'owner', 'second')],
              nextCursor: null,
            };
      },
    );
    const app = application(adapters(github));

    const account = await app.connectAccount('github', 'token');
    const snapshot = await app.snapshot();
    expect(calls).toEqual(['1', '2']);
    expect(snapshot.syncs[account.id]).toMatchObject({
      status: 'complete',
      readCount: 2,
      incomplete: false,
      error: null,
    });
    expect(snapshot.syncs[account.id]?.lastSuccessfulAt).toEqual(
      expect.any(String),
    );
    expect(
      snapshot.projects.map((project) => project.repository.topics),
    ).toEqual([['sync'], ['sync']]);
    expect(
      snapshot.projects.every(
        (project) => project.starState === 'api-confirmed',
      ),
    ).toBe(true);
  });

  it('keeps old stars and resumes the saved page after a partial refresh failure', async () => {
    let pass = 0;
    let failSecondPage = false;
    const github = adapter(
      'github',
      () => ({ platformUserId: '11', login: 'bob' }),
      async (_token, cursor) => {
        if (pass === 0) {
          if (cursor === '1')
            return { repositories: [repo('github', '201')], nextCursor: '2' };
          return {
            repositories: [repo('github', '202', 'owner', 'kept')],
            nextCursor: null,
          };
        }
        if (cursor === '1')
          return {
            repositories: [repo('github', '201', 'owner', 'updated')],
            nextCursor: '2',
          };
        if (failSecondPage) throw new Error('rate-limited');
        return {
          repositories: [repo('github', '202', 'owner', 'kept')],
          nextCursor: null,
        };
      },
    );
    const app = application(adapters(github));
    const account = await app.connectAccount('github', 'token');
    const initial = await app.snapshot();
    const lastSuccess = initial.syncs[account.id]?.lastSuccessfulAt;
    pass = 1;
    failSecondPage = true;

    await app.syncAccount(account.id);
    const interrupted = await app.snapshot();
    expect(interrupted.syncs[account.id]).toMatchObject({
      status: 'error',
      readCount: 1,
      incomplete: true,
      lastSuccessfulAt: lastSuccess,
    });
    expect(
      interrupted.projects.find(
        (project) => project.repository.stableId === '202',
      )?.starState,
    ).toBe('api-confirmed');

    failSecondPage = false;
    await app.syncAccount(account.id);
    const resumed = await app.snapshot();
    expect(resumed.syncs[account.id]).toMatchObject({
      status: 'complete',
      readCount: 2,
      incomplete: false,
    });
    expect(
      resumed.projects.find((project) => project.repository.stableId === '202')
        ?.starState,
    ).toBe('api-confirmed');
  });

  it('claims a staged record only when the same account has API-confirmed the repository', async () => {
    const github = adapter(
      'github',
      () => ({ platformUserId: '12', login: 'carol' }),
      async () => ({ repositories: [repo('github', '301')], nextCursor: null }),
    );
    const app = application(adapters(github));
    const staged = await app.observe(
      {
        url: 'https://github.com/owner/project',
        stableId: null,
        platformDescription: 'Page description',
        viewerLogin: 'carol',
        starred: true,
      },
      'tab-a',
    );
    if (!staged) throw new Error('Expected a staged project');
    await app.saveRecord(
      staged.id,
      { note: 'keep this', explanation: '', tags: ['local'] },
      0,
    );
    const account = await app.connectAccount('github', 'token');
    const claimed = await app.claimProject(staged.id, account.id);

    expect(claimed.scope).toMatchObject({
      kind: 'platform-account',
      accountId: account.id,
    });
    expect(claimed.record).toMatchObject({
      note: 'keep this',
      tags: ['local'],
    });
    expect((await app.snapshot()).projects).toHaveLength(1);
  });

  it('disconnects credentials without deleting account records and scopes local deletion to that account', async () => {
    const github = adapter(
      'github',
      (token) => ({
        platformUserId: token === 'account-a' ? '21' : '22',
        login: token,
      }),
      async () => ({ repositories: [repo('github', '401')], nextCursor: null }),
    );
    const app = application(adapters(github));
    const first = await app.connectAccount('github', 'account-a');
    const second = await app.connectAccount('github', 'account-b');
    await app.disconnectAccount(first.id);

    const afterDisconnect = await app.snapshot();
    expect(credentials.has(first.id)).toBe(false);
    expect(
      afterDisconnect.accounts.find((account) => account.id === first.id)
        ?.connected,
    ).toBe(false);
    expect(
      afterDisconnect.projects.filter(
        (project) => project.scope.kind === 'platform-account',
      ),
    ).toHaveLength(2);

    await app.deleteAccountData(first.id);
    const afterDelete = await app.snapshot();
    expect(afterDelete.projects).toHaveLength(1);
    expect(afterDelete.projects[0]?.scope).toMatchObject({
      kind: 'platform-account',
      accountId: second.id,
    });
  });

  it('connects Gitee identity but marks unsupported official Star listing incomplete', async () => {
    const gitee = adapter(
      'gitee',
      () => ({ platformUserId: '42', login: 'gitee-user' }),
      async () => ({ repositories: [], nextCursor: null }),
      false,
    );
    const github = adapter(
      'github',
      () => ({ platformUserId: '42', login: 'github-user' }),
      async () => ({ repositories: [], nextCursor: null }),
    );
    const app = application(adapters(github, gitee));

    const account = await app.connectAccount('gitee', 'gitee-token');
    const snapshot = await app.snapshot();
    expect(account.platform).toBe('gitee');
    expect(snapshot.syncs[account.id]).toMatchObject({
      status: 'unsupported',
      incomplete: true,
      error: 'unsupported',
    });
    expect(snapshot.accounts).toHaveLength(1);
  });

  it('reopens the committed checkpoint and fences an interrupted worker after close', async () => {
    const entered = deferred<void>();
    const interruptedPage = deferred<StarredPage>();
    const calls: string[] = [];
    let interruptedSignal: AbortSignal | undefined;
    const github = adapter(
      'github',
      () => ({ platformUserId: '51', login: 'reopen' }),
      async (_token, cursor, signal) => {
        calls.push(cursor);
        if (cursor === '1')
          return { repositories: [repo('github', '501')], nextCursor: '2' };
        if (calls.length === 2) {
          interruptedSignal = signal;
          entered.resolve(undefined);
          return interruptedPage.promise;
        }
        return {
          repositories: [repo('github', '502', 'owner', 'second')],
          nextCursor: null,
        };
      },
    );
    const name = crypto.randomUUID();
    const first = application(adapters(github), name);
    const connecting = first.connectAccount('github', 'fixture');
    await entered.promise;
    const before = await first.snapshot();
    const account = before.accounts[0];
    if (!account) throw new Error('Expected connected account');
    expect(before.syncs[account.id]).toMatchObject({
      status: 'syncing',
      readCount: 1,
      page: 2,
      incomplete: true,
      lastSuccessfulAt: null,
    });
    await first.close();
    expect(interruptedSignal?.aborted).toBe(true);

    const reopened = application(adapters(github), name);
    expect((await reopened.snapshot()).syncs[account.id]).toMatchObject({
      readCount: 1,
      page: 2,
      incomplete: true,
    });
    await reopened.syncAccount(account.id);
    interruptedPage.resolve({
      repositories: [repo('github', '599', 'owner', 'stale')],
      nextCursor: '3',
    });
    await connecting;
    const completed = await reopened.snapshot();
    expect(calls).toEqual(['1', '2', '2']);
    expect(completed.syncs[account.id]).toMatchObject({
      status: 'complete',
      readCount: 2,
      incomplete: false,
    });
    expect(
      completed.projects.map((project) => project.repository.stableId).sort(),
    ).toEqual(['501', '502']);
  });

  it.each(['network', 'rate-limited', 'unauthorized'] as const)(
    'retains last success and missing stars after a %s failure, then resumes',
    async (code) => {
      let refreshing = false;
      let failing = true;
      const calls: string[] = [];
      const github = adapter(
        'github',
        () => ({ platformUserId: '52', login: 'retained' }),
        async (_token, cursor) => {
          calls.push(cursor);
          if (!refreshing)
            return {
              repositories: [
                repo('github', '510'),
                repo('github', '511', 'owner', 'missing'),
              ],
              nextCursor: null,
            };
          if (cursor === '1')
            return { repositories: [repo('github', '510')], nextCursor: '2' };
          if (failing) throw new PlatformAdapterError(code);
          return { repositories: [], nextCursor: null };
        },
      );
      const app = application(adapters(github));
      const account = await app.connectAccount('github', 'fixture');
      const lastSuccessfulAt = (await app.snapshot()).syncs[account.id]
        ?.lastSuccessfulAt;
      refreshing = true;
      await app.syncAccount(account.id);
      const failed = await app.snapshot();
      expect(failed.syncs[account.id]).toMatchObject({
        status: 'error',
        error: code,
        readCount: 1,
        incomplete: true,
        lastSuccessfulAt,
      });
      expect(
        failed.projects.find((project) => project.repository.stableId === '511')
          ?.starState,
      ).toBe('api-confirmed');
      failing = false;
      await app.syncAccount(account.id);
      const completed = await app.snapshot();
      expect(calls).toEqual(
        code === 'unauthorized'
          ? ['1', '1', '2', '1', '2']
          : ['1', '1', '2', '2'],
      );
      expect(completed.syncs[account.id]).toMatchObject({
        status: 'complete',
        readCount: 1,
        incomplete: true,
      });
      expect(
        completed.projects.find(
          (project) => project.repository.stableId === '511',
        )?.starState,
      ).toBe('api-confirmed');
      expect(
        completed.projects.find(
          (project) => project.repository.stableId === '511',
        )?.availability,
      ).toBe('unknown');
    },
  );

  it.each(['disconnect', 'delete'] as const)(
    'aborts an in-flight %s and cannot request or import another page',
    async (operation) => {
      const entered = deferred<void>();
      const pending = deferred<StarredPage>();
      let refreshing = false;
      let signal: AbortSignal | undefined;
      const calls: string[] = [];
      const github = adapter(
        'github',
        () => ({ platformUserId: '53', login: 'cancelled' }),
        async (_token, cursor, requestSignal) => {
          calls.push(cursor);
          if (!refreshing)
            return { repositories: [repo('github', '520')], nextCursor: null };
          signal = requestSignal;
          entered.resolve(undefined);
          return pending.promise;
        },
      );
      const app = application(adapters(github));
      const account = await app.connectAccount('github', 'fixture');
      refreshing = true;
      const syncing = app.syncAccount(account.id);
      await entered.promise;
      if (operation === 'disconnect') await app.disconnectAccount(account.id);
      else await app.deleteAccountData(account.id);
      expect(signal?.aborted).toBe(true);
      pending.resolve({
        repositories: [repo('github', '521', 'owner', 'late')],
        nextCursor: '2',
      });
      await syncing;
      const snapshot = await app.snapshot();
      expect(calls).toEqual(['1', '1']);
      expect(
        snapshot.projects.map((project) => project.repository.stableId),
      ).toEqual(operation === 'disconnect' ? ['520'] : []);
      expect(snapshot.syncs[account.id]).toMatchObject({
        status: operation === 'disconnect' ? 'disconnected' : 'idle',
        incomplete: true,
      });
      if (operation === 'disconnect')
        expect(credentials.has(account.id)).toBe(false);
    },
  );

  it('reconnects with the new credential and rejects the previous run without overwriting progress', async () => {
    const entered = deferred<void>();
    const pending = deferred<StarredPage>();
    const newEntered = deferred<void>();
    const newPage = deferred<StarredPage>();
    let holdNew = true;
    const calls: string[] = [];
    let oldSignal: AbortSignal | undefined;
    let refreshing = false;
    const github = adapter(
      'github',
      () => ({ platformUserId: '54', login: 'reconnected' }),
      async (token, cursor, signal) => {
        calls.push(`${token}:${cursor}`);
        if (token === 'old-fixture' && refreshing) {
          oldSignal = signal;
          entered.resolve(undefined);
          return pending.promise;
        }
        if (token === 'new-fixture' && holdNew) {
          holdNew = false;
          newEntered.resolve(undefined);
          return newPage.promise;
        }
        return {
          repositories: [
            token === 'old-fixture'
              ? repo('github', '530')
              : repo('github', '531', 'owner', 'replacement'),
          ],
          nextCursor: null,
        };
      },
    );
    const app = application(adapters(github));
    const account = await app.connectAccount('github', 'old-fixture');
    refreshing = true;
    const stale = app.syncAccount(account.id);
    await entered.promise;
    const reconnecting = app.connectAccount('github', 'new-fixture');
    await newEntered.promise;
    expect(oldSignal?.aborted).toBe(true);
    pending.reject(new PlatformAdapterError('network'));
    await stale;
    const duplicate = app.syncAccount(account.id);
    newPage.resolve({
      repositories: [repo('github', '531', 'owner', 'replacement')],
      nextCursor: null,
    });
    expect((await reconnecting).id).toBe(account.id);
    await duplicate;
    await app.syncAccount(account.id);
    const snapshot = await app.snapshot();
    expect(snapshot.syncs[account.id]).toMatchObject({
      status: 'complete',
      readCount: 1,
      error: null,
      incomplete: true,
    });
    expect(
      snapshot.projects.find((project) => project.repository.stableId === '530')
        ?.starState,
    ).toBe('api-confirmed');
    expect(
      snapshot.projects.find((project) => project.repository.stableId === '531')
        ?.starState,
    ).toBe('api-confirmed');
    expect(calls).toEqual([
      'old-fixture:1',
      'old-fixture:1',
      'new-fixture:1',
      'new-fixture:1',
    ]);
  });

  it.each(['success', 'failure'] as const)(
    'fences stale %s writes from another application instance',
    async (outcome) => {
      const entered = deferred<void>();
      const pending = deferred<StarredPage>();
      let waiting = false;
      const now = { value: new Date('2026-12-01T00:00:00.000Z') };
      const options = { clock: { now: () => new Date(now.value) } };
      let requests = 0;
      const github = adapter(
        'github',
        () => ({ platformUserId: '55', login: 'worker' }),
        async () => {
          requests += 1;
          if (waiting) {
            waiting = false;
            entered.resolve(undefined);
            return pending.promise;
          }
          return { repositories: [repo('github', '540')], nextCursor: null };
        },
      );
      const name = crypto.randomUUID();
      const first = application(adapters(github), name, options);
      const account = await first.connectAccount('github', 'fixture');
      waiting = true;
      const stale = first.syncAccount(account.id);
      await entered.promise;
      now.value = new Date('2026-12-01T00:05:00.000Z');
      const second = application(adapters(github), name, options);
      await second.syncAccount(account.id);
      if (outcome === 'success')
        pending.resolve({
          repositories: [repo('github', '541', 'owner', 'stale')],
          nextCursor: '2',
        });
      else pending.reject(new PlatformAdapterError('unauthorized'));
      await stale;
      expect((await second.snapshot()).syncs[account.id]).toMatchObject({
        status: 'complete',
        readCount: 1,
        error: null,
        incomplete: false,
      });
      expect(requests).toBe(3);
      expect(
        (await second.snapshot()).projects
          .map((project) => project.repository.stableId)
          .sort(),
      ).toEqual(['540']);
    },
  );

  it('updates renamed stable repository metadata without overwriting personal content or its revision', async () => {
    let repository = repo('github', '601');
    const github = adapter(
      'github',
      () => ({ platformUserId: '61', login: 'metadata' }),
      async () => ({ repositories: [repository], nextCursor: null }),
    );
    const app = application(adapters(github));
    const account = await app.connectAccount('github', 'fixture');
    const initial = (await app.snapshot()).projects[0];
    if (!initial) throw new Error('Expected synced project');
    const saved = await app.saveRecord(
      initial.id,
      {
        note: 'personal note',
        explanation: 'personal explanation',
        tags: ['local'],
      },
      0,
    );
    repository = {
      ...repo('github', '601', 'new-owner', 'renamed'),
      platformDescription: 'New API description',
      topics: ['new-topic'],
      updatedAt: '2026-12-01T00:00:00Z',
    };
    await app.syncAccount(account.id);
    const refreshed = (await app.snapshot()).projects[0];
    const { starredAt, ...metadata } = repository;
    expect(refreshed).toMatchObject({
      id: initial.id,
      repository: metadata,
      starredAt,
      record: saved.record,
      availability: 'available',
      starState: 'api-confirmed',
    });
    await app.clearRecord(initial.id, saved.record.revision);
    expect(
      (await app.snapshot()).projects[0]?.repository.platformDescription,
    ).toBe('New API description');
  });

  it('isolates matching numeric account and repository identities across independent GitHub and Gitee connections', async () => {
    const github = adapter(
      'github',
      () => ({ platformUserId: '62', login: 'same' }),
      async () => ({ repositories: [repo('github', '610')], nextCursor: null }),
    );
    const gitee = adapter(
      'gitee',
      () => ({ platformUserId: '62', login: 'same' }),
      async () => ({ repositories: [repo('gitee', '610')], nextCursor: null }),
    );
    const app = application(adapters(github, gitee));
    const giteeAccount = await app.connectAccount('gitee', 'gitee-fixture');
    const githubAccount = await app.connectAccount('github', 'github-fixture');
    const snapshot = await app.snapshot();
    const githubProject = snapshot.projects.find(
      (project) => project.repository.platform === 'github',
    );
    const giteeProject = snapshot.projects.find(
      (project) => project.repository.platform === 'gitee',
    );
    if (!githubProject || !giteeProject)
      throw new Error('Expected isolated platform projects');
    expect(githubAccount.id).not.toBe(giteeAccount.id);
    await app.saveRecord(
      giteeProject.id,
      { note: 'Gitee only', explanation: '', tags: [] },
      0,
    );
    await app.disconnectAccount(githubAccount.id);
    await app.deleteAccountData(githubAccount.id);
    const retained = await app.snapshot();
    expect(retained.projects).toHaveLength(1);
    expect(retained.projects[0]).toMatchObject({
      id: giteeProject.id,
      starState: 'api-confirmed',
      record: { note: 'Gitee only' },
    });
    expect(
      retained.accounts.find((account) => account.id === giteeAccount.id)
        ?.connected,
    ).toBe(true);
    expect(retained.syncs[giteeAccount.id]).toMatchObject({
      status: 'complete',
      incomplete: false,
    });
  });

  it('never auto-claims provisional logins or lets page facts downgrade confirmed API membership', async () => {
    const github = adapter(
      'github',
      () => ({ platformUserId: '63', login: 'provisional' }),
      async () => ({ repositories: [repo('github', '620')], nextCursor: null }),
    );
    const app = application(adapters(github));
    const observation = {
      url: 'https://github.com/owner/project',
      stableId: '620',
      viewerLogin: 'provisional',
      platformDescription: 'Page-only description',
      starred: true,
    };
    const staged = await app.observe(observation, 'tab');
    if (!staged) throw new Error('Expected provisional record');
    await app.saveRecord(
      staged.id,
      { note: 'staged', explanation: '', tags: [] },
      0,
    );
    const account = await app.connectAccount('github', 'fixture');
    expect((await app.snapshot()).projects).toHaveLength(2);
    const claimed = await app.claimProject(staged.id, account.id);
    await app.observe(observation, 'tab');
    await app.observe({ ...observation, starred: false }, 'tab');
    await app.syncAccount(account.id);
    const snapshot = await app.snapshot();
    expect(
      snapshot.projects.find((project) => project.id === claimed.id),
    ).toMatchObject({
      starState: 'api-confirmed',
      repository: {
        platformDescription: 'github platform description',
        topics: ['sync'],
      },
      record: { note: 'staged', revision: claimed.record.revision },
    });
    expect(
      snapshot.projects.find(
        (project) => project.scope.kind === 'pending-account',
      )?.starState,
    ).toBe('not-starred');
  });

  it.each(['note', 'explanation'] as const)(
    'preserves both records when their personal %s conflicts during claim',
    async (field) => {
      const github = adapter(
        'github',
        () => ({ platformUserId: '64', login: 'conflicting' }),
        async () => ({
          repositories: [repo('github', '630')],
          nextCursor: null,
        }),
      );
      const app = application(adapters(github));
      const staged = await app.addProject('https://github.com/owner/project');
      const account = await app.connectAccount('github', 'fixture');
      const target = (await app.snapshot()).projects.find(
        (project) => project.scope.kind === 'platform-account',
      );
      if (!target) throw new Error('Expected API-confirmed target');
      await app.saveRecord(
        staged.id,
        {
          note: '',
          explanation: '',
          tags: ['source'],
          [field]: 'source content',
        },
        0,
      );
      await app.saveRecord(
        target.id,
        {
          note: '',
          explanation: '',
          tags: ['target'],
          [field]: 'target content',
        },
        0,
      );
      const before = await app.snapshot();
      await expect(app.claimProject(staged.id, account.id)).rejects.toThrow(
        'conflict',
      );
      expect((await app.snapshot()).projects).toEqual(before.projects);
    },
  );

  it('requires matching platform, repository and API-confirmed membership for an explicit claim', async () => {
    let included = true;
    const github = adapter(
      'github',
      (token) => ({
        platformUserId: token === 'first' ? '65' : '66',
        login: token,
      }),
      async (token) => ({
        repositories:
          token === 'first' && included ? [repo('github', '640')] : [],
        nextCursor: null,
      }),
    );
    const gitee = adapter(
      'gitee',
      () => ({ platformUserId: '65', login: 'first' }),
      async () => ({ repositories: [repo('gitee', '640')], nextCursor: null }),
    );
    const app = application(adapters(github, gitee));
    const source = await app.addProject('https://github.com/owner/project');
    const differentRepository = await app.addProject(
      'https://github.com/owner/other',
    );
    const first = await app.connectAccount('github', 'first');
    const second = await app.connectAccount('github', 'second');
    const otherPlatform = await app.connectAccount('gitee', 'gitee');
    await expect(app.claimProject(source.id, otherPlatform.id)).rejects.toThrow(
      'unconfirmed',
    );
    await expect(app.claimProject(source.id, second.id)).rejects.toThrow(
      'unconfirmed',
    );
    await expect(
      app.claimProject(differentRepository.id, first.id),
    ).rejects.toThrow('unconfirmed');
    included = false;
    await app.syncAccount(first.id);
    await expect(app.claimProject(source.id, first.id)).rejects.toThrow(
      'unconfirmed',
    );
    expect(
      (await app.snapshot()).projects.filter(
        (project) => project.scope.kind === 'unclaimed',
      ),
    ).toHaveLength(2);
  });

  it('preserves both API identities and the staged record when stable identity disagrees with its URL target', async () => {
    const github = adapter(
      'github',
      () => ({ platformUserId: '67', login: 'ambiguous' }),
      async () => ({
        repositories: [
          repo('github', '650', 'owner', 'first'),
          repo('github', '651', 'owner', 'second'),
        ],
        nextCursor: null,
      }),
    );
    const app = application(adapters(github));
    const source = await app.observe(
      {
        url: 'https://github.com/owner/second',
        stableId: '650',
        viewerLogin: 'ambiguous',
        platformDescription: null,
        starred: true,
      },
      'tab',
    );
    if (!source) throw new Error('Expected staged identity');
    await app.saveRecord(
      source.id,
      { note: 'do not lose', explanation: '', tags: [] },
      0,
    );
    const account = await app.connectAccount('github', 'fixture');
    const before = await app.snapshot();
    await expect(app.claimProject(source.id, account.id)).rejects.toThrow(
      'conflict',
    );
    expect((await app.snapshot()).projects).toEqual(before.projects);
  });

  it.each([false, true])(
    'invalidates old target drafts after a claim even when merged content is unchanged: %s',
    async (sameContent) => {
      const github = adapter(
        'github',
        () => ({ platformUserId: '68', login: 'revisions' }),
        async () => ({
          repositories: [repo('github', '660')],
          nextCursor: null,
        }),
      );
      const app = application(adapters(github));
      const source = await app.addProject('https://github.com/owner/project');
      const account = await app.connectAccount('github', 'fixture');
      const target = (await app.snapshot()).projects.find(
        (project) => project.scope.kind === 'platform-account',
      );
      if (!target) throw new Error('Expected target');
      await app.saveRecord(
        source.id,
        { note: 'merged note', explanation: '', tags: ['source'] },
        0,
      );
      const draft = sameContent
        ? await app.saveRecord(
            target.id,
            { note: 'merged note', explanation: '', tags: ['source'] },
            0,
          )
        : target;
      const merged = await app.claimProject(source.id, account.id);
      expect(merged.record).toMatchObject({
        note: 'merged note',
        tags: ['source'],
        revision: draft.record.revision + 1,
      });
      await expect(
        app.saveRecord(
          target.id,
          { note: 'old draft', explanation: '', tags: [] },
          draft.record.revision,
        ),
      ).rejects.toThrow('conflict');
      await expect(
        app.saveRecord(
          source.id,
          { note: 'old source draft', explanation: '', tags: [] },
          1,
        ),
      ).rejects.toThrow('invalid');
      expect((await app.snapshot()).projects).toEqual([merged]);
    },
  );

  it('rolls back a malformed API page and publishes only committed incomplete progress', async () => {
    let refreshing = false;
    const github = adapter(
      'github',
      () => ({ platformUserId: '69', login: 'validated' }),
      async (_token, cursor) => {
        if (!refreshing)
          return { repositories: [repo('github', '670')], nextCursor: null };
        if (cursor === '1')
          return { repositories: [repo('github', '670')], nextCursor: '2' };
        return {
          repositories: [
            repo('github', '671', 'owner', 'must-rollback'),
            repo('gitee', '672'),
          ],
          nextCursor: null,
        };
      },
    );
    const notifications: Promise<AppSnapshot>[] = [];
    const app = application(adapters(github), crypto.randomUUID(), {
      onSyncProgress: () => {
        notifications.push(app.snapshot());
      },
    });
    const account = await app.connectAccount('github', 'fixture');
    const lastSuccessfulAt = (await app.snapshot()).syncs[account.id]
      ?.lastSuccessfulAt;
    await Promise.all(notifications.splice(0));
    refreshing = true;
    await app.syncAccount(account.id);
    const progress = await Promise.all(notifications);
    expect(
      progress.map((snapshot) => snapshot.syncs[account.id]?.status),
    ).toEqual(['syncing', 'syncing', 'error']);
    expect(
      progress.map((snapshot) => snapshot.syncs[account.id]?.readCount),
    ).toEqual([0, 1, 1]);
    expect(progress.every((snapshot) => snapshot.projects.length === 1)).toBe(
      true,
    );
    expect(progress[2]?.syncs[account.id]).toMatchObject({
      error: 'invalid-response',
      incomplete: true,
      lastSuccessfulAt,
    });
    expect((await app.snapshot()).projects[0]?.starState).toBe('api-confirmed');
  });

  it.each(['get', 'set', 'remove'] as const)(
    'propagates credential %s storage failures without reporting a complete connection or refresh',
    async (operation) => {
      let failing = false;
      let reads = 0;
      const github = adapter(
        'github',
        () => ({ platformUserId: '70', login: 'storage' }),
        async () => {
          reads += 1;
          return { repositories: [repo('github', '680')], nextCursor: null };
        },
      );
      const store: CredentialStore = {
        async get(id) {
          if (failing && operation === 'get')
            throw new Error('fixture storage failure');
          return credentialStore.get(id);
        },
        async set(id, token) {
          if (failing && operation === 'set')
            throw new Error('fixture storage failure');
          return credentialStore.set(id, token);
        },
        async remove(id) {
          if (failing && operation === 'remove')
            throw new Error('fixture storage failure');
          return credentialStore.remove(id);
        },
      };
      const app = application(adapters(github), crypto.randomUUID(), {
        credentials: store,
      });
      const account = await app.connectAccount('github', 'first-fixture');
      const initial = await app.snapshot();
      failing = true;
      const work =
        operation === 'get'
          ? app.syncAccount(account.id)
          : operation === 'set'
            ? app.connectAccount('github', 'second-fixture')
            : app.disconnectAccount(account.id);
      await expect(work).rejects.toThrow('storage');
      const snapshot = await app.snapshot();
      expect(reads).toBe(1);
      expect(snapshot.projects).toEqual(initial.projects);
      expect(snapshot.syncs[account.id]).toMatchObject({
        incomplete: true,
        lastSuccessfulAt: initial.syncs[account.id]?.lastSuccessfulAt,
      });
      expect(snapshot.syncs[account.id]?.status).not.toBe('complete');
      if (operation !== 'get')
        expect(snapshot.accounts[0]?.connected).toBe(false);
      failing = false;
      if (operation === 'remove') {
        await app.disconnectAccount(account.id);
        expect(credentials.has(account.id)).toBe(false);
      }
    },
  );

  it('serializes overlapping credential replacement across application instances and uses only the latest connection afterward', async () => {
    const entered = deferred<void>();
    const replacement = deferred<void>();
    const calls: string[] = [];
    const github = adapter(
      'github',
      () => ({ platformUserId: '71', login: 'replacement' }),
      async (token) => {
        calls.push(token);
        return { repositories: [repo('github', '690')], nextCursor: null };
      },
    );
    const store: CredentialStore = {
      ...credentialStore,
      async set(id, token) {
        if (token === 'middle-fixture') {
          entered.resolve(undefined);
          await replacement.promise;
        }
        await credentialStore.set(id, token);
      },
    };
    const name = crypto.randomUUID();
    const first = application(adapters(github), name, { credentials: store });
    const account = await first.connectAccount('github', 'first-fixture');
    const middle = first.connectAccount('github', 'middle-fixture');
    await entered.promise;
    const second = application(adapters(github), name, { credentials: store });
    const latest = second.connectAccount('github', 'latest-fixture');
    replacement.resolve(undefined);
    await Promise.all([middle, latest]);
    calls.length = 0;
    await second.syncAccount(account.id);
    expect(calls).toEqual(['latest-fixture']);
    expect((await second.snapshot()).syncs[account.id]).toMatchObject({
      status: 'complete',
      readCount: 1,
      incomplete: false,
    });
  });

  it.each(['disconnect', 'delete'] as const)(
    'fences a sync still reading its initial state when %s starts',
    async (operation) => {
      let pageReads = 0;
      const github = adapter(
        'github',
        () => ({ platformUserId: '72', login: 'starting' }),
        async () => {
          pageReads += 1;
          return { repositories: [repo('github', '700')], nextCursor: null };
        },
      );
      const app = application(adapters(github));
      const account = await app.connectAccount('github', 'fixture');
      const syncing = app.syncAccount(account.id);
      if (operation === 'disconnect') await app.disconnectAccount(account.id);
      else await app.deleteAccountData(account.id);
      await syncing;
      expect(pageReads).toBe(1);
      const snapshot = await app.snapshot();
      expect(snapshot.syncs[account.id]?.status).toBe(
        operation === 'disconnect' ? 'disconnected' : 'idle',
      );
      expect(snapshot.projects).toHaveLength(
        operation === 'disconnect' ? 1 : 0,
      );
    },
  );

  it.each([
    {
      label: 'numeric stable identity',
      value: { ...repo('github', '710'), stableId: 710 },
    },
    {
      label: 'missing timestamp',
      value: { ...repo('github', '710'), updatedAt: undefined },
    },
    {
      label: 'off-platform URL',
      value: {
        ...repo('github', '710'),
        url: 'https://example.com/owner/project',
      },
    },
    {
      label: 'invalid topic',
      value: { ...repo('github', '710'), topics: [false] },
    },
  ])(
    'rejects $label at the adapter boundary without importing a partial page',
    async ({ value }) => {
      const github = adapter(
        'github',
        () => ({ platformUserId: '73', login: 'boundary' }),
        async () => ({
          repositories: [
            repo('github', '711', 'owner', 'valid-before-invalid'),
            value as unknown as PlatformRepository,
          ],
          nextCursor: null,
        }),
      );
      const app = application(adapters(github));
      const account = await app.connectAccount('github', 'fixture');
      const snapshot = await app.snapshot();
      expect(snapshot.projects).toEqual([]);
      expect(snapshot.syncs[account.id]).toMatchObject({
        status: 'error',
        error: 'invalid-response',
        readCount: 0,
        incomplete: true,
        lastSuccessfulAt: null,
      });
    },
  );

  it.each(['1', '0', '2x', '9007199254740992', undefined, 2])(
    'rejects an invalid or non-advancing cursor: %s',
    async (nextCursor) => {
      const github = adapter(
        'github',
        () => ({ platformUserId: '74', login: 'cursor' }),
        async () => ({
          repositories: [repo('github', '720')],
          nextCursor: nextCursor as unknown as string,
        }),
      );
      const app = application(adapters(github));
      const account = await app.connectAccount('github', 'fixture');
      const snapshot = await app.snapshot();
      expect(snapshot.projects).toEqual([]);
      expect(snapshot.syncs[account.id]).toMatchObject({
        status: 'error',
        error: 'invalid-response',
        readCount: 0,
        incomplete: true,
      });
    },
  );

  it('rejects malformed connection inputs and adapter identities without creating connected accounts', async () => {
    const github = adapter(
      'github',
      () => ({ platformUserId: 75 as unknown as string, login: 'invalid' }),
      async () => ({ repositories: [], nextCursor: null }),
    );
    const app = application(adapters(github));
    await expect(
      app.connectAccount('github', null as unknown as string),
    ).rejects.toThrow('invalid');
    await expect(
      app.connectAccount('other' as Platform, 'fixture'),
    ).rejects.toThrow('invalid');
    await expect(app.connectAccount('github', 'fixture')).rejects.toThrow(
      'invalid-response',
    );
    expect((await app.snapshot()).accounts).toEqual([]);
  });

  it('rejects invalid identifiers before account operations reach storage', async () => {
    const github = adapter(
      'github',
      () => ({ platformUserId: '76', login: 'identifiers' }),
      async () => ({ repositories: [], nextCursor: null }),
    );
    const app = application(adapters(github));
    const invalid = null as unknown as string;
    await expect(app.syncAccount(invalid)).rejects.toThrow('invalid');
    await expect(app.disconnectAccount(invalid)).rejects.toThrow('invalid');
    await expect(app.deleteAccountData(invalid)).rejects.toThrow('invalid');
    await expect(app.claimProject(invalid, invalid)).rejects.toThrow('invalid');
    await expect(
      app.observe(
        {
          url: 'https://github.com/owner/project',
          stableId: null,
          viewerLogin: null,
          platformDescription: null,
          starred: true,
        },
        42 as unknown as string,
      ),
    ).rejects.toThrow('invalid');
    await expect(app.addProject(null as unknown as string)).rejects.toThrow(
      'invalid',
    );
    expect((await app.snapshot()).projects).toEqual([]);
  });

  it.each(['disconnect', 'delete'] as const)(
    'fences an older worker after another instance commits %s',
    async (operation) => {
      const entered = deferred<void>();
      const pending = deferred<StarredPage>();
      let waiting = false;
      let requests = 0;
      const github = adapter(
        'github',
        () => ({ platformUserId: '77', login: 'other-worker' }),
        async () => {
          requests += 1;
          if (waiting) {
            entered.resolve(undefined);
            return pending.promise;
          }
          return { repositories: [repo('github', '730')], nextCursor: null };
        },
      );
      const name = crypto.randomUUID();
      const first = application(adapters(github), name);
      const account = await first.connectAccount('github', 'fixture');
      waiting = true;
      const stale = first.syncAccount(account.id);
      await entered.promise;
      const second = application(adapters(github), name);
      if (operation === 'disconnect')
        await second.disconnectAccount(account.id);
      else await second.deleteAccountData(account.id);
      pending.resolve({
        repositories: [repo('github', '731', 'owner', 'late')],
        nextCursor: '2',
      });
      await stale;
      const snapshot = await second.snapshot();
      expect(requests).toBe(2);
      expect(
        snapshot.projects.map((project) => project.repository.stableId),
      ).toEqual(operation === 'disconnect' ? ['730'] : []);
      expect(snapshot.syncs[account.id]?.status).toBe(
        operation === 'disconnect' ? 'disconnected' : 'idle',
      );
    },
  );

  it('preserves source and target if their combined tags exceed record limits', async () => {
    const github = adapter(
      'github',
      () => ({ platformUserId: '78', login: 'tags' }),
      async () => ({ repositories: [repo('github', '740')], nextCursor: null }),
    );
    const app = application(adapters(github));
    const source = await app.addProject('https://github.com/owner/project');
    const account = await app.connectAccount('github', 'fixture');
    const target = (await app.snapshot()).projects.find(
      (project) => project.scope.kind === 'platform-account',
    );
    if (!target) throw new Error('Expected target');
    await app.saveRecord(
      source.id,
      {
        note: '',
        explanation: '',
        tags: Array.from({ length: 26 }, (_, index) => `source-${index}`),
      },
      0,
    );
    await app.saveRecord(
      target.id,
      {
        note: '',
        explanation: '',
        tags: Array.from({ length: 26 }, (_, index) => `target-${index}`),
      },
      0,
    );
    const before = await app.snapshot();
    await expect(app.claimProject(source.id, account.id)).rejects.toThrow(
      'conflict',
    );
    expect((await app.snapshot()).projects).toEqual(before.projects);
  });

  it('preserves both stable page identities when a rename converges on another known repository URL', async () => {
    const github = adapter(
      'github',
      () => ({ platformUserId: '79', login: 'page-identity' }),
      async () => ({ repositories: [], nextCursor: null }),
    );
    const app = application(adapters(github));
    const observation = {
      url: 'https://github.com/owner/original',
      stableId: '750',
      viewerLogin: 'page-identity',
      platformDescription: null,
      starred: true,
    };
    const first = await app.observe(observation, 'tab');
    const second = await app.observe(
      {
        ...observation,
        url: 'https://github.com/owner/second',
        stableId: '751',
      },
      'tab',
    );
    if (!first || !second) throw new Error('Expected staged page identities');
    await app.saveRecord(
      first.id,
      { note: 'first', explanation: '', tags: [] },
      0,
    );
    await app.saveRecord(
      second.id,
      { note: 'second', explanation: '', tags: [] },
      0,
    );
    const before = await app.snapshot();
    await expect(
      app.observe(
        { ...observation, url: 'https://github.com/owner/second' },
        'tab',
      ),
    ).rejects.toThrow('conflict');
    expect((await app.snapshot()).projects).toEqual(before.projects);
  });
  it('persists a disabled 30-minute schedule and runs due accounts once', async () => {
    const now = { value: new Date('2026-12-01T00:00:00.000Z') };
    const calls: string[] = [];
    const github = adapter(
      'github',
      (token) => ({
        platformUserId: token === 'one' ? '81' : '82',
        login: token,
      }),
      async (token) => {
        calls.push(token);
        return {
          repositories: [repo('github', token === 'one' ? '801' : '802')],
          nextCursor: null,
        };
      },
    );
    const app = application(adapters(github), crypto.randomUUID(), {
      clock: { now: () => new Date(now.value) },
    });

    await app.connectAccount('github', 'one');
    await app.connectAccount('github', 'two');
    calls.length = 0;
    expect((await app.snapshot()).syncSchedule).toEqual({
      enabled: false,
      intervalMinutes: 30,
      nextRunAt: null,
      lastRunAt: null,
    });

    await app.setSyncSchedule({ enabled: true, intervalMinutes: 30 });
    expect((await app.snapshot()).syncSchedule.nextRunAt).toBe(
      '2026-12-01T00:30:00.000Z',
    );
    await app.runScheduledSyncs();
    expect(calls).toEqual([]);

    now.value = new Date('2026-12-01T00:30:00.000Z');
    await app.runScheduledSyncs();
    expect(calls.slice().sort()).toEqual(['one', 'two']);
    expect((await app.snapshot()).syncSchedule).toEqual({
      enabled: true,
      intervalMinutes: 30,
      nextRunAt: '2026-12-01T01:00:00.000Z',
      lastRunAt: '2026-12-01T00:30:00.000Z',
    });
    await app.runScheduledSyncs();
    expect(calls.slice().sort()).toEqual(['one', 'two']);
  });

  it('uses the persisted lease to deduplicate an account sync across app instances', async () => {
    const entered = deferred<void>();
    const release = deferred<StarredPage>();
    let calls = 0;
    const github = adapter(
      'github',
      () => ({ platformUserId: '83', login: 'leased' }),
      async () => {
        calls += 1;
        if (calls === 2) {
          entered.resolve(undefined);
          return release.promise;
        }
        return { repositories: [repo('github', '830')], nextCursor: null };
      },
    );
    const name = crypto.randomUUID();
    const first = application(adapters(github), name);
    const account = await first.connectAccount('github', 'fixture');
    const syncing = first.syncAccount(account.id);
    await entered.promise;

    const second = application(adapters(github), name);
    await second.syncAccount(account.id);
    expect(calls).toBe(2);

    release.resolve({
      repositories: [repo('github', '830', 'owner', 'leased')],
      nextCursor: null,
    });
    await syncing;
    expect((await second.snapshot()).syncs[account.id]).toMatchObject({
      status: 'complete',
      incomplete: false,
    });
  });

  it('retains prior API URLs when a stable repository is renamed', async () => {
    let repository = repo('github', '840', 'owner', 'before');
    const github = adapter(
      'github',
      () => ({ platformUserId: '84', login: 'history' }),
      async () => ({ repositories: [repository], nextCursor: null }),
    );
    const app = application(adapters(github));
    const account = await app.connectAccount('github', 'fixture');
    repository = repo('github', '840', 'new-owner', 'after');
    await app.syncAccount(account.id);

    expect((await app.snapshot()).projects[0]?.repository.previousUrls).toEqual(
      ['https://github.com/owner/before'],
    );
  });
  it('persists schedule changes, rejects invalid inputs, and atomically consumes one due time across workers', async () => {
    const now = { value: new Date('2026-12-01T00:00:00.000Z') };
    const options = { clock: { now: () => new Date(now.value) } };
    let requests = 0;
    const github = adapter(
      'github',
      () => ({ platformUserId: '85', login: 'schedule' }),
      async () => {
        requests += 1;
        return { repositories: [], nextCursor: null };
      },
    );
    const name = crypto.randomUUID();
    const first = application(adapters(github), name, options);
    await first.connectAccount('github', 'fixture');
    await first.setSyncSchedule({ enabled: true });
    const second = application(adapters(github), name, options);
    const saved = (await second.snapshot()).syncSchedule;
    expect(saved).toMatchObject({ enabled: true, intervalMinutes: 30 });
    for (const value of [0, -1, 1.5, 1441, NaN, Infinity, null, '30']) {
      await expect(
        first.setSyncSchedule({
          enabled: true,
          intervalMinutes: value as number,
        }),
      ).rejects.toThrow('invalid');
    }
    await expect(
      first.setSyncSchedule({ enabled: 'true' as unknown as boolean }),
    ).rejects.toThrow('invalid');
    expect((await second.snapshot()).syncSchedule).toEqual(saved);
    now.value = new Date('2026-12-01T00:30:00.000Z');
    await Promise.all([first.runScheduledSyncs(), second.runScheduledSyncs()]);
    expect(requests).toBe(2);
    await second.setSyncSchedule({ enabled: false, intervalMinutes: 15 });
    now.value = new Date('2026-12-01T01:30:00.000Z');
    await first.runScheduledSyncs();
    expect(requests).toBe(2);
    expect((await first.snapshot()).syncSchedule).toEqual({
      enabled: false,
      intervalMinutes: 15,
      nextRunAt: null,
      lastRunAt: '2026-12-01T00:30:00.000Z',
    });
  });

  it('starts open refresh without waiting and deduplicates manual, open, and timer runs while another account progresses', async () => {
    const now = { value: new Date('2026-12-01T00:00:00.000Z') };
    const entered = deferred<void>();
    const pending = deferred<StarredPage>();
    let hold = false;
    const calls: string[] = [];
    const github = adapter(
      'github',
      (token) => ({
        platformUserId: token === 'one' ? '86' : '87',
        login: token,
      }),
      async (token) => {
        calls.push(token);
        if (hold && token === 'one') {
          entered.resolve(undefined);
          return pending.promise;
        }
        return {
          repositories: [repo('github', token === 'one' ? '860' : '870')],
          nextCursor: null,
        };
      },
    );
    const name = crypto.randomUUID();
    const options = { clock: { now: () => new Date(now.value) } };
    const first = application(adapters(github), name, options);
    const one = await first.connectAccount('github', 'one');
    const two = await first.connectAccount('github', 'two');
    await first.setSyncSchedule({ enabled: true, intervalMinutes: 1 });
    calls.length = 0;
    hold = true;
    await first.syncOnOpen();
    await entered.promise;
    const manual = first.syncAccount(one.id);
    now.value = new Date('2026-12-01T00:01:00.000Z');
    const second = application(adapters(github), name, options);
    await second.runScheduledSyncs();
    await vi.waitFor(async () => {
      expect((await second.snapshot()).syncs[two.id]?.status).toBe('complete');
    });
    const during = await second.snapshot();
    expect(calls.filter((token) => token === 'one')).toHaveLength(1);
    expect(during.syncs[one.id]).toMatchObject({
      status: 'syncing',
      leaseUntil: '2026-12-01T00:05:00.000Z',
    });
    expect(during.syncs[two.id]?.status).toBe('complete');
    pending.resolve({
      repositories: [repo('github', '860')],
      nextCursor: null,
    });
    await manual;
    expect((await first.snapshot()).syncs[one.id]).toMatchObject({
      status: 'complete',
      leaseUntil: null,
    });
  });

  it.each([
    'unauthorized',
    'permission',
    'unsupported',
    'invalid-response',
  ] as const)(
    'does not automatically retry a %s checkpoint on resume, open, or timer',
    async (code) => {
      const now = { value: new Date('2026-12-01T00:00:00.000Z') };
      let failing = false;
      const calls: string[] = [];
      const github = adapter(
        'github',
        () => ({ platformUserId: '88', login: 'retry' }),
        async (_token, cursor) => {
          calls.push(cursor);
          if (failing) throw new PlatformAdapterError(code);
          return { repositories: [repo('github', '880')], nextCursor: null };
        },
      );
      const app = application(adapters(github), crypto.randomUUID(), {
        clock: { now: () => new Date(now.value) },
      });
      const account = await app.connectAccount('github', 'fixture');
      failing = true;
      await app.syncAccount(account.id);
      const failed = await app.snapshot();
      await app.setSyncSchedule({ enabled: true, intervalMinutes: 1 });
      now.value = new Date('2026-12-01T00:01:00.000Z');
      calls.length = 0;
      await app.resumeIncompleteSyncs();
      await app.syncOnOpen();
      await app.runScheduledSyncs();
      expect(calls).toEqual([]);
      expect((await app.snapshot()).projects).toEqual(failed.projects);
      failing = false;
      await app.syncAccount(account.id);
      expect(calls).toEqual(['1']);
    },
  );

  it.each(['same-instance', 'new-worker'] as const)(
    'takes over an expired page lease with its checkpoint and fences late results: %s',
    async (worker) => {
      const now = { value: new Date('2026-12-01T00:00:00.000Z') };
      const options = { clock: { now: () => new Date(now.value) } };
      const entered = deferred<void>();
      const pending = deferred<StarredPage>();
      const calls: string[] = [];
      let refreshing = false;
      let paused = false;
      const github = adapter(
        'github',
        () => ({ platformUserId: '89', login: 'takeover' }),
        async (_token, cursor) => {
          calls.push(cursor);
          if (!refreshing)
            return { repositories: [repo('github', '890')], nextCursor: null };
          if (cursor === '1')
            return { repositories: [repo('github', '890')], nextCursor: '2' };
          if (!paused) {
            paused = true;
            entered.resolve(undefined);
            return pending.promise;
          }
          return {
            repositories: [repo('github', '891', 'owner', 'second')],
            nextCursor: null,
          };
        },
      );
      const name = crypto.randomUUID();
      const first = application(adapters(github), name, options);
      const account = await first.connectAccount('github', 'fixture');
      refreshing = true;
      const stale = first.syncAccount(account.id);
      await entered.promise;
      const recovered =
        worker === 'same-instance'
          ? first
          : application(adapters(github), name, options);
      if (worker === 'new-worker') await recovered.resumeIncompleteSyncs();
      expect(calls).toEqual(['1', '1', '2']);
      now.value = new Date('2026-12-01T00:05:00.000Z');
      await Promise.all([
        recovered.resumeIncompleteSyncs(),
        recovered.resumeIncompleteSyncs(),
      ]);
      pending.resolve({
        repositories: [repo('github', '899', 'owner', 'stale')],
        nextCursor: '3',
      });
      await stale;
      const snapshot = await recovered.snapshot();
      expect(calls).toEqual(['1', '1', '2', '2']);
      expect(snapshot.syncs[account.id]).toMatchObject({
        status: 'complete',
        readCount: 2,
        incomplete: false,
        leaseUntil: null,
      });
      expect(
        snapshot.projects.map((project) => project.repository.stableId).sort(),
      ).toEqual(['890', '891']);
    },
  );

  it('does not commit an expired page response even before another worker takes over', async () => {
    const now = { value: new Date('2026-12-01T00:00:00.000Z') };
    const entered = deferred<void>();
    const pending = deferred<StarredPage>();
    let waiting = false;
    const github = adapter(
      'github',
      () => ({ platformUserId: '90', login: 'expired' }),
      async () => {
        if (waiting) {
          entered.resolve(undefined);
          return pending.promise;
        }
        return { repositories: [repo('github', '900')], nextCursor: null };
      },
    );
    const app = application(adapters(github), crypto.randomUUID(), {
      clock: { now: () => new Date(now.value) },
    });
    const account = await app.connectAccount('github', 'fixture');
    waiting = true;
    const stale = app.syncAccount(account.id);
    await entered.promise;
    now.value = new Date('2026-12-01T00:05:00.000Z');
    pending.resolve({
      repositories: [repo('github', '909', 'owner', 'expired')],
      nextCursor: null,
    });
    await stale;
    expect(
      (await app.snapshot()).projects.map(
        (project) => project.repository.stableId,
      ),
    ).toEqual(['900']);
    expect((await app.snapshot()).syncs[account.id]).toMatchObject({
      status: 'syncing',
      incomplete: true,
    });
    waiting = false;
    await app.resumeIncompleteSyncs();
    expect((await app.snapshot()).syncs[account.id]?.status).toBe('complete');
  });

  it.each(['starred', 'not-starred', 'inaccessible', 'no-check'] as const)(
    'keeps missing-list membership separate from explicit %s checks and reuses the record on restoration',
    async (checked) => {
      const now = { value: new Date('2026-12-01T00:00:00.000Z') };
      let included = true;
      let repository = repo('github', '910');
      const checks: string[] = [];
      const github = adapter(
        'github',
        () => ({ platformUserId: '91', login: 'lifecycle' }),
        async () => ({
          repositories: included ? [repository] : [],
          nextCursor: null,
        }),
      );
      if (checked !== 'no-check')
        github.checkRepository = async (_token, missing) => {
          checks.push(missing.url);
          return checked === 'inaccessible'
            ? { status: checked, repository: null }
            : { status: checked, repository: { ...missing, starredAt: null } };
        };
      const app = application(adapters(github), crypto.randomUUID(), {
        clock: { now: () => new Date(now.value) },
      });
      const account = await app.connectAccount('github', 'fixture');
      const initial = (await app.snapshot()).projects[0];
      if (!initial) throw new Error('Expected original repository');
      const saved = await app.saveRecord(
        initial.id,
        {
          note: 'keep note',
          explanation: 'keep explanation',
          tags: ['personal'],
        },
        0,
      );
      now.value = new Date('2026-12-01T00:01:00.000Z');
      included = false;
      await app.syncAccount(account.id);
      const missing = await app.snapshot();
      expect(missing.projects[0]).toMatchObject({
        id: initial.id,
        record: saved.record,
        starState: checked === 'not-starred' ? 'not-starred' : 'api-confirmed',
        availability:
          checked === 'inaccessible'
            ? 'inaccessible'
            : checked === 'not-starred'
              ? 'available'
              : 'unknown',
        lastCheckedAt:
          checked === 'no-check'
            ? '2026-12-01T00:00:00.000Z'
            : '2026-12-01T00:01:00.000Z',
      });
      expect(missing.syncs[account.id]?.incomplete).toBe(
        checked !== 'not-starred',
      );
      expect(checks).toEqual(
        checked === 'no-check' ? [] : ['https://github.com/owner/project'],
      );
      included = true;
      repository = repo('github', '910', 'new-owner', 'restored');
      await app.syncAccount(account.id);
      expect((await app.snapshot()).projects).toHaveLength(1);
      expect((await app.snapshot()).projects[0]).toMatchObject({
        id: initial.id,
        starState: 'api-confirmed',
        availability: 'available',
        record: saved.record,
        repository: { previousUrls: ['https://github.com/owner/project'] },
      });
    },
  );

  it('keeps shifted resumed pagination unknown when a missing repository is still starred', async () => {
    let refreshing = false;
    let failing = true;
    const calls: string[] = [];
    const github = adapter(
      'github',
      () => ({ platformUserId: '92', login: 'shifted' }),
      async (_token, cursor) => {
        calls.push(cursor);
        if (!refreshing)
          return {
            repositories: [
              repo('github', '920'),
              repo('github', '921', 'owner', 'shifted'),
            ],
            nextCursor: null,
          };
        if (cursor === '1')
          return { repositories: [repo('github', '920')], nextCursor: '2' };
        if (failing) throw new PlatformAdapterError('network');
        return { repositories: [], nextCursor: null };
      },
    );
    github.checkRepository = async (_token, repository) => ({
      status: 'starred',
      repository: { ...repository, starredAt: null },
    });
    const app = application(adapters(github));
    const account = await app.connectAccount('github', 'fixture');
    const lastSuccessfulAt = (await app.snapshot()).syncs[account.id]
      ?.lastSuccessfulAt;
    refreshing = true;
    await app.syncAccount(account.id);
    failing = false;
    await app.resumeIncompleteSyncs();
    const snapshot = await app.snapshot();
    expect(calls).toEqual(['1', '1', '2', '2']);
    expect(
      snapshot.projects.find(
        (project) => project.repository.stableId === '921',
      ),
    ).toMatchObject({ starState: 'api-confirmed', availability: 'unknown' });
    expect(snapshot.syncs[account.id]).toMatchObject({
      status: 'complete',
      incomplete: true,
      lastSuccessfulAt,
    });
  });

  it('resumes interrupted missing-repository checks after reopen and fences their old result', async () => {
    const entered = deferred<void>();
    const pending = deferred<RepositoryCheckResult>();
    const calls: string[] = [];
    let included = true;
    const github = adapter(
      'github',
      () => ({ platformUserId: '93', login: 'check-reopen' }),
      async (_token, cursor) => {
        calls.push(cursor);
        return {
          repositories: included ? [repo('github', '930')] : [],
          nextCursor: null,
        };
      },
    );
    let checks = 0;
    github.checkRepository = async (_token, repository) => {
      checks += 1;
      if (checks === 1) {
        entered.resolve(undefined);
        return pending.promise;
      }
      return {
        status: 'starred',
        repository: { ...repository, starredAt: null },
      };
    };
    const name = crypto.randomUUID();
    const first = application(adapters(github), name);
    const account = await first.connectAccount('github', 'fixture');
    included = false;
    const stale = first.syncAccount(account.id);
    await entered.promise;
    expect((await first.snapshot()).projects[0]?.availability).toBe('unknown');
    await first.close();
    included = true;
    const second = application(adapters(github), name);
    await second.resumeIncompleteSyncs();
    pending.resolve({
      status: 'not-starred',
      repository: repo('github', '930'),
    });
    await stale;
    expect(calls).toEqual(['1', '1']);
    expect((await second.snapshot()).projects[0]).toMatchObject({
      starState: 'api-confirmed',
      availability: 'unknown',
    });
    expect((await second.snapshot()).syncs[account.id]?.status).toBe(
      'complete',
    );
    await second.syncAccount(account.id);
    expect(calls).toEqual(['1', '1', '1']);
    expect((await second.snapshot()).projects[0]?.availability).toBe(
      'available',
    );
  });

  it('retains API URL conflicts, imports later pages, and permits an explicit same-account match without a stable source ID', async () => {
    let renamed = false;
    const github = adapter(
      'github',
      () => ({ platformUserId: '94', login: 'manual-match' }),
      async (_token, cursor) => {
        if (!renamed)
          return {
            repositories: [
              {
                ...repo('github', '940', 'owner', 'destination'),
                stableId: null,
              },
              repo('github', '941', 'owner', 'old'),
            ],
            nextCursor: null,
          };
        return cursor === '1'
          ? {
              repositories: [repo('github', '941', 'owner', 'destination')],
              nextCursor: '2',
            }
          : {
              repositories: [repo('github', '942', 'owner', 'later')],
              nextCursor: null,
            };
      },
    );
    const app = application(adapters(github));
    const account = await app.connectAccount('github', 'fixture');
    const before = await app.snapshot();
    const source = before.projects.find(
      (project) => project.repository.stableId === null,
    );
    const target = before.projects.find(
      (project) => project.repository.stableId === '941',
    );
    if (!source || !target) throw new Error('Expected source and API target');
    await app.saveRecord(
      source.id,
      { note: 'source note', explanation: '', tags: ['source'] },
      0,
    );
    await app.saveRecord(
      target.id,
      { note: '', explanation: 'target explanation', tags: ['target'] },
      0,
    );
    renamed = true;
    await app.syncAccount(account.id);
    const conflicted = await app.snapshot();
    expect(conflicted.projects).toHaveLength(3);
    expect(
      conflicted.projects.find((project) => project.id === target.id)
        ?.repository.url,
    ).toBe('https://github.com/owner/destination');
    expect(
      conflicted.projects.find(
        (project) => project.repository.stableId === '942',
      ),
    ).toBeDefined();
    const merged = await app.claimProject(source.id, account.id, target.id);
    expect(merged.record).toMatchObject({
      note: 'source note',
      explanation: 'target explanation',
      tags: ['target', 'source'],
      revision: 2,
    });
    expect(merged.repository.previousUrls).toEqual([
      'https://github.com/owner/old',
    ]);
    expect((await app.snapshot()).projects).toHaveLength(2);
    await app.syncAccount(account.id);
    expect((await app.snapshot()).syncs[account.id]).toMatchObject({
      status: 'complete',
      incomplete: false,
    });
  });

  it('manually matches a renamed staged URL without matching by name', async () => {
    const github = adapter(
      'github',
      () => ({ platformUserId: '95', login: 'staged-match' }),
      async () => ({
        repositories: [repo('github', '950', 'new-owner', 'renamed')],
        nextCursor: null,
      }),
    );
    const app = application(adapters(github));
    const source = await app.addProject(
      'https://github.com/old-owner/original',
    );
    await app.saveRecord(
      source.id,
      { note: 'staged note', explanation: '', tags: [] },
      0,
    );
    const account = await app.connectAccount('github', 'fixture');
    const target = (await app.snapshot()).projects.find(
      (project) => project.scope.kind === 'platform-account',
    );
    if (!target) throw new Error('Expected API target');
    await expect(app.claimProject(source.id, account.id)).rejects.toThrow(
      'unconfirmed',
    );
    const merged = await app.claimProject(source.id, account.id, target.id);
    expect(merged.record.note).toBe('staged note');
    expect(merged.repository.previousUrls).toEqual([
      'https://github.com/old-owner/original',
    ]);
  });

  it('rejects explicit cross-account, cross-platform, stable-ID, and personal-field conflicts without writes', async () => {
    const github = adapter(
      'github',
      (token) => ({
        platformUserId: token === 'one' ? '96' : '97',
        login: token,
      }),
      async () => ({
        repositories: [
          repo('github', '960'),
          repo('github', '961', 'owner', 'second'),
        ],
        nextCursor: null,
      }),
    );
    const gitee = adapter(
      'gitee',
      () => ({ platformUserId: '96', login: 'other' }),
      async () => ({ repositories: [repo('gitee', '960')], nextCursor: null }),
    );
    const app = application(adapters(github, gitee));
    const one = await app.connectAccount('github', 'one');
    const two = await app.connectAccount('github', 'two');
    const other = await app.connectAccount('gitee', 'other');
    const staged = await app.addProject('https://github.com/old-owner/unknown');
    const snapshot = await app.snapshot();
    const first = snapshot.projects.find(
      (project) =>
        project.scope.kind === 'platform-account' &&
        project.scope.accountId === one.id &&
        project.repository.stableId === '960',
    );
    const mismatch = snapshot.projects.find(
      (project) =>
        project.scope.kind === 'platform-account' &&
        project.scope.accountId === one.id &&
        project.repository.stableId === '961',
    );
    const second = snapshot.projects.find(
      (project) =>
        project.scope.kind === 'platform-account' &&
        project.scope.accountId === two.id,
    );
    const platform = snapshot.projects.find(
      (project) =>
        project.scope.kind === 'platform-account' &&
        project.scope.accountId === other.id,
    );
    if (!first || !mismatch || !second || !platform)
      throw new Error('Expected isolated API targets');
    await app.saveRecord(
      staged.id,
      { note: 'source', explanation: 'source explanation', tags: [] },
      0,
    );
    await app.saveRecord(
      first.id,
      { note: 'target', explanation: 'target explanation', tags: [] },
      0,
    );
    const before = (await app.snapshot()).projects;
    for (const [sourceId, accountId, targetId] of [
      [first.id, two.id, second.id],
      [first.id, one.id, second.id],
      [staged.id, other.id, platform.id],
      [staged.id, one.id, platform.id],
      [first.id, one.id, mismatch.id],
      [first.id, one.id, first.id],
    ] as const) {
      await expect(
        app.claimProject(sourceId, accountId, targetId),
      ).rejects.toThrow('unconfirmed');
    }
    await expect(app.claimProject(staged.id, one.id, first.id)).rejects.toThrow(
      'conflict',
    );
    expect((await app.snapshot()).projects).toEqual(before);
  });
  it.each([null, '981'])(
    'preserves a known repository when its URL is listed with stable ID %s',
    async (incomingId) => {
      let refreshing = false;
      let incoming: PlatformRepository = {
        ...repo('github', '981'),
        stableId: incomingId,
      };
      let checks = 0;
      const github = adapter(
        'github',
        () => ({ platformUserId: '98', login: 'reused-url' }),
        async (_token, cursor) => {
          if (!refreshing)
            return { repositories: [repo('github', '980')], nextCursor: null };
          return cursor === '1'
            ? { repositories: [incoming], nextCursor: '2' }
            : {
                repositories: [repo('github', '982', 'owner', 'later')],
                nextCursor: null,
              };
        },
      );
      github.checkRepository = async () => {
        checks += 1;
        throw new PlatformAdapterError('invalid-response');
      };
      const app = application(adapters(github));
      const account = await app.connectAccount('github', 'fixture');
      const original = (await app.snapshot()).projects[0];
      if (!original) throw new Error('Expected original stable identity');
      const saved = await app.saveRecord(
        original.id,
        { note: 'keep old identity', explanation: '', tags: ['old'] },
        0,
      );
      refreshing = true;
      await app.syncAccount(account.id);
      await app.syncAccount(account.id);
      const snapshot = await app.snapshot();
      expect(snapshot.projects).toHaveLength(3);
      expect(
        snapshot.projects.find((project) => project.id === original.id),
      ).toMatchObject({
        repository: { stableId: '980' },
        availability: 'unknown',
        record: saved.record,
      });
      expect(snapshot.syncs[account.id]).toMatchObject({
        status: 'complete',
        incomplete: true,
      });
      expect(checks).toBe(0);
      const target = snapshot.projects.find(
        (project) => project.repository.stableId === incomingId,
      );
      if (!target) throw new Error('Expected separate API identity');
      if (incomingId !== null) {
        await expect(
          app.claimProject(original.id, account.id, target.id),
        ).rejects.toThrow('unconfirmed');
        expect((await app.snapshot()).projects).toEqual(snapshot.projects);
      } else {
        const merged = await app.claimProject(
          original.id,
          account.id,
          target.id,
        );
        expect(merged).toMatchObject({
          id: target.id,
          repository: { stableId: '980' },
          record: { note: 'keep old identity', tags: ['old'] },
        });
        incoming = repo('github', '980');
        await app.syncAccount(account.id);
        expect((await app.snapshot()).projects).toHaveLength(2);
        expect(
          (await app.snapshot()).projects.find(
            (project) => project.repository.stableId === '980',
          )?.id,
        ).toBe(target.id);
      }
    },
  );

  it('resumes a failed missing-repository check without refetching the list and preserves personal fields', async () => {
    let included = true;
    let failing = true;
    const calls: string[] = [];
    const github = adapter(
      'github',
      () => ({ platformUserId: '99', login: 'check-retry' }),
      async (_token, cursor) => {
        calls.push(cursor);
        return {
          repositories: included ? [repo('github', '990')] : [],
          nextCursor: null,
        };
      },
    );
    github.checkRepository = async () => {
      if (failing) throw new PlatformAdapterError('network');
      return { status: 'not-starred', repository: repo('github', '990') };
    };
    const app = application(adapters(github));
    const account = await app.connectAccount('github', 'fixture');
    const project = (await app.snapshot()).projects[0];
    if (!project) throw new Error('Expected original membership');
    const saved = await app.saveRecord(
      project.id,
      { note: 'survives failure', explanation: '', tags: [] },
      0,
    );
    included = false;
    await app.syncAccount(account.id);
    const failed = await app.snapshot();
    expect(failed.syncs[account.id]).toMatchObject({
      status: 'error',
      error: 'network',
      incomplete: true,
    });
    expect(failed.projects[0]).toMatchObject({
      starState: 'api-confirmed',
      availability: 'unknown',
      record: saved.record,
    });
    failing = false;
    await app.resumeIncompleteSyncs();
    expect(calls).toEqual(['1', '1']);
    expect((await app.snapshot()).projects[0]).toMatchObject({
      id: project.id,
      starState: 'not-starred',
      availability: 'available',
      record: saved.record,
    });
    expect((await app.snapshot()).syncs[account.id]).toMatchObject({
      status: 'complete',
      incomplete: false,
    });
    github.checkRepository = async (_token, repository) => ({
      status: 'starred',
      repository: { ...repository, starredAt: null },
    });
    await app.syncAccount(account.id);
    expect((await app.snapshot()).projects[0]).toMatchObject({
      id: project.id,
      starState: 'api-confirmed',
      availability: 'unknown',
      record: saved.record,
    });
    expect((await app.snapshot()).syncs[account.id]).toMatchObject({
      status: 'complete',
      incomplete: true,
    });
  });
  it.each([
    { error: 'network', firstStatus: 'not-starred' },
    { error: 'rate-limited', firstStatus: 'inaccessible' },
  ] as const)(
    'resumes remaining missing checks after $error without repeating the checked prefix',
    async ({ error, firstStatus }) => {
      let now = new Date('2026-12-01T00:00:00.000Z');
      let missing = false;
      let failing = true;
      const checks: string[] = [];
      const pages: string[] = [];
      const repositories = [
        repo('github', '1001', 'owner', 'one'),
        repo('github', '1002', 'owner', 'two'),
        repo('github', '1003', 'owner', 'three'),
      ];
      const github = adapter(
        'github',
        (token) => ({
          platformUserId: token === 'main' ? '100' : '101',
          login: token,
        }),
        async (token) => {
          pages.push(token);
          return {
            repositories: missing && token === 'main' ? [] : repositories,
            nextCursor: null,
          };
        },
      );
      github.checkRepository = async (_token, repository) => {
        checks.push(repository.stableId ?? 'unknown');
        if (checks.length === 3 && failing)
          throw new PlatformAdapterError(error);
        return checks.length === 1 && firstStatus === 'inaccessible'
          ? { status: 'inaccessible', repository: null }
          : {
              status: 'not-starred',
              repository: { ...repository, starredAt: null },
            };
      };
      const name = crypto.randomUUID();
      const first = application(adapters(github), name, {
        clock: { now: () => now },
      });
      const account = await first.connectAccount('github', 'main');
      const other = await first.connectAccount('github', 'other');
      const before = await first.snapshot();
      const project = before.projects.find(
        (item) =>
          item.scope.kind === 'platform-account' &&
          item.scope.accountId === account.id &&
          item.repository.stableId === '1001',
      );
      if (!project) throw new Error('Expected original membership');
      const saved = await first.saveRecord(
        project.id,
        {
          note: 'keep prefix note',
          explanation: 'keep explanation',
          tags: ['personal'],
        },
        0,
      );
      const otherProjects = before.projects.filter(
        (item) =>
          item.scope.kind === 'platform-account' &&
          item.scope.accountId === other.id,
      );
      missing = true;
      now = new Date('2026-12-01T00:01:00.000Z');
      await first.syncAccount(account.id);
      expect(new Set(checks)).toEqual(new Set(['1001', '1002', '1003']));
      const failedChecks = [...checks];
      expect((await first.snapshot()).syncs[account.id]).toMatchObject({
        status: 'error',
        error,
        incomplete: true,
        lastSuccessfulAt: '2026-12-01T00:00:00.000Z',
      });
      await first.close();
      failing = false;
      now = new Date('2026-12-01T00:02:00.000Z');
      const recovered = application(adapters(github), name, {
        clock: { now: () => now },
      });
      await recovered.resumeIncompleteSyncs();
      const after = await recovered.snapshot();
      expect(checks).toEqual([...failedChecks, failedChecks[2]]);
      expect(pages).toEqual(['main', 'other', 'main']);
      expect(
        after.projects.find((item) => item.id === project.id)?.record,
      ).toEqual(saved.record);
      expect(
        after.projects.filter(
          (item) =>
            item.scope.kind === 'platform-account' &&
            item.scope.accountId === other.id,
        ),
      ).toEqual(otherProjects);
      expect(after.syncs[account.id]).toMatchObject({
        status: 'complete',
        incomplete: firstStatus === 'inaccessible',
        lastSuccessfulAt:
          firstStatus === 'inaccessible'
            ? '2026-12-01T00:00:00.000Z'
            : '2026-12-01T00:02:00.000Z',
      });
      await recovered.syncAccount(account.id);
      expect(checks.slice(4)).toHaveLength(3);
      expect(new Set(checks.slice(4))).toEqual(
        new Set(['1001', '1002', '1003']),
      );
      expect(pages).toEqual(['main', 'other', 'main', 'main']);
    },
  );

  it.each([
    { owner: 'owner', name: 'renamed' },
    { owner: 'transferred', name: 'project' },
  ])(
    'updates a cancelled historical record after a move to $owner/$name without losing personal content',
    async ({ owner, name }) => {
      let included = true;
      let canonical = repo('github', '1050');
      const github = adapter(
        'github',
        () => ({ platformUserId: '105', login: 'history' }),
        async () => ({
          repositories: included ? [canonical] : [],
          nextCursor: null,
        }),
      );
      github.checkRepository = async () => ({
        status: 'not-starred',
        repository: { ...canonical, starredAt: null },
      });
      const app = application(adapters(github));
      const account = await app.connectAccount('github', 'fixture');
      const original = (await app.snapshot()).projects[0];
      if (!original) throw new Error('Expected original repository');
      const saved = await app.saveRecord(
        original.id,
        {
          note: 'retain note',
          explanation: 'retain explanation',
          tags: ['personal'],
        },
        0,
      );
      included = false;
      await app.syncAccount(account.id);
      expect((await app.snapshot()).projects[0]?.starState).toBe('not-starred');
      canonical = repo('github', '1050', owner, name);
      await app.syncAccount(account.id);
      expect((await app.snapshot()).projects).toHaveLength(1);
      expect((await app.snapshot()).projects[0]).toMatchObject({
        id: original.id,
        starState: 'not-starred',
        availability: 'available',
        starredAt: original.starredAt,
        record: saved.record,
        repository: {
          stableId: '1050',
          owner,
          name,
          url: canonical.url,
          previousUrls: [original.repository.url],
        },
      });
    },
  );
  it('resumes a scheduled missing-check retry but starts a fresh list for the next completed cycle', async () => {
    let now = new Date('2026-12-01T00:00:00.000Z');
    let missing = false;
    let failing = true;
    let pages = 0;
    const checks: string[] = [];
    const repositories = [
      repo('github', '1061', 'owner', 'one'),
      repo('github', '1062', 'owner', 'two'),
    ];
    const github = adapter(
      'github',
      () => ({ platformUserId: '106', login: 'scheduled-retry' }),
      async () => {
        pages += 1;
        return { repositories: missing ? [] : repositories, nextCursor: null };
      },
    );
    github.checkRepository = async (_token, repository) => {
      checks.push(repository.stableId ?? 'unknown');
      if (checks.length === 2 && failing)
        throw new PlatformAdapterError('rate-limited');
      return {
        status: 'not-starred',
        repository: { ...repository, starredAt: null },
      };
    };
    const app = application(adapters(github), crypto.randomUUID(), {
      clock: { now: () => now },
    });
    const account = await app.connectAccount('github', 'fixture');
    missing = true;
    await app.syncAccount(account.id);
    expect((await app.snapshot()).syncs[account.id]).toMatchObject({
      status: 'error',
      error: 'rate-limited',
    });
    const interrupted = [...checks];
    await app.setSyncSchedule({ enabled: true, intervalMinutes: 1 });
    now = new Date('2026-12-01T00:01:00.000Z');
    failing = false;
    await app.runScheduledSyncs();
    expect(pages).toBe(2);
    expect(checks).toEqual([...interrupted, interrupted[1]]);
    expect((await app.snapshot()).syncs[account.id]).toMatchObject({
      status: 'complete',
      incomplete: false,
      lastSuccessfulAt: '2026-12-01T00:01:00.000Z',
    });
    now = new Date('2026-12-01T00:02:00.000Z');
    await app.runScheduledSyncs();
    expect(pages).toBe(3);
    expect(new Set(checks.slice(3))).toEqual(new Set(['1061', '1062']));
  });
});
