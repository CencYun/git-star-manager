import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { createApplication } from '../src/application/application';
import { createGistBackupService } from '../src/platform/gist-backup';
import type { BackupScopeSelection } from '../src/application/types';
import type { GistBackupStorage } from '../src/platform/gist-backup';
import { pixelPng } from './fixtures/pixel-png';

const scopes: BackupScopeSelection[] = [
  { platform: 'github', kind: 'pending-account', login: 'alice' },
];

function gist(id: string, content: string, isPublic = false) {
  return {
    id,
    public: isPublic,
    description: 'Fixture gist',
    updated_at: '2026-12-01T12:00:00Z',
    owner: { id: 42, login: 'backup-owner' },
    files: {
      'star-manager-backup.json': {
        filename: 'star-manager-backup.json',
        content,
        truncated: false,
      },
    },
  };
}

function serviceFixture() {
  const gists = new Map([
    ['existing-id', gist('existing-id', 'old payload')],
    ['public-id', gist('public-id', 'public payload', true)],
  ]);
  function setPublic(id: string, value: boolean) {
    const item = gists.get(id);
    if (!item) throw new Error('Gist missing from fixture');
    item.public = value;
  }
  function setTruncated(id: string, value: boolean) {
    const item = gists.get(id);
    const file = item?.files['star-manager-backup.json'];
    if (!file) throw new Error('Gist backup file missing from fixture');
    file.truncated = value;
  }
  let stored: unknown;
  let delayedGet: {
    id: string;
    started: () => void;
    wait: Promise<void>;
    release: () => void;
  } | null = null;
  function delayGet(id: string) {
    const started = Promise.withResolvers<void>();
    const waiting = Promise.withResolvers<void>();
    delayedGet = {
      id,
      started: started.resolve,
      wait: waiting.promise,
      release: waiting.resolve,
    };
    return { started: started.promise, release: waiting.resolve };
  }
  let failPatch = false;
  const storage: GistBackupStorage = {
    async get() {
      return stored;
    },
    async set(value) {
      stored = structuredClone(value);
    },
  };
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const method = init?.method ?? 'GET';
    if (url.origin === 'https://api.github.com') {
      const authorization = new Headers(init?.headers).get('Authorization');
      if (
        authorization !== 'Bearer gist-token' &&
        authorization !== 'Bearer other-token'
      )
        return Response.json({ message: 'Bad credentials' }, { status: 401 });
      if (url.pathname === '/user')
        return Response.json(
          authorization === 'Bearer other-token'
            ? { id: 43, login: 'other-owner' }
            : {
                id: 42,
                login: 'backup-owner',
                node_id: 'fixture-node-id',
                avatar_url: 'https://avatars.example/backup-owner',
              },
        );
      if (url.pathname === '/gists' && method === 'GET')
        return Response.json([...gists.values()]);
      if (url.pathname === '/gists' && method === 'POST') {
        const body = JSON.parse(String(init?.body)) as {
          public: boolean;
          files: Record<string, { content: string }>;
        };
        const created = gist(
          'created-id',
          body.files['star-manager-backup.json']?.content ?? '',
          body.public,
        );
        gists.set(created.id, created);
        return Response.json(created, { status: 201 });
      }
      const match = /^\/gists\/([A-Za-z0-9_-]+)$/.exec(url.pathname);
      const id = match?.[1];
      if (!id) return Response.json({}, { status: 404 });
      const current = gists.get(id);
      if (!current) return Response.json({}, { status: 404 });
      if (method === 'GET') {
        const pending = delayedGet;
        if (pending?.id === id) {
          delayedGet = null;
          pending.started();
          await pending.wait;
        }
        return Response.json(current);
      }
      if (method === 'PATCH') {
        if (failPatch) throw new TypeError('fixture offline');
        const body = JSON.parse(String(init?.body)) as {
          files: Record<string, { content: string }>;
        };
        const content = body.files['star-manager-backup.json']?.content;
        if (content !== undefined) {
          const file = current.files['star-manager-backup.json'];
          if (!file) throw new Error('Backup file missing from Gist fixture');
          file.content = content;
        }
        return Response.json(current);
      }
      if (method === 'DELETE') {
        gists.delete(id);
        return new Response(null, { status: 204 });
      }
    }
    throw new Error(`Unexpected Gist fixture request: ${method} ${url}`);
  };
  const service = createGistBackupService(
    fetcher,
    storage,
    () => new Date('2026-12-02T12:34:56.000Z'),
  );
  return {
    service,
    gists,
    delayGet,
    setTruncated,
    setPublic,
    failPatch: (value: boolean) => {
      failPatch = value;
    },
  };
}

describe('manual Gist backup service', () => {
  it('authenticates independently, selects owned gists, uploads and reads payloads', async () => {
    const { service, gists } = serviceFixture();
    const connected = await service.authorize('gist-token');

    expect(connected.identity).toEqual({ id: 42, login: 'backup-owner' });
    expect(JSON.stringify(connected)).not.toContain('gist-token');
    expect(await service.list()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'existing-id',
          url: 'https://gist.github.com/existing-id',
          owner: 'backup-owner',
        }),
      ]),
    );

    const selected = await service.select('existing-id');
    expect(selected.target?.url).toBe('https://gist.github.com/existing-id');
    const content = '{"format":"star-manager-encrypted-backup"}';
    const saved = await service.upload(
      content,
      scopes,
      true,
      false,
      'existing-id',
    );
    expect(saved).toMatchObject({
      encrypted: true,
      scopes,
      lastSuccessAt: '2026-12-02T12:34:56.000Z',
    });
    expect(
      gists.get('existing-id')?.files['star-manager-backup.json']?.content,
    ).toBe(content);
    expect(await service.read('existing-id')).toEqual({
      content,
      public: false,
    });
    const disconnected = await service.disconnect();
    expect(disconnected.identity).toBeNull();
    expect(disconnected.target).toEqual(saved.target);
    expect(gists.has('existing-id')).toBe(true);
    await expect(service.read('existing-id')).rejects.toThrow('unauthorized');
  });

  it('creates a separate secret gist and deletes only the selected remote gist', async () => {
    const { service, gists } = serviceFixture();
    await service.authorize('gist-token');

    const created = await service.upload(
      '{"ciphertext":"opaque"}',
      scopes,
      true,
      true,
      null,
    );
    expect(created.target).toMatchObject({
      id: 'created-id',
      public: false,
      url: 'https://gist.github.com/created-id',
    });
    expect(gists.get('created-id')?.public).toBe(false);

    const deleted = await service.delete('created-id');
    expect(deleted.target).toBeNull();
    expect(deleted.lastSuccessAt).toBeNull();
    expect(gists.has('created-id')).toBe(false);
  });

  it('keeps the last successful status after an offline update and rejects plaintext on public gists', async () => {
    const { service, failPatch, setPublic } = serviceFixture();
    await service.authorize('gist-token');
    await service.select('existing-id');
    const previous = await service.upload(
      'encrypted payload',
      scopes,
      true,
      false,
      'existing-id',
    );

    failPatch(true);
    await expect(
      service.upload('replacement payload', scopes, true, false, 'existing-id'),
    ).rejects.toThrow('network');
    expect(await service.getStatus()).toEqual(previous);

    failPatch(false);
    await service.select('existing-id');
    const selected = await service.getStatus();
    setPublic('existing-id', true);
    await expect(
      service.upload('plaintext', scopes, false, false, 'existing-id'),
    ).rejects.toThrow('invalid');
    expect(await service.getStatus()).toEqual(selected);
    await service.select('public-id');
    await expect(
      service.upload('plaintext', scopes, false, false, 'public-id'),
    ).rejects.toThrow('invalid');
  });
  it('deletes the confirmed Gist rather than the currently selected Gist', async () => {
    const { service, gists } = serviceFixture();
    await service.authorize('gist-token');
    await service.select('public-id');

    const result = await service.delete('existing-id');

    expect(gists.has('existing-id')).toBe(false);
    expect(gists.has('public-id')).toBe(true);
    expect(result.target?.id).toBe('public-id');
  });
  it('clears the selected Gist when authorization changes identity', async () => {
    const { service, gists } = serviceFixture();
    await service.authorize('gist-token');
    await service.select('existing-id');
    const saved = await service.upload(
      'encrypted payload',
      scopes,
      true,
      false,
      'existing-id',
    );

    const sameIdentity = await service.authorize('gist-token');
    expect(sameIdentity.target).toEqual(saved.target);
    const otherIdentity = await service.authorize('other-token');

    expect(otherIdentity).toMatchObject({
      identity: { id: 43, login: 'other-owner' },
      target: null,
      scopes: [],
      encrypted: true,
      lastSuccessAt: null,
    });
    expect(gists.has('existing-id')).toBe(true);
  });
  it('preserves backup metadata when reselecting the same Gist', async () => {
    const { service } = serviceFixture();
    await service.authorize('gist-token');
    await service.select('existing-id');
    const saved = await service.upload(
      'encrypted payload',
      scopes,
      true,
      false,
      'existing-id',
    );

    const reselected = await service.select('existing-id');

    expect(reselected.scopes).toEqual(saved.scopes);
    expect(reselected.lastSuccessAt).toBe(saved.lastSuccessAt);
  });
  it('keeps the newest Gist selection and ignores selections after authorization changes', async () => {
    const { service, delayGet } = serviceFixture();
    await service.authorize('gist-token');
    const firstGet = delayGet('existing-id');
    const staleSelection = service.select('existing-id');
    await firstGet.started;

    const latest = await service.select('public-id');
    expect(latest.target?.id).toBe('public-id');
    firstGet.release();
    await expect(staleSelection).resolves.toMatchObject({
      target: { id: 'public-id' },
    });

    const secondGet = delayGet('existing-id');
    const pendingSelection = service.select('existing-id');
    await secondGet.started;
    const otherIdentity = await service.authorize('other-token');
    secondGet.release();

    await expect(pendingSelection).resolves.toEqual(otherIdentity);
    expect(await service.getStatus()).toEqual(otherIdentity);
  });
});
describe('Gist backup application workflow', () => {
  it('uploads project records without saved visual card bytes', async () => {
    const { service, gists } = serviceFixture();
    const app = createApplication(crypto.randomUUID(), { gistBackup: service });
    try {
      const project = await app.observe(
        {
          url: 'https://github.com/owner/card-project',
          stableId: '42',
          platformDescription: null,
          viewerLogin: 'alice',
          starred: true,
        },
        'fixture',
      );
      if (!project) throw new Error('Expected a project');
      await app.saveRecord(
        project.id,
        { note: 'Backup note', explanation: '', tags: [] },
        project.record.revision,
      );
      await app.aiChat.saveVisualCard(
        project.id,
        { mimeType: 'image/png', base64: pixelPng },
        null,
      );
      await app.authorizeGistBackup('gist-token');
      await app.selectGist('existing-id');
      await app.saveGistBackup(scopes, '', false, false, 'existing-id');
      const payload =
        gists.get('existing-id')?.files['star-manager-backup.json']?.content;
      expect(payload).toContain('Backup note');
      expect(payload).not.toContain(pixelPng);
    } finally {
      await app.close();
    }
  });
  it('keeps local edits available after an upload failure', async () => {
    const { service, failPatch } = serviceFixture();
    const app = createApplication(crypto.randomUUID(), { gistBackup: service });
    try {
      await app.authorizeGistBackup('gist-token');
      await app.selectGist('existing-id');
      const previous = await app.saveGistBackup(
        scopes,
        '',
        false,
        false,
        'existing-id',
      );

      failPatch(true);
      await expect(
        app.saveGistBackup(scopes, '', false, false, 'existing-id'),
      ).rejects.toThrow('network');
      expect(await app.getGistBackupStatus()).toEqual(previous);

      const project = await app.addProject('https://github.com/owner/project');
      await app.saveRecord(
        project.id,
        { note: 'Saved locally', explanation: '', tags: [] },
        project.record.revision,
      );
      expect((await app.snapshot()).projects[0]?.record.note).toBe(
        'Saved locally',
      );
    } finally {
      await app.close();
    }
  });

  it('rejects plaintext restore when the Gist is now public', async () => {
    const { service, setPublic } = serviceFixture();
    const app = createApplication(crypto.randomUUID(), { gistBackup: service });
    try {
      await app.authorizeGistBackup('gist-token');
      await app.selectGist('existing-id');
      await app.saveGistBackup(scopes, '', false, false, 'existing-id');
      setPublic('existing-id', true);
      await app.selectGist('public-id');

      await expect(
        app.restoreGistBackup('existing-id', '', true, 'merge-fields'),
      ).rejects.toThrow('backup-unencrypted');
    } finally {
      await app.close();
    }
  });

  it('uploads to the target captured by the requesting page', async () => {
    const { service, gists } = serviceFixture();
    const app = createApplication(crypto.randomUUID(), { gistBackup: service });
    try {
      await app.authorizeGistBackup('gist-token');
      await service.select('public-id');

      const result = await app.saveGistBackup(
        scopes,
        '',
        false,
        false,
        'existing-id',
      );

      expect(result.target?.id).toBe('existing-id');
      expect(
        gists.get('existing-id')?.files['star-manager-backup.json']?.content,
      ).toContain('star-manager-backup');
      expect(
        gists.get('public-id')?.files['star-manager-backup.json']?.content,
      ).toBe('public payload');
    } finally {
      await app.close();
    }
  });
  it('reports raw-file access only when the selected Gist is truncated', async () => {
    const { service, setTruncated } = serviceFixture();
    const app = createApplication(crypto.randomUUID(), { gistBackup: service });
    try {
      await app.authorizeGistBackup('gist-token');
      await app.selectGist('existing-id');
      await expect(app.gistBackupNeedsRawContent('existing-id')).resolves.toBe(
        false,
      );

      await app.selectGist('public-id');
      await expect(app.downloadGistBackup('existing-id')).resolves.toBe(
        'old payload',
      );
      setTruncated('existing-id', true);
      await expect(app.gistBackupNeedsRawContent('existing-id')).resolves.toBe(
        true,
      );
    } finally {
      await app.close();
    }
  });
});
