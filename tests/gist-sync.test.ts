import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { decryptBackupPayload } from '../src/application/gist-crypto';
import {
  createApplication,
  type ApplicationDependencies,
} from '../src/application/application';
import type { BackupScopeSelection } from '../src/application/types';
import { createGistBackupService } from '../src/platform/gist-backup';
import { pixelPng } from './fixtures/pixel-png';

const password = 'independent backup password';
const scopes: BackupScopeSelection[] = [
  { platform: 'github', kind: 'pending-account', login: 'alice' },
];
const target = 'shared-secret';
const anotherTarget = 'other-secret';
const url = 'https://github.com/owner/project';

function cloudFixture() {
  const files = new Map<string, string>();
  let now = 0;
  let writes = 0;
  let patchGate:
    | { remaining: number; reached: () => void; release: Promise<void> }
    | undefined;
  let offline = false;
  let limitWrites = false;
  let exists = false;
  let lostReply = false;
  let staleRead: Map<string, string> | undefined;
  const clock = { now: () => new Date(Date.UTC(2026, 10, 1) + now) };
  const otherFiles = new Map<string, string>();
  const gist = (id: string, entries: Map<string, string>) => ({
    id,
    public: false,
    description: 'fixture',
    updated_at: clock.now().toISOString(),
    owner: { id: 42, login: 'owner' },
    files: Object.fromEntries(
      [...entries].map(([name, content]) => [name, { content }]),
    ),
  });
  const fetcher: typeof fetch = async (input, init) => {
    const path = new URL(String(input)).pathname;
    const method = init?.method ?? 'GET';
    if (offline) throw new TypeError('fixture offline');
    if (path === '/user') return Response.json({ id: 42, login: 'owner' });
    const id = path === `/gists/${anotherTarget}` ? anotherTarget : target;
    const entries = id === target ? files : otherFiles;
    if (method === 'DELETE') {
      exists = false;
      files.clear();
      return new Response(null, { status: 204 });
    }
    if (method === 'POST') exists = true;
    if (id === target && !exists) return Response.json({}, { status: 404 });
    if (id === target && method === 'GET' && staleRead) {
      const entries = staleRead;
      staleRead = undefined;
      return Response.json(gist(id, entries));
    }
    if (method === 'POST' || method === 'PATCH') {
      if (method === 'PATCH' && limitWrites)
        return Response.json({}, { status: 429 });
      const gate = patchGate;
      if (gate && method === 'PATCH') {
        if (--gate.remaining === 0) gate.reached();
        await gate.release;
      }
      init?.signal?.throwIfAborted();
      if (id === target && !exists) return Response.json({}, { status: 404 });
      const body = JSON.parse(String(init?.body)) as {
        files: Record<string, { content: string } | null>;
      };
      for (const [name, file] of Object.entries(body.files)) {
        if (file) entries.set(name, file.content);
        else entries.delete(name);
      }
      writes++;
      if (method === 'PATCH' && lostReply) {
        lostReply = false;
        throw new TypeError('fixture response lost after remote commit');
      }
    }
    return Response.json(gist(id, entries), {
      status: method === 'POST' ? 201 : 200,
    });
  };
  async function device(
    seed = false,
    dependencies: ApplicationDependencies = {},
  ) {
    const name = crypto.randomUUID();
    let settings: unknown;
    let unlock: { gistId: string; password: string } | null = null;
    const service = createGistBackupService(fetcher, {
      async get() {
        return settings;
      },
      async set(value) {
        settings = structuredClone(value);
      },
    });
    const open = () =>
      createApplication(name, {
        ...dependencies,
        clock,
        gistBackup: service,
        gistSyncUnlock: {
          async get() {
            return unlock;
          },
          async set(value) {
            unlock = value;
          },
        },
      });
    const app = open();
    await app.authorizeGistBackup('fixture-token');
    if (seed) {
      await app.observe(
        {
          url,
          stableId: '7',
          viewerLogin: 'alice',
          platformDescription: 'Platform description',
          starred: true,
        },
        'unused',
      );
      await app.saveGistBackup(scopes, password, true, true, null);
    } else {
      await app.selectGist(target);
    }
    return { app, open, forgetPassword: () => (unlock = null) };
  }
  return {
    device,
    files,
    otherFiles,
    writes: () => writes,
    advance: (ms: number) => (now += ms),
    holdPatches(count: number) {
      const reached = Promise.withResolvers<void>();
      const waiting = Promise.withResolvers<void>();
      patchGate = {
        remaining: count,
        reached: reached.resolve,
        release: waiting.promise,
      };
      return {
        reached: reached.promise,
        release() {
          patchGate = undefined;
          waiting.resolve();
        },
      };
    },
    setOffline(value: boolean) {
      offline = value;
    },
    setRateLimit(value: boolean) {
      limitWrites = value;
    },
    returnStaleSnapshotOnce(snapshot: Map<string, string>) {
      staleRead = snapshot;
    },
    loseNextReply() {
      lostReply = true;
    },
  };
}

type App = Awaited<
  ReturnType<ReturnType<typeof cloudFixture>['device']>
>['app'];

async function edit(app: App, fields: { note?: string; explanation?: string }) {
  const project = (await app.snapshot()).projects.find(
    (item) => item.repository.url === url,
  );
  if (!project) throw new Error('Missing fixture project');
  const { note, explanation, tags, revision } = project.record;
  return app.saveRecord(
    project.id,
    { note, explanation, tags, ...fields },
    revision,
  );
}

describe('encrypted Gist automatic sync', () => {
  it('queues Gist sync only when an AI preview writes a personal record', async () => {
    const cloud = cloudFixture();
    const { app } = await cloud.device(true, {
      ai: {
        canAccess: async () => true,
        requestText: async () => ({
          name: 'propose_record',
          input: { note: 'New local note' },
        }),
      },
    });
    await app.configureGistSync(target, scopes, true);
    await app.unlockGistSync(target, password);
    await app.runGistSync(true);
    expect((await app.getGistSyncStatus()).pending).toBe(false);
    const profile = await app.aiChat.saveProfile({
      name: 'Fixture model',
      protocol: 'openai-chat',
      endpoint: 'https://model.example.test/api',
      model: 'fixture',
      streaming: false,
      allowInsecureHttp: false,
      credential: { action: 'keep' },
    });
    const project = (await app.snapshot()).projects[0];
    if (!project) throw new Error('Missing fixture project');
    for (const decision of ['dismiss', 'apply'] as const) {
      const turnId = crypto.randomUUID();
      await expect(
        app.aiChat.send({
          conversationId: null,
          turnId,
          message: 'Suggest a note',
          profileId: profile.id,
          profileRevision: profile.revision,
          action: { kind: 'suggest', projectId: project.id },
        }),
      ).resolves.toMatchObject({ status: 'succeeded' });
      expect((await app.getGistSyncStatus()).pending).toBe(false);
      await app.aiChat.resolveSuggestion({
        conversationId: turnId,
        turnId,
        revision: project.record.revision,
        contextRevision: null,
        decision,
      });
      expect((await app.getGistSyncStatus()).pending).toBe(
        decision === 'apply',
      );
    }
    await app.close();
  });

  it('keeps edits while locked and across reopen, then debounces writes before recoverable upload', async () => {
    const cloud = cloudFixture();
    const { app, open } = await cloud.device(true);
    await app.configureGistSync(target, scopes, true);
    expect(await app.getGistSyncStatus()).toMatchObject({ state: 'locked' });
    await edit(app, { note: 'offline edit' });
    await edit(app, { explanation: 'second local edit' });
    await app.close();

    const reopened = open();
    expect(await reopened.getGistSyncStatus()).toMatchObject({
      state: 'locked',
      pending: true,
    });
    await reopened.runGistSync();
    expect(cloud.writes()).toBe(1);
    await reopened.unlockGistSync(target, password);
    await reopened.runGistSync();
    expect(cloud.writes()).toBe(1);
    cloud.advance(3_000);
    await reopened.runGistSync();
    expect(await reopened.getGistSyncStatus()).toMatchObject({
      state: 'success',
      pending: false,
    });
    expect(cloud.writes()).toBe(2);
    const { app: reader } = await cloud.device();
    const { document } = await reader.restoreGistBackup(
      target,
      password,
      false,
      'use-import',
    );
    expect(document.projects[0]?.record).toMatchObject({
      note: 'offline edit',
      explanation: 'second local edit',
    });
    expect([...cloud.files.values()].join('')).not.toMatch(
      /offline edit|second local edit|alice|Platform description/,
    );
  });

  it('merges nonoverlapping fields after two devices write from the same snapshot', async () => {
    const cloud = cloudFixture();
    const a = (await cloud.device(true)).app;
    const b = (await cloud.device()).app;
    await enroll(a, b);
    await edit(a, { note: 'written on A' });
    await edit(b, { explanation: 'written offline on B' });
    const held = cloud.holdPatches(2);
    const writes = Promise.all([a.runGistSync(true), b.runGistSync(true)]);
    await expectPatch(held.reached, writes, a);
    expect(await a.getGistSyncStatus()).toMatchObject({ state: 'syncing' });
    held.release();
    await writes;
    expect(cloud.files.size).toBe(4);
    const reader = (await cloud.device()).app;
    const { document } = await reader.restoreGistBackup(
      target,
      password,
      false,
      'use-import',
    );
    await reader.importBackup(document, 'use-import');
    await expectRecord(reader, {
      note: 'written on A',
      explanation: 'written offline on B',
    });
    await Promise.all([a.runGistSync(true), b.runGistSync(true)]);
    await expectRecord(a, {
      note: 'written on A',
      explanation: 'written offline on B',
    });
    await expectRecord(b, {
      note: 'written on A',
      explanation: 'written offline on B',
    });
  });

  it('keeps both same-field branches, syncing other fields until a confirmed choice converges', async () => {
    const cloud = cloudFixture();
    const a = (await cloud.device(true)).app;
    const b = (await cloud.device()).app;
    await enroll(a, b);
    await edit(a, { note: 'choose local' });
    await edit(b, { note: 'other version', explanation: 'independent edit' });
    await a.runGistSync(true);
    await b.runGistSync(true);
    await a.runGistSync(true);
    await expectRecord(a, {
      note: 'choose local',
      explanation: 'independent edit',
    });
    await expectRecord(b, {
      note: 'other version',
      explanation: 'independent edit',
    });
    expect(await a.getGistSyncStatus()).toMatchObject({ conflictCount: 1 });
    const [conflict] = await b.getGistSyncConflicts();
    expect(conflict?.versions.map((version) => version.value)).toEqual(
      expect.arrayContaining(['choose local', 'other version']),
    );
    const selected = conflict?.versions.find(
      (version) => version.value === 'choose local',
    );
    if (!conflict || !selected) throw new Error('Missing comparison');
    expect(conflict.localVersion).not.toBe(selected.id);
    const unresolvedSnapshot = new Map(cloud.files);
    await b.resolveGistSyncConflict({ id: conflict.id, version: selected.id });
    await expect(
      b.resolveGistSyncConflict({ id: conflict.id, version: selected.id }),
    ).rejects.toMatchObject({ code: 'conflict' });
    await b.runGistSync(true);
    await a.runGistSync(true);
    await b.runGistSync(true);
    await expectRecord(a, {
      note: 'choose local',
      explanation: 'independent edit',
    });
    await expectRecord(b, {
      note: 'choose local',
      explanation: 'independent edit',
    });
    expect(await a.getGistSyncConflicts()).toEqual([]);
    expect(await b.getGistSyncConflicts()).toEqual([]);
    cloud.returnStaleSnapshotOnce(unresolvedSnapshot);
    await a.runGistSync(true);
    await expectRecord(a, { note: 'choose local' });
    expect(await a.getGistSyncConflicts()).toEqual([]);
    const recovery = await b.restoreGistBackup(
      target,
      password,
      false,
      'use-import',
    );
    expect(recovery.syncConflictCount).toBe(0);
    expect(recovery.document.projects[0]?.record).toMatchObject({
      note: 'choose local',
    });
  });

  it('retains pending versions across offline, rate-limited and acknowledged-but-lost replies', async () => {
    const cloud = cloudFixture();
    const device = await cloud.device(true);
    await enroll(device.app);
    await edit(device.app, { note: 'must survive' });
    cloud.setOffline(true);
    cloud.advance(3_000);
    await device.app.runGistSync();
    expect(await device.app.getGistSyncStatus()).toMatchObject({
      state: 'failed',
      error: 'network',
      pending: true,
    });
    await expectRecord(device.app, { note: 'must survive' });
    await device.app.close();
    device.forgetPassword();
    const app = device.open();
    expect(await app.getGistSyncStatus()).toMatchObject({
      state: 'locked',
      pending: true,
    });
    cloud.setOffline(false);
    cloud.setRateLimit(true);
    await app.unlockGistSync(target, password);
    await app.runGistSync();
    expect(await app.getGistSyncStatus()).toMatchObject({
      state: 'failed',
      error: 'rate-limited',
      pending: true,
    });
    cloud.setRateLimit(false);
    await app.runGistSync();
    expect(cloud.writes()).toBe(1);
    cloud.advance(5 * 60_000);
    cloud.loseNextReply();
    await app.runGistSync();
    expect(await app.getGistSyncStatus()).toMatchObject({
      state: 'failed',
      pending: true,
    });
    expect(cloud.writes()).toBe(2);
    cloud.advance(60_000);
    await app.runGistSync();
    expect(await app.getGistSyncStatus()).toMatchObject({
      state: 'success',
      pending: false,
    });
    expect(cloud.writes()).toBe(2);
    expect(
      (await app.restoreGistBackup(target, password, false, 'use-import'))
        .document.projects[0]?.record.note,
    ).toBe('must survive');
  });

  it('records a clear made before the first unlock or remote read', async () => {
    const cloud = cloudFixture();
    const { app } = await cloud.device(true);
    const saved = await edit(app, { note: 'baseline note' });
    await app.saveGistBackup(scopes, password, true, false, target);
    await app.configureGistSync(target, scopes, true);
    await app.clearRecord(saved.id, saved.record.revision);
    await app.unlockGistSync(target, password);
    await app.runGistSync(true);
    await expectRecord(app, { note: '' });
    const reader = (await cloud.device()).app;
    expect(
      (await reader.restoreGistBackup(target, password, false, 'use-import'))
        .document.projects[0]?.record.note,
    ).toBe('');
  });

  it('preserves versioned clears on a stale device and does not recreate a deleted cloud target', async () => {
    const cloud = cloudFixture();
    const a = (await cloud.device(true)).app;
    const b = (await cloud.device()).app;
    await enroll(a, b);
    await edit(a, { note: 'to clear' });
    await a.runGistSync(true);
    await b.runGistSync(true);
    const project = await expectRecord(a, { note: 'to clear' });
    if (!project) throw new Error('Missing project');
    await a.clearRecord(project.id, project.record.revision);
    await a.runGistSync(true);
    await edit(b, { explanation: 'while offline' });
    await b.runGistSync(true);
    await expectRecord(b, { note: '', explanation: 'while offline' });
    const reader = (await cloud.device()).app;
    const recovered = await reader.restoreGistBackup(
      target,
      password,
      false,
      'use-import',
    );
    expect(recovered.document.projects[0]?.record).toMatchObject({
      note: '',
      explanation: 'while offline',
    });
    await a.deleteGistBackup(target);
    expect(await a.getGistSyncStatus()).toMatchObject({ enabled: false });
    await edit(b, { note: 'keep local after cloud deletion' });
    await b.runGistSync(true);
    expect(await b.getGistSyncStatus()).toMatchObject({
      state: 'failed',
      error: 'not-found',
      pending: true,
    });
    await expectRecord(b, { note: 'keep local after cloud deletion' });
    expect(cloud.files.size).toBe(0);
  });

  it('preserves the shared baseline if a manual client replaces its original file', async () => {
    const cloud = cloudFixture();
    const a = (await cloud.device(true)).app;
    await enroll(a);
    await edit(a, { note: 'use pinned baseline' });
    await a.runGistSync(true);
    cloud.files.set('star-manager-backup.json', 'stale manual write');
    const reader = (await cloud.device()).app;
    const { document } = await reader.restoreGistBackup(
      target,
      password,
      false,
      'use-import',
    );
    expect(document.projects[0]?.record.note).toBe('use pinned baseline');
    await expect(
      a.saveGistBackup(scopes, password, true, false, target),
    ).rejects.toMatchObject({ code: 'gist-sync-active' });
  });

  it('fences pending writes when changing range or switching Gists', async () => {
    const cloud = cloudFixture();
    const a = (await cloud.device(true)).app;
    const giteeScopes: BackupScopeSelection[] = [
      { platform: 'gitee', kind: 'pending-account', login: 'alice' },
    ];
    const gitee = await a.observe(
      {
        url: 'https://gitee.com/owner/project',
        stableId: '7',
        viewerLogin: 'alice',
        platformDescription: null,
        starred: true,
      },
      'unused',
    );
    if (!gitee) throw new Error('Missing Gitee project');
    await a.saveRecord(
      gitee.id,
      { note: 'new range only', explanation: '', tags: [] },
      gitee.record.revision,
    );
    await enroll(a);
    await edit(a, { note: 'superseded queued edit' });
    let held = cloud.holdPatches(1);
    let writing = a.runGistSync(true);
    await expectPatch(held.reached, writing, a);
    await a.configureGistSync(target, giteeScopes, true);
    held.release();
    await writing;
    expect(cloud.writes()).toBe(1);

    held = cloud.holdPatches(1);
    writing = a.runGistSync(true);
    await expectPatch(held.reached, writing, a);
    const base = cloud.files.get('star-manager-backup.json');
    if (!base) throw new Error('Missing encrypted baseline');
    cloud.otherFiles.set('star-manager-backup.json', base);
    await a.selectGist(anotherTarget);
    held.release();
    await writing;
    expect(await a.getGistSyncStatus()).toMatchObject({ enabled: false });
    await a.runGistSync(true);
    expect(cloud.writes()).toBe(1);
    expect(
      (
        await a.restoreGistBackup(target, password, false, 'use-import')
      ).document.projects.map(({ repository, record }) => [
        repository.platform,
        record.note,
      ]),
    ).toEqual([['github', '']]);
    await a.configureGistSync(anotherTarget, giteeScopes, true);
    await a.unlockGistSync(anotherTarget, password);
    await a.runGistSync(true);
    const recovered = await a.restoreGistBackup(
      anotherTarget,
      password,
      false,
      'use-import',
    );
    expect(
      recovered.document.projects.map(({ repository, record }) => [
        repository.platform,
        record.note,
      ]),
    ).toEqual([
      ['github', ''],
      ['gitee', 'new range only'],
    ]);
    const previousFiles = new Set(cloud.otherFiles.keys());
    await a.configureGistSync(anotherTarget, scopes, true);
    await edit(a, { note: 'new GitHub edit' });
    await a.runGistSync(true);
    const newer = [...cloud.otherFiles].filter(
      ([name]) => !previousFiles.has(name),
    );
    expect(newer).toHaveLength(1);
    const serialized = newer[0]?.[1];
    if (!serialized) throw new Error('Missing new checkpoint');
    const payload = JSON.stringify(
      await decryptBackupPayload(JSON.parse(serialized), password),
    );
    expect(payload).toContain('new GitHub edit');
    expect(payload).not.toMatch(/gitee\.com|new range only/);
    expect(
      (
        await a.restoreGistBackup(anotherTarget, password, false, 'use-import')
      ).document.projects.map(({ record }) => record.note),
    ).toEqual(['new GitHub edit', 'new range only']);
  });

  it('keeps a concurrent offline edit recoverable until the record removal is confirmed', async () => {
    const cloud = cloudFixture();
    const { app: a } = await deviceWithPlatformAccount(cloud);
    const account = await a.connectAccount('github', 'platform-token');
    const accountScopes: BackupScopeSelection[] = [
      { kind: 'platform-account', platform: 'github', accountId: account.id },
    ];
    const portableScopes: BackupScopeSelection[] = [
      {
        platform: 'github',
        kind: 'pending-account',
        login: 'alice',
        platformUserId: '815',
      },
    ];
    await a.saveGistBackup(accountScopes, password, true, false, target);
    const b = (await cloud.device()).app;
    for (const [app, selected] of [
      [a, accountScopes],
      [b, portableScopes],
    ] as const) {
      await app.configureGistSync(target, selected, true);
      await app.unlockGistSync(target, password);
      await app.runGistSync(true);
    }
    await edit(b, { note: 'concurrent edit' });
    await a.deleteAccountData(account.id);
    await a.runGistSync(true);
    await b.runGistSync(true);
    await expectRecord(b, { note: 'concurrent edit' });
    await a.runGistSync(true);
    const [comparison] = await a.getGistSyncConflicts();
    expect(comparison?.field).toBe('present');
    const keep = comparison?.versions.find(({ value }) => value === true);
    if (!comparison || !keep) throw new Error('Missing record comparison');
    const reader = (await cloud.device()).app;
    expect(
      (await reader.restoreGistBackup(target, password, false, 'use-import'))
        .syncConflictCount,
    ).toBe(1);
    await a.resolveGistSyncConflict({ id: comparison.id, version: keep.id });
    await a.runGistSync(true);
    await b.runGistSync(true);
    await expectRecord(b, { note: 'concurrent edit' });
    expect(
      (await reader.restoreGistBackup(target, password, false, 'use-import'))
        .document.projects[0]?.record.note,
    ).toBe('concurrent edit');
    expect(await a.getGistSyncConflicts()).toEqual([]);
    expect(await b.getGistSyncConflicts()).toEqual([]);
  });

  it('keeps an explicit edit to a reobserved record when a prior deletion is still pending', async () => {
    const cloud = cloudFixture();
    const { app } = await deviceWithPlatformAccount(cloud);
    const account = await app.connectAccount('github', 'platform-token');
    const selected: BackupScopeSelection[] = [
      { kind: 'platform-account', platform: 'github', accountId: account.id },
    ];
    await app.saveGistBackup(selected, password, true, false, target);
    await app.configureGistSync(target, selected, true);
    await app.unlockGistSync(target, password);
    await app.runGistSync(true);
    await app.deleteAccountData(account.id);
    await app.syncAccount(account.id);
    const replacement = (await app.snapshot()).projects.find(
      ({ scope }) => scope.kind === 'platform-account',
    );
    if (!replacement) throw new Error('Missing reobserved record');
    await app.saveRecord(
      replacement.id,
      { note: 'new personal content', explanation: '', tags: [] },
      replacement.record.revision,
    );
    cloud.setRateLimit(true);
    await app.runGistSync(true);
    expect(
      (await app.snapshot()).projects.find(({ id }) => id === replacement.id)
        ?.record.note,
    ).toBe('new personal content');
    expect(await app.getGistSyncStatus()).toMatchObject({
      state: 'failed',
      error: 'rate-limited',
      pending: true,
    });
    cloud.setRateLimit(false);
    await app.runGistSync(true);
    const reader = (await cloud.device()).app;
    expect(
      (await reader.restoreGistBackup(target, password, false, 'use-import'))
        .document.projects[0]?.record.note,
    ).toBe('new personal content');
  });

  it('reports a repository identity ambiguity while syncing independent records', async () => {
    const cloud = cloudFixture();
    const source = (await cloud.device(true)).app;
    const { app } = await cloud.device();
    const replacedAtUrl = await app.observe(
      {
        url,
        stableId: '8',
        viewerLogin: 'alice',
        platformDescription: null,
        starred: true,
      },
      'unused',
    );
    const other = await app.observe(
      {
        url: 'https://github.com/owner/other',
        stableId: '9',
        viewerLogin: 'alice',
        platformDescription: null,
        starred: true,
      },
      'unused',
    );
    if (!replacedAtUrl || !other) throw new Error('Missing fixture record');
    await app.saveRecord(
      replacedAtUrl.id,
      { note: 'different identity', explanation: '', tags: [] },
      replacedAtUrl.record.revision,
    );
    await app.saveRecord(
      other.id,
      { note: 'independent edit', explanation: '', tags: [] },
      other.record.revision,
    );
    await enroll(app);
    expect(await app.getGistSyncStatus()).toMatchObject({
      state: 'failed',
      error: 'gist-sync-identity',
    });
    expect(
      (await app.snapshot()).projects
        .filter(({ repository }) => repository.url === url)
        .map(({ repository, record }) => [repository.stableId, record.note]),
    ).toEqual([['8', 'different identity']]);
    const recovered = await source.restoreGistBackup(
      target,
      password,
      false,
      'use-import',
    );
    expect(
      recovered.document.projects.map(({ repository, record }) => [
        repository.stableId,
        record.note,
      ]),
    ).toEqual([
      ['7', ''],
      ['9', 'independent edit'],
    ]);
  });

  it('persists project tombstones even when the platform reobserves the deleted record before syncing', async () => {
    const cloud = cloudFixture();
    const { app: a } = await deviceWithPlatformAccount(cloud);
    const account = await a.connectAccount('github', 'platform-token');
    const accountScopes: BackupScopeSelection[] = [
      { kind: 'platform-account', platform: 'github', accountId: account.id },
    ];
    const portableScopes: BackupScopeSelection[] = [
      {
        platform: 'github',
        kind: 'pending-account',
        login: 'alice',
        platformUserId: '815',
      },
    ];
    const project = (await a.snapshot()).projects.find(
      ({ scope }) => scope.kind === 'platform-account',
    );
    if (!project) throw new Error('Missing account project');
    await a.saveRecord(
      project.id,
      { note: 'delete across devices', explanation: '', tags: [] },
      project.record.revision,
    );
    await a.saveGistBackup(accountScopes, password, true, false, target);
    const b = (await cloud.device()).app;
    for (const [app, selected] of [
      [a, accountScopes],
      [b, portableScopes],
    ] as const) {
      await app.configureGistSync(target, selected, true);
      await app.unlockGistSync(target, password);
      await app.runGistSync(true);
    }
    const local = await expectRecord(b, { note: 'delete across devices' });
    if (!local) throw new Error('Expected the synced project');
    const savedCard = await b.aiChat.saveVisualCard(
      local.id,
      { mimeType: 'image/png', base64: pixelPng },
      null,
    );
    await a.deleteAccountData(account.id);
    await a.syncAccount(account.id);
    await a.runGistSync(true);
    await b.runGistSync(true);
    expect((await b.snapshot()).projects).toEqual([]);
    expect(await b.aiChat.detachedVisualCards()).toEqual([
      { projectId: local.id, path: 'owner/project' },
    ]);
    expect(await b.aiChat.visualCard(local.id)).toEqual(savedCard);
    await b.aiChat.deleteVisualCard(local.id, savedCard.revision);
    expect(await b.aiChat.detachedVisualCards()).toEqual([]);
    await a.syncAccount(account.id);
    await a.runGistSync(true);
    expect(
      (await b.restoreGistBackup(target, password, false, 'use-import'))
        .document.projects,
    ).toEqual([]);
  });
});

async function expectPatch(
  reached: Promise<void>,
  run: Promise<unknown>,
  app: App,
) {
  await Promise.race([
    reached,
    run.then(async () => {
      throw new Error(
        `Sync settled before PATCH: ${JSON.stringify(await app.getGistSyncStatus())}`,
      );
    }),
  ]);
}

async function enroll(...apps: App[]) {
  for (const app of apps) {
    await app.configureGistSync(target, scopes, true);
    await app.unlockGistSync(target, password);
    await app.runGistSync(true);
  }
}

async function expectRecord(
  app: App,
  fields: { note?: string; explanation?: string },
) {
  const project = (await app.snapshot()).projects.find(
    (item) => item.repository.url === url,
  );
  expect(project?.record).toMatchObject(fields);
  return project;
}

async function deviceWithPlatformAccount(
  cloud: ReturnType<typeof cloudFixture>,
) {
  const repository = {
    url,
    owner: 'owner',
    name: 'project',
    stableId: '7',
    platformDescription: null,
    topics: null,
    updatedAt: null,
    starredAt: null,
  };
  const adapter = {
    supportsStarredRepositories: true,
    async authenticate() {
      return { platformUserId: '815', login: 'alice' };
    },
    async starredPage() {
      return { repositories: [repository], nextCursor: null };
    },
  };
  const credentials = new Map<string, string>();
  return cloud.device(true, {
    adapters: { github: adapter, gitee: adapter },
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
  });
}
