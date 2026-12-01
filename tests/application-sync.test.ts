import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { createApplication } from '../src/application/application';
import { PlatformAdapterError } from '../src/application/platform-sync';
import type {
  ApplicationDependencies,
  CredentialStore,
  PlatformAdapter,
  PlatformRepository,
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
      expect(calls).toEqual(['1', '1', '2', '2']);
      expect(completed.syncs[account.id]).toMatchObject({
        status: 'complete',
        readCount: 1,
        incomplete: false,
      });
      expect(
        completed.projects.find(
          (project) => project.repository.stableId === '511',
        )?.starState,
      ).toBe('not-starred');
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
    await expect(app.syncAccount(account.id)).rejects.toThrow('conflict');
    newPage.resolve({
      repositories: [repo('github', '531', 'owner', 'replacement')],
      nextCursor: null,
    });
    expect((await reconnecting).id).toBe(account.id);
    await app.syncAccount(account.id);
    const snapshot = await app.snapshot();
    expect(snapshot.syncs[account.id]).toMatchObject({
      status: 'complete',
      readCount: 1,
      error: null,
      incomplete: false,
    });
    expect(
      snapshot.projects.find((project) => project.repository.stableId === '530')
        ?.starState,
    ).toBe('not-starred');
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
      const first = application(adapters(github), name);
      const account = await first.connectAccount('github', 'fixture');
      waiting = true;
      const stale = first.syncAccount(account.id);
      await entered.promise;
      const second = application(adapters(github), name);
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
        (await second.snapshot()).projects.map(
          (project) => project.repository.stableId,
        ),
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
});
