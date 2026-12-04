/// <reference lib="es2024.promise" />
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSnapshot, PlatformAccount } from '../src/application/types';
import type { RpcResult } from '../src/runtime/messages';

type Receiver = (
  message: unknown,
  sender: chrome.runtime.MessageSender,
  respond: (response: RpcResult<unknown>) => void,
) => boolean;

const extensionId = 'fixture-extension';
const sender = {
  id: extensionId,
  url: `chrome-extension://${extensionId}/manager.html`,
};

async function boot() {
  vi.resetModules();
  let receiver: Receiver | undefined;
  let onAlarm: ((alarm: chrome.alarms.Alarm) => void) | undefined;
  const alarms = new Map<string, chrome.alarms.Alarm>();
  const storage = new Map<string, unknown>();
  let apiAllowed = true;
  const noListener = { addListener() {} };
  vi.stubGlobal('chrome', {
    runtime: {
      id: extensionId,
      getURL: (path: string) => `chrome-extension://${extensionId}/${path}`,
      sendMessage: async () => undefined,
      onMessage: {
        addListener: (listener: Receiver) => {
          receiver = listener;
        },
      },
      onStartup: noListener,
      onInstalled: noListener,
    },
    storage: {
      local: {
        setAccessLevel: async () => undefined,
        get: async (key: string) => ({ [key]: storage.get(key) }),
        set: async (values: Record<string, unknown>) => {
          for (const [key, value] of Object.entries(values))
            storage.set(key, value);
        },
        remove: async (key: string) => {
          storage.delete(key);
        },
      },
      session: { remove: async () => undefined },
    },
    permissions: {
      contains: async ({ origins }: { origins: string[] }) =>
        origins.every(
          (origin) =>
            origin === 'https://github.com/*' ||
            (apiAllowed && origin === 'https://api.github.com/*'),
        ),
      onAdded: noListener,
      onRemoved: noListener,
    },
    scripting: { getRegisteredContentScripts: async () => [] },
    tabs: { onRemoved: noListener, query: async () => [] },
    alarms: {
      get: async (name: string) => alarms.get(name),
      create: async (name: string, info: chrome.alarms.AlarmCreateInfo) => {
        alarms.set(name, {
          name,
          scheduledTime: info.when ?? Date.now(),
          periodInMinutes: info.periodInMinutes,
        });
      },
      clear: async (name: string) => alarms.delete(name),
      onAlarm: {
        addListener: (listener: (alarm: chrome.alarms.Alarm) => void) => {
          onAlarm = listener;
        },
      },
    },
  });
  // A fresh import exercises service-worker startup against retained IndexedDB.
  await import('../src/entrypoints/background');
  async function rpc<T>(
    message: object,
    source: chrome.runtime.MessageSender = sender,
  ): Promise<RpcResult<T>> {
    if (!receiver) throw new Error('Missing runtime receiver');
    const { promise, resolve } = Promise.withResolvers<RpcResult<T>>();
    receiver({ channel: 'star-manager', ...message }, source, (response) =>
      resolve(response as RpcResult<T>),
    );
    return promise;
  }
  async function snapshot() {
    const response = await rpc<AppSnapshot>({ type: 'snapshot' });
    if (!response.ok) throw new Error(response.code);
    return response.value;
  }
  await snapshot();
  return {
    rpc,
    snapshot,
    alarms,
    revokeApi() {
      apiAllowed = false;
    },
    fireAlarm() {
      const alarm = alarms.get('star-manager-sync');
      if (!alarm || !onAlarm) throw new Error('Missing scheduled alarm');
      alarms.delete(alarm.name);
      onAlarm(alarm);
    },
  };
}

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime('2026-12-02T00:00:00.000Z');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('extension runtime lifecycle boundary', () => {
  it('keeps snapshots local, persists opt-in scheduling and recreates a lost alarm after worker restart', async () => {
    const fetcher = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetcher);
    const first = await boot();
    expect((await first.snapshot()).syncSchedule).toEqual({
      enabled: false,
      intervalMinutes: 30,
      nextRunAt: null,
      lastRunAt: null,
    });
    expect(first.alarms.size).toBe(0);
    expect(
      await first.rpc({
        type: 'set-sync-schedule',
        schedule: { enabled: true, intervalMinutes: 7 },
      }),
    ).toEqual({ ok: true, value: null });
    expect(first.alarms.get('star-manager-sync')?.scheduledTime).toBe(
      Date.parse('2026-12-02T00:07:00.000Z'),
    );
    const restarted = await boot();
    await vi.waitFor(() =>
      expect(restarted.alarms.get('star-manager-sync')?.scheduledTime).toBe(
        Date.parse('2026-12-02T00:07:00.000Z'),
      ),
    );
    expect((await restarted.snapshot()).syncSchedule.intervalMinutes).toBe(7);
    expect(
      await restarted.rpc({
        type: 'set-sync-schedule',
        schedule: { enabled: false, intervalMinutes: 7 },
      }),
    ).toEqual({ ok: true, value: null });
    expect(restarted.alarms.size).toBe(0);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('returns exact local search results only to extension pages and visibly rejects unsupported queries', async () => {
    const fetcher = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetcher);
    const runtime = await boot();
    const created = await runtime.rpc<{ projectId: string }>({
      type: 'add-project',
      url: 'https://github.com/local/search-fixture',
    });
    if (!created.ok) throw new Error(created.code);
    await runtime.rpc({
      type: 'save-record',
      projectId: created.value.projectId,
      fields: { note: 'offline marker', explanation: '', tags: ['exact'] },
      expectedRevision: 0,
    });
    expect(
      await runtime.rpc({
        type: 'search',
        query: { text: 'offline', tags: ['exact'], starState: 'unconfirmed' },
      }),
    ).toMatchObject({
      ok: true,
      value: {
        projectIds: [created.value.projectId],
        total: 1,
        query: { text: 'offline', starState: 'unconfirmed', tags: ['exact'] },
        completeness: { incomplete: true },
      },
    });
    expect(
      await runtime.rpc({ type: 'search', query: { fields: ['readme'] } }),
    ).toEqual({ ok: false, code: 'invalid' });
    expect(
      await runtime.rpc({ type: 'search', query: { semantic: true } }),
    ).toEqual({ ok: false, code: 'invalid' });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('rejects account data and background scheduling requests from content scripts', async () => {
    const runtime = await boot();
    const page = {
      id: extensionId,
      url: 'https://github.com/owner/project',
      frameId: 0,
      tab: {
        id: 1,
        index: 0,
        pinned: false,
        highlighted: false,
        windowId: 1,
        active: true,
        incognito: false,
        selected: true,
        discarded: false,
        frozen: false,
        autoDiscardable: true,
        groupId: -1,
      },
    };
    for (const message of [
      { type: 'snapshot' },
      { type: 'search', query: {} },
      { type: 'sync-on-open' },
      { type: 'set-sync-schedule', schedule: { enabled: true } },
    ])
      expect(await runtime.rpc(message, page)).toEqual({
        ok: false,
        code: 'forbidden',
      });
    expect((await runtime.snapshot()).syncSchedule.enabled).toBe(false);
  });

  it('returns local popup snapshots while manager-triggered sync is awaiting the platform', async () => {
    const pending = Promise.withResolvers<Response>();
    let hold = false;
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      if (hold) return pending.promise;
      return new Response(
        JSON.stringify(
          String(input).endsWith('/user')
            ? { id: 18, login: 'nonblocking' }
            : [
                {
                  starred_at: null,
                  repo: {
                    id: 124,
                    owner: { login: 'owner' },
                    name: 'cached',
                    description: null,
                    topics: [],
                    updated_at: null,
                  },
                },
              ],
        ),
      );
    });
    vi.stubGlobal('fetch', fetcher);
    const runtime = await boot();
    const connected = await runtime.rpc<PlatformAccount>({
      type: 'connect-account',
      platform: 'github',
      token: 'local-test-token',
    });
    if (!connected.ok) throw new Error(connected.code);
    hold = true;
    expect(await runtime.rpc({ type: 'sync-on-open' })).toEqual({
      ok: true,
      value: null,
    });
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(3));
    const popup = await runtime.rpc<AppSnapshot>(
      { type: 'snapshot' },
      { id: extensionId, url: `chrome-extension://${extensionId}/popup.html` },
    );
    if (!popup.ok) throw new Error(popup.code);
    expect(popup.value.projects[0]?.repository.name).toBe('cached');
    expect(popup.value.syncs[connected.value.id]?.status).toBe('syncing');
    pending.resolve(
      new Response(
        JSON.stringify([
          {
            starred_at: null,
            repo: {
              id: 124,
              owner: { login: 'owner' },
              name: 'cached',
              description: null,
              topics: [],
              updated_at: null,
            },
          },
        ]),
      ),
    );
    await vi.waitFor(async () =>
      expect((await runtime.snapshot()).syncs[connected.value.id]?.status).toBe(
        'complete',
      ),
    );
  });

  it('re-arms a renewed recovery lease before waiting for ongoing missing-repository checks', async () => {
    const firstEntered = Promise.withResolvers<void>();
    const secondEntered = Promise.withResolvers<void>();
    const firstResponse = Promise.withResolvers<void>();
    const secondResponse = Promise.withResolvers<void>();
    const repositories = [
      {
        id: 125,
        owner: { login: 'owner' },
        name: 'first',
        description: null,
        topics: [],
        updated_at: null,
      },
      {
        id: 126,
        owner: { login: 'owner' },
        name: 'second',
        description: null,
        topics: [],
        updated_at: null,
      },
    ];
    let missing = false;
    let firstHeld: number | null = null;
    let secondHeld: number | null = null;
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const path = new URL(String(input)).pathname;
      if (path === '/user') return Response.json({ id: 19, login: 'recovery' });
      if (path === '/user/starred')
        return Response.json(
          missing
            ? []
            : repositories.map((repo) => ({ repo, starred_at: null })),
        );
      if (path.startsWith('/user/starred/'))
        return new Response(null, { status: 404 });
      const repository = repositories.find(
        (repo) =>
          path === `/repos/owner/${repo.name}` ||
          path === `/repositories/${repo.id}`,
      );
      if (!repository) throw new Error(`Unexpected fixture path: ${path}`);
      if (firstHeld === null) {
        firstHeld = repository.id;
        firstEntered.resolve();
        await firstResponse.promise;
      } else if (repository.id !== firstHeld && secondHeld === null) {
        secondHeld = repository.id;
        secondEntered.resolve();
        await secondResponse.promise;
      }
      return Response.json(repository);
    });
    vi.stubGlobal('fetch', fetcher);
    const runtime = await boot();
    const connected = await runtime.rpc<PlatformAccount>({
      type: 'connect-account',
      platform: 'github',
      token: 'recovery-fixture-token',
    });
    if (!connected.ok) throw new Error(connected.code);
    missing = true;
    const syncing = runtime.rpc({
      type: 'sync-account',
      accountId: connected.value.id,
    });
    try {
      await firstEntered.promise;
      await vi.waitFor(() =>
        expect(runtime.alarms.get('star-manager-sync')?.scheduledTime).toBe(
          Date.parse('2026-12-02T00:05:00.000Z'),
        ),
      );
      vi.setSystemTime('2026-12-02T00:04:00.000Z');
      firstResponse.resolve();
      await secondEntered.promise;
      expect(
        (await runtime.snapshot()).syncs[connected.value.id]?.leaseUntil,
      ).toBe('2026-12-02T00:09:00.000Z');
      vi.setSystemTime('2026-12-02T00:05:00.000Z');
      runtime.fireAlarm();
      await vi.waitFor(() =>
        expect(runtime.alarms.get('star-manager-sync')?.scheduledTime).toBe(
          Date.parse('2026-12-02T00:09:00.000Z'),
        ),
      );
      expect((await runtime.snapshot()).syncs[connected.value.id]?.status).toBe(
        'syncing',
      );
      expect((await runtime.snapshot()).syncSchedule.enabled).toBe(false);
    } finally {
      firstResponse.resolve();
      secondResponse.resolve();
      await syncing;
    }
    await vi.waitFor(() => expect(runtime.alarms.size).toBe(0));
    expect(
      (await runtime.snapshot()).projects.map((project) => project.starState),
    ).toEqual(['not-starred', 'not-starred']);
  });

  it('stops automatic API requests after host permission is revoked while retaining saved projects', async () => {
    const fetcher = vi.fn<typeof fetch>(
      async (input) =>
        new Response(
          JSON.stringify(
            String(input).endsWith('/user')
              ? { id: 17, login: 'fixture' }
              : [
                  {
                    starred_at: null,
                    repo: {
                      id: 123,
                      owner: { login: 'owner' },
                      name: 'project',
                      description: null,
                      topics: [],
                      updated_at: null,
                    },
                  },
                ],
          ),
        ),
    );
    vi.stubGlobal('fetch', fetcher);
    const runtime = await boot();
    const token = 'fixture-token';
    const connected = await runtime.rpc<PlatformAccount>({
      type: 'connect-account',
      platform: 'github',
      token,
    });
    if (!connected.ok) throw new Error(connected.code);
    const account = connected.value;
    const before = await runtime.snapshot();
    expect(before.projects).toHaveLength(1);
    const calls = fetcher.mock.calls.length;
    runtime.revokeApi();
    await runtime.rpc({
      type: 'set-sync-schedule',
      schedule: { enabled: true },
    });
    vi.setSystemTime('2026-12-02T00:30:00.000Z');
    runtime.fireAlarm();
    await vi.waitFor(async () =>
      expect((await runtime.snapshot()).syncs[account.id]).toMatchObject({
        status: 'error',
        error: 'permission',
      }),
    );
    expect(fetcher).toHaveBeenCalledTimes(calls);
    expect((await runtime.snapshot()).projects).toEqual(before.projects);
    expect(JSON.stringify(await runtime.snapshot())).not.toContain(token);
  });
});

it('limits AI requests and local history to the dedicated top-level extension page', async () => {
  const background = await boot();
  const ai = {
    id: extensionId,
    url: `chrome-extension://${extensionId}/ai.html`,
    frameId: 0,
  };
  const sources = [
    sender,
    { ...ai, id: 'another-extension' },
    { ...ai, frameId: 9 },
    { ...ai, url: 'https://github.com/owner/repo' },
  ];
  for (const source of sources) {
    for (const type of ['ai-conversations', 'ai-candidates']) {
      expect(await background.rpc({ type }, source)).toEqual({
        ok: false,
        code: 'forbidden',
      });
    }
  }
  expect(
    await background.rpc(
      {
        type: 'set-preferences',
        preferences: (await background.snapshot()).preferences,
      },
      ai,
    ),
  ).toEqual({ ok: false, code: 'forbidden' });
  expect(await background.rpc({ type: 'snapshot' }, ai)).toEqual({
    ok: false,
    code: 'forbidden',
  });
  expect(
    await background.rpc(
      { type: 'ai-conversations', query: 'ignored field' },
      ai,
    ),
  ).toEqual({ ok: false, code: 'invalid' });
  expect(await background.rpc({ type: 'ai-conversations' }, ai)).toEqual({
    ok: true,
    value: [],
  });
  expect(
    await background.rpc(
      { type: 'ai-candidates' },
      { ...ai, url: `${ai.url}?candidates` },
    ),
  ).toEqual({
    ok: true,
    value: {
      rows: [],
      accounts: [],
      verificationAvailable: { github: true, gitee: false },
    },
  });
});
