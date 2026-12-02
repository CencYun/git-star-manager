import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApplication } from '../src/application/application';
import type {
  PageObservation,
  StarManagementApplication,
  StarProject,
} from '../src/application/types';

const opened: StarManagementApplication[] = [];
function application(name = crypto.randomUUID()) {
  const app = createApplication(name);
  opened.push(app);
  return app;
}
const observation = (
  overrides: Partial<PageObservation> = {},
): PageObservation => ({
  url: 'https://github.com/owner/project',
  stableId: null,
  platformDescription: 'Platform description',
  viewerLogin: 'alice',
  starred: true,
  ...overrides,
});
async function observed(
  app: StarManagementApplication,
  input = observation(),
  scope = 'a',
): Promise<StarProject> {
  const project = await app.observe(input, scope);
  if (project === null) throw new Error('Expected an observed project');
  return project;
}
function databaseResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
afterEach(async () => {
  await Promise.all(opened.splice(0).map((app) => app.close()));
});

describe('Star Management Application', () => {
  it('previews a selected backup scope without writes and merges only after confirmation', async () => {
    const source = application();
    const sourceProject = await observed(
      source,
      observation({ stableId: '501' }),
    );
    await source.saveRecord(
      sourceProject.id,
      {
        note: 'Imported note',
        explanation: 'Imported explanation',
        tags: ['local', 'shared'],
      },
      0,
    );
    const document = await source.exportBackup([
      { platform: 'github', kind: 'pending-account', login: 'alice' },
    ]);

    const target = application();
    const targetProject = await observed(
      target,
      observation({
        stableId: '501',
        url: 'https://github.com/renamed/project',
      }),
    );
    await target.saveRecord(
      targetProject.id,
      { note: '', explanation: 'Keep this', tags: ['shared', 'target'] },
      0,
    );
    const preview = await target.previewBackup(document, 'merge-fields');
    expect(preview).toMatchObject({
      counts: { added: 0, matched: 1, ambiguous: 0 },
      items: [
        {
          status: 'matched',
          result: {
            note: 'Imported note',
            explanation: 'Keep this',
            tags: ['shared', 'target', 'local'],
          },
        },
      ],
    });
    expect(
      (await target.previewBackup(document, 'keep-local')).items[0]?.result,
    ).toEqual({
      note: '',
      explanation: 'Keep this',
      tags: ['shared', 'target'],
    });
    expect(
      (await target.previewBackup(document, 'use-import')).items[0]?.result,
    ).toEqual({
      note: 'Imported note',
      explanation: 'Imported explanation',
      tags: ['local', 'shared'],
    });
    expect((await target.snapshot()).projects[0]?.record).toMatchObject({
      note: '',
      explanation: 'Keep this',
      tags: ['shared', 'target'],
      revision: 1,
    });

    await target.importBackup(document, 'merge-fields');
    expect((await target.snapshot()).projects[0]?.record).toMatchObject({
      note: 'Imported note',
      explanation: 'Keep this',
      tags: ['shared', 'target', 'local'],
      revision: 2,
    });
    expect((await target.snapshot()).projects[0]?.repository.url).toBe(
      'https://github.com/renamed/project',
    );
  });
  it('excludes non-backup state and rejects future versions without touching local records', async () => {
    const source = application();
    const project = await observed(source, observation({ stableId: '701' }));
    await source.saveRecord(
      project.id,
      { note: 'Portable', explanation: 'Personal', tags: ['saved'] },
      0,
    );
    const document = await source.exportBackup([
      { platform: 'github', kind: 'pending-account', login: 'alice' },
    ]);
    expect(document.projects).toHaveLength(1);
    expect(JSON.stringify(document)).not.toMatch(
      /token|credential|conversation|image/i,
    );

    const target = application();
    await expect(
      target.previewBackup({ ...document, version: 2 }, 'merge-fields'),
    ).rejects.toThrow('invalid');
    await expect(
      target.previewBackup(
        {
          ...document,
          projects: [{ ...document.projects[0], extra: 'secret' }],
        },
        'merge-fields',
      ),
    ).rejects.toThrow('invalid');
    await expect(
      target.previewBackup(
        {
          ...document,
          projects: [
            {
              ...document.projects[0]!,
              scope: { kind: 'unclaimed', id: '  ' },
            },
          ],
        },
        'merge-fields',
      ),
    ).rejects.toThrow('invalid');
    expect((await target.snapshot()).projects).toEqual([]);
  });

  it('does not merge the same stable repository across pending account identities', async () => {
    const source = application();
    const bob = await observed(
      source,
      observation({ stableId: '801', viewerLogin: 'bob' }),
    );
    await source.saveRecord(
      bob.id,
      { note: 'Bob only', explanation: '', tags: [] },
      0,
    );
    const document = await source.exportBackup([
      { platform: 'github', kind: 'pending-account', login: 'bob' },
    ]);

    const target = application();
    const alice = await observed(
      target,
      observation({ stableId: '801', viewerLogin: 'alice' }),
    );
    const preview = await target.previewBackup(document, 'merge-fields');
    expect(preview.counts).toEqual({ added: 1, matched: 0, ambiguous: 0 });
    const imported = await target.importBackup(document, 'merge-fields');
    expect(imported.added).toBe(1);
    expect((await target.snapshot()).projects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: alice.id,
          record: expect.objectContaining({ note: '' }),
        }),
        expect.objectContaining({
          record: expect.objectContaining({ note: 'Bob only' }),
        }),
      ]),
    );
  });
  it('reports stable-ID conflicts at a matching URL without changing local records', async () => {
    const source = application();
    const importedProject = await observed(
      source,
      observation({
        url: 'https://github.com/owner/ambiguous',
        stableId: '903',
      }),
    );
    await source.saveRecord(
      importedProject.id,
      { note: 'Imported', explanation: '', tags: [] },
      0,
    );
    const document = await source.exportBackup([
      { platform: 'github', kind: 'pending-account', login: 'alice' },
    ]);
    const target = application();
    const localProject = await observed(
      target,
      observation({
        url: 'https://github.com/owner/ambiguous',
        stableId: '901',
      }),
    );
    await target.saveRecord(
      localProject.id,
      { note: 'First', explanation: '', tags: [] },
      0,
    );

    const preview = await target.previewBackup(document, 'use-import');
    expect(preview.counts).toEqual({ added: 0, matched: 0, ambiguous: 1 });
    expect(await target.importBackup(document, 'use-import')).toMatchObject({
      ambiguous: 1,
      updated: 0,
      added: 0,
    });
    expect(
      (await target.snapshot()).projects.map((item) => item.record.note),
    ).toEqual(['First']);
  });

  it('restores platform-account data as pending and does not create or authorize accounts', async () => {
    const source = application();
    const project = await observed(source, observation());
    const backup = await source.exportBackup([
      { platform: 'github', kind: 'pending-account', login: 'alice' },
    ]);
    const document = {
      ...backup,
      projects: [
        {
          ...backup.projects[0]!,
          scope: {
            kind: 'platform-account' as const,
            login: 'alice',
            platformUserId: '100',
          },
        },
      ],
    };
    const target = application();
    await target.importBackup(document, 'merge-fields');
    const restored = await target.snapshot();
    expect(restored.accounts).toEqual([]);
    expect(restored.projects[0]).toMatchObject({
      repository: project.repository,
      scope: { kind: 'pending-account', login: 'alice', platformUserId: '100' },
      starState: 'unconfirmed',
      availability: 'unknown',
      lastCheckedAt: null,
    });
  });
  it('restores unclaimed records without authorizing an account or confirming a Star', async () => {
    const source = application();
    const project = await source.addProject(
      'https://github.com/owner/unclaimed-backup',
    );
    if (project.scope.kind !== 'unclaimed')
      throw new Error('Expected an unclaimed project');
    await source.saveRecord(
      project.id,
      { note: 'Keep locally', explanation: '', tags: [] },
      0,
    );
    const document = await source.exportBackup([
      { platform: 'github', kind: 'unclaimed', id: project.scope.id },
    ]);
    const target = application();
    await target.importBackup(document, 'merge-fields');
    const restored = await target.snapshot();
    expect(restored.accounts).toEqual([]);
    expect(restored.projects[0]).toMatchObject({
      repository: { url: project.repository.url, stableId: null },
      scope: { kind: 'unclaimed', id: project.scope.id },
      starState: 'unconfirmed',
      availability: 'unknown',
      record: { note: 'Keep locally' },
    });
  });
  it('restores cancellation state and historical Star time without treating snapshots as current', async () => {
    const source = application();
    const initial = await observed(
      source,
      observation({ stableId: '990', starredAt: '2025-01-02T03:04:05Z' }),
    );
    await source.saveRecord(
      initial.id,
      { note: 'Retain', explanation: '', tags: [] },
      0,
    );
    await observed(
      source,
      observation({ stableId: '990', starred: false, starredAt: null }),
    );
    const document = await source.exportBackup([
      { platform: 'github', kind: 'pending-account', login: 'alice' },
    ]);
    const target = application();
    await target.importBackup(document, 'merge-fields');
    expect((await target.snapshot()).projects[0]).toMatchObject({
      starState: 'not-starred',
      starredAt: '2025-01-02T03:04:05Z',
      availability: 'unknown',
      lastCheckedAt: null,
      record: { note: 'Retain' },
    });
  });
  it('matches by URL when the backup has no stable repository ID', async () => {
    const source = application();
    const importedProject = await observed(
      source,
      observation({ url: 'https://github.com/owner/url-fallback' }),
    );
    await source.saveRecord(
      importedProject.id,
      { note: 'Imported', explanation: '', tags: [] },
      0,
    );
    const document = await source.exportBackup([
      { platform: 'github', kind: 'pending-account', login: 'alice' },
    ]);
    const target = application();
    const localProject = await observed(
      target,
      observation({
        url: 'https://github.com/owner/url-fallback',
        stableId: '902',
      }),
    );
    await target.saveRecord(
      localProject.id,
      { note: 'Local', explanation: '', tags: [] },
      0,
    );

    expect((await target.previewBackup(document, 'use-import')).counts).toEqual(
      {
        added: 0,
        matched: 1,
        ambiguous: 0,
      },
    );
    await target.importBackup(document, 'use-import');
    expect((await target.snapshot()).projects).toMatchObject([
      { repository: { stableId: '902' }, record: { note: 'Imported' } },
    ]);
  });

  it('rolls back every imported project when one transactional write fails', async () => {
    const source = application();
    await observed(
      source,
      observation({ url: 'https://github.com/owner/one', stableId: '1001' }),
    );
    await observed(
      source,
      observation({ url: 'https://github.com/owner/two', stableId: '1002' }),
    );
    const document = await source.exportBackup([
      { platform: 'github', kind: 'pending-account', login: 'alice' },
    ]);
    const target = application();
    const randomUUID = vi
      .spyOn(crypto, 'randomUUID')
      .mockReturnValue('00000000-0000-4000-8000-000000000000');
    try {
      await expect(
        target.importBackup(document, 'merge-fields'),
      ).rejects.toThrow('storage');
    } finally {
      randomUUID.mockRestore();
    }
    expect((await target.snapshot()).projects).toEqual([]);
  });

  it('reopens persisted personal content separately from platform metadata and normalizes only tag formatting', async () => {
    const name = crypto.randomUUID();
    const first = application(name);
    const project = await observed(first, observation(), 'tab-a');
    await first.saveRecord(
      project.id,
      {
        note: 'Try this next week',
        explanation: 'My own explanation',
        tags: [' TypeScript ', 'typescript', ' JS ', 'javascript'],
      },
      0,
    );
    await first.close();
    const reopened = await application(name).snapshot();
    expect(reopened.projects[0]).toMatchObject({
      id: project.id,
      repository: { platformDescription: 'Platform description' },
      record: {
        note: 'Try this next week',
        explanation: 'My own explanation',
        tags: ['typescript', 'js', 'javascript'],
        revision: 1,
      },
    });
  });

  it('keeps named pending identities and each unclaimed region separate without treating any as connected accounts', async () => {
    const app = application();
    const alice = await observed(app, observation(), 'tab-a');
    const sameAlice = await observed(
      app,
      observation({ viewerLogin: ' ALICE ' }),
      'tab-b',
    );
    const bob = await observed(
      app,
      observation({ viewerLogin: 'bob' }),
      'tab-a',
    );
    const unknownA = await observed(
      app,
      observation({ viewerLogin: null }),
      'unknown-a',
    );
    const unknownB = await observed(
      app,
      observation({ viewerLogin: null }),
      'unknown-b',
    );
    await app.saveRecord(
      alice.id,
      { note: 'Alice only', explanation: '', tags: [] },
      0,
    );
    const projects = (await app.snapshot()).projects;
    expect(sameAlice.id).toBe(alice.id);
    expect(new Set([alice.id, bob.id, unknownA.id, unknownB.id]).size).toBe(4);
    expect(projects.find((p) => p.id === alice.id)?.scope).toEqual({
      kind: 'pending-account',
      login: 'alice',
    });
    expect(
      projects.filter((p) => p.id !== alice.id).map((p) => p.record.note),
    ).toEqual(['', '', '']);
  });

  it('canonicalizes URL identity without merging repositories that merely share a name', async () => {
    const app = application();
    const first = await observed(
      app,
      observation({
        url: 'https://github.com/Owner/Project.git/?tab=readme#intro',
      }),
      'a',
    );
    const same = await observed(app, observation(), 'a');
    const different = await observed(
      app,
      observation({ url: 'https://github.com/another/project' }),
      'a',
    );
    expect(first.repository.url).toBe('https://github.com/owner/project');
    expect(same.id).toBe(first.id);
    expect(different.id).not.toBe(first.id);
  });

  it('backfills stable identity and follows a rename without replacing personal content', async () => {
    const app = application();
    const initial = await observed(app);
    await app.saveRecord(
      initial.id,
      { note: 'Keep me', explanation: 'Personal', tags: ['saved'] },
      0,
    );
    await app.observe(observation({ stableId: '101' }), 'a');
    const renamed = await observed(
      app,
      observation({
        stableId: '101',
        url: 'https://github.com/new-owner/new-name',
        platformDescription: 'Updated platform text',
      }),
      'a',
    );
    expect(renamed).toMatchObject({
      id: initial.id,
      repository: {
        stableId: '101',
        url: 'https://github.com/new-owner/new-name',
        platformDescription: 'Updated platform text',
      },
      record: {
        note: 'Keep me',
        explanation: 'Personal',
        tags: ['saved'],
        revision: 1,
      },
    });
    expect((await app.snapshot()).projects.map((p) => p.id)).toEqual([
      initial.id,
    ]);
  });

  it('never reassigns a known stable repository when its URL is reused by another stable ID', async () => {
    const app = application();
    const first = await observed(app, observation({ stableId: '101' }));
    await app.saveRecord(
      first.id,
      { note: 'Original repository', explanation: '', tags: [] },
      0,
    );
    const reused = await observed(app, observation({ stableId: '202' }));
    expect(reused.id).not.toBe(first.id);
    expect(reused.record.note).toBe('');
    expect(
      (await app.snapshot()).projects.find((p) => p.id === first.id)?.record
        .note,
    ).toBe('Original repository');
  });
  it('keeps multiple URL-identified repositories in the same pending-account scope', async () => {
    const app = application();
    const first = await observed(
      app,
      observation({ url: 'https://github.com/owner/first' }),
      'a',
    );
    const second = await observed(
      app,
      observation({ url: 'https://github.com/owner/second' }),
      'a',
    );
    expect(second.id).not.toBe(first.id);
    expect((await app.snapshot()).projects).toHaveLength(2);
  });

  it('rejects ambiguous identity convergence rather than silently merging two sets of personal content', async () => {
    const app = application();
    await app.observe(
      observation({ stableId: '101', url: 'https://github.com/old/project' }),
      'a',
    );
    await app.observe(observation(), 'a');
    await expect(
      app.observe(observation({ stableId: '101' }), 'a'),
    ).rejects.toThrow('conflict');
    expect(
      (await app.snapshot()).projects.map((p) => p.repository.url).sort(),
    ).toEqual([
      'https://github.com/old/project',
      'https://github.com/owner/project',
    ]);
  });

  it('clears personal content but retains the project and platform description', async () => {
    const app = application();
    const project = await observed(app);
    await app.saveRecord(
      project.id,
      { note: 'note', explanation: 'explanation', tags: ['tag'] },
      0,
    );
    const cleared = await app.clearRecord(project.id, 1);
    expect(cleared).toMatchObject({
      id: project.id,
      repository: { platformDescription: 'Platform description' },
      record: { note: '', explanation: '', tags: [], revision: 2 },
    });
  });

  it('rejects stale writes from another surface and preserves the last confirmed save', async () => {
    const name = crypto.randomUUID();
    const left = application(name);
    const right = application(name);
    const project = await observed(left);
    await left.saveRecord(
      project.id,
      { note: 'First save', explanation: '', tags: [] },
      0,
    );
    await expect(
      right.saveRecord(
        project.id,
        { note: 'Stale save', explanation: '', tags: [] },
        0,
      ),
    ).rejects.toThrow('conflict');
    expect((await right.snapshot()).projects[0]?.record.note).toBe(
      'First save',
    );
  });

  it.each(['github.com', 'gitee.com'])(
    'creates manual entries for %s only as unclaimed and unconfirmed and persists all preferences',
    async (host) => {
      const name = crypto.randomUUID();
      const app = application(name);
      const local = await app.addProject(`https://${host}/owner/project`);
      const preferences = {
        locale: 'en' as const,
        theme: 'dark' as const,
        pageEnhancements: { github: false, gitee: true },
      };
      await app.setPreferences(preferences);
      const snapshot = await application(name).snapshot();
      expect(local.scope.kind).toBe('unclaimed');
      expect(local.starState).toBe('unconfirmed');
      expect(local.starredAt).toBeNull();
      expect(local.record.revision).toBe(0);
      expect(snapshot.preferences).toEqual(preferences);
      expect(snapshot.accounts).toEqual([]);
      expect(snapshot.syncs).toEqual({});
    },
  );

  it('rejects off-platform URLs and invalid observations before they can create records', async () => {
    const app = application();
    await expect(
      app.addProject('https://github.com.evil.test/owner/project'),
    ).rejects.toThrow('invalid');
    await expect(
      app.addProject('https://github.com/owner/project/issues'),
    ).rejects.toThrow('invalid');
    await expect(
      app.observe(observation({ viewerLogin: 'invalid/login' }), 'a'),
    ).rejects.toThrow('invalid');
    expect((await app.snapshot()).projects).toEqual([]);
  });

  it('isolates identical logins, stable IDs and repository paths across platforms', async () => {
    const app = application();
    const github = await observed(app, observation({ stableId: '101' }));
    const gitee = await observed(
      app,
      observation({
        url: 'https://gitee.com/owner/project',
        stableId: '101',
      }),
    );
    await app.saveRecord(
      github.id,
      { note: 'GitHub only', explanation: '', tags: [] },
      0,
    );
    expect(gitee.id).not.toBe(github.id);
    expect(gitee.repository.platform).toBe('gitee');
    expect(gitee.record.note).toBe('');
    expect(
      (
        await observed(
          app,
          observation({
            url: 'https://gitee.com/owner/project',
            stableId: '101',
          }),
        )
      ).id,
    ).toBe(gitee.id);
    expect(
      (await observed(app, observation({ stableId: '101' }))).record.note,
    ).toBe('GitHub only');
  });

  it('isolates unknown identities by region and platform without claiming them for a similar named login', async () => {
    const app = application();
    const github = await observed(
      app,
      observation({ viewerLogin: null, stableId: '101' }),
      'same-region',
    );
    const giteeInput = observation({
      url: 'https://gitee.com/owner/project',
      viewerLogin: null,
      stableId: '101',
    });
    const gitee = await observed(app, giteeInput, 'same-region');
    const anotherRegion = await observed(app, giteeInput, 'another-region');
    const named = await observed(app, {
      ...giteeInput,
      viewerLogin: 'same-region',
    });
    expect(
      new Set([github.id, gitee.id, anotherRegion.id, named.id]).size,
    ).toBe(4);
    expect((await observed(app, giteeInput, 'same-region')).id).toBe(gitee.id);
    expect(gitee.scope).toEqual({ kind: 'unclaimed', id: 'same-region' });
  });

  it('preserves Gitee URL and viewer case, punctuation and suffixes instead of guessing equivalent identities', async () => {
    const app = application();
    const input = observation({
      url: 'https://gitee.com/Owner.Name-_/Project.git/?tab=readme#intro',
      viewerLogin: ' Alice.Name-_ ',
    });
    const first = await observed(app, input);
    const same = await observed(app, {
      ...input,
      url: 'https://gitee.com/Owner.Name-_/Project.git',
    });
    const differentViewer = await observed(app, {
      ...input,
      viewerLogin: 'alice.name-_',
    });
    const differentPath = await observed(app, {
      ...input,
      url: 'https://gitee.com/owner.name-_/project.git',
    });
    expect(first.repository).toMatchObject({
      platform: 'gitee',
      url: 'https://gitee.com/Owner.Name-_/Project.git',
      owner: 'Owner.Name-_',
      name: 'Project.git',
    });
    expect(first.scope).toEqual({
      kind: 'pending-account',
      login: 'Alice.Name-_',
    });
    expect(same.id).toBe(first.id);
    expect(new Set([first.id, differentViewer.id, differentPath.id]).size).toBe(
      3,
    );
  });

  it('backfills and renames Gitee stable identities without touching matching GitHub identities or personal records', async () => {
    const app = application();
    const github = await observed(app, observation({ stableId: '101' }));
    const input = observation({ url: 'https://gitee.com/owner/project' });
    const gitee = await observed(app, input);
    const saved = await app.saveRecord(
      gitee.id,
      { note: 'Keep Gitee', explanation: 'Personal', tags: ['saved'] },
      0,
    );
    expect((await observed(app, { ...input, stableId: '101' })).id).toBe(
      gitee.id,
    );
    const renamed = await observed(app, {
      ...input,
      stableId: '101',
      url: 'https://gitee.com/New.Owner/New.Name',
    });
    expect(renamed.id).toBe(gitee.id);
    expect(renamed.record).toEqual(saved.record);
    expect(
      (await app.snapshot()).projects.find(
        (project) => project.id === github.id,
      ),
    ).toEqual(github);
    const reused = await observed(app, {
      ...input,
      stableId: '202',
      url: renamed.repository.url,
    });
    expect(reused.id).not.toBe(gitee.id);
    expect(reused.record.note).toBe('');
  });

  it.each(['github.com', 'gitee.com'])(
    'retains personal content and historic time on %s unstar without reusing it for an unknown re-star',
    async (host) => {
      const app = application();
      const input = observation({
        url: `https://${host}/owner/project`,
        stableId: '101',
        starredAt: '2025-01-02T03:04:05Z',
      });
      const initial = await observed(app, input);
      const saved = await app.saveRecord(
        initial.id,
        { note: 'Retain', explanation: 'My explanation', tags: ['mine'] },
        0,
      );
      const unstarred = await observed(app, {
        ...input,
        starred: false,
        url: `https://${host}/renamed/project`,
        platformDescription: 'Not applied on unstar',
        starredAt: null,
      });
      expect(unstarred).toEqual({ ...saved, starState: 'not-starred' });
      expect(
        await observed(app, { ...input, stableId: null, starred: false }),
      ).toEqual(unstarred);
      expect((await app.snapshot()).projects).toEqual([unstarred]);
      const restored = await observed(app, { ...input, starredAt: undefined });
      expect(restored).toEqual({ ...saved, starredAt: null });
      const dated = await observed(app, {
        ...input,
        starredAt: '2025-02-03T04:05:06Z',
      });
      expect(dated).toEqual({ ...saved, starredAt: '2025-02-03T04:05:06Z' });
    },
  );

  it('does not create anything for unknown false observations or mark another platform, account or region unstarred', async () => {
    const app = application();
    expect(await app.observe(observation({ starred: false }), 'a')).toBeNull();
    expect((await app.snapshot()).projects).toEqual([]);
    const known = await observed(app, observation({ stableId: '101' }));
    const unknown = await observed(
      app,
      observation({ stableId: '101', viewerLogin: null }),
      'region-a',
    );
    for (const [input, scope] of [
      [
        observation({
          url: 'https://gitee.com/owner/project',
          stableId: '101',
          starred: false,
        }),
        'a',
      ],
      [
        observation({ stableId: '101', viewerLogin: 'Bob', starred: false }),
        'a',
      ],
      [
        observation({ stableId: '101', viewerLogin: null, starred: false }),
        'region-b',
      ],
      [observation({ stableId: '202', starred: false }), 'a'],
    ] as const) {
      expect(await app.observe(input, scope)).toBeNull();
    }
    expect((await app.snapshot()).projects).toEqual(
      expect.arrayContaining([known, unknown]),
    );
    expect((await app.snapshot()).projects).toHaveLength(2);
  });

  it.each([
    '2024-02-29T12:34:56.1Z',
    '2024-02-29T12:34:56.123456Z',
    '2024-02-29T12:34:56+08:00',
  ])(
    'accepts an explicit ISO star timestamp %s without replacing it with observation time',
    async (starredAt) => {
      const app = application();
      expect((await observed(app, observation({ starredAt }))).starredAt).toBe(
        starredAt,
      );
    },
  );

  it('never invents or erases a star timestamp when observations omit it or explicitly leave it unknown', async () => {
    const app = application();
    const initial = await observed(app);
    expect(initial.starredAt).toBeNull();
    expect(
      (await observed(app, observation({ starredAt: null }))).starredAt,
    ).toBeNull();
    const known = await observed(
      app,
      observation({ starredAt: '2024-02-29T12:34:56.123Z' }),
    );
    expect(known.starredAt).toBe('2024-02-29T12:34:56.123Z');
    expect((await observed(app)).starredAt).toBe(known.starredAt);
    expect(
      (await observed(app, observation({ starredAt: null }))).starredAt,
    ).toBe(known.starredAt);
    expect(
      (await observed(app, observation({ starredAt: '2025-03-01T00:00:00Z' })))
        .starredAt,
    ).toBe('2025-03-01T00:00:00Z');
    expect((await app.snapshot()).projects[0]?.record).toEqual(initial.record);
  });

  it.each([
    'not-a-date',
    '2025-02-29T00:00:00Z',
    '2024-02-30T00:00:00Z',
    '2024-01-01',
    '2024-01-01T24:00:00Z',
  ])(
    'rejects unreliable star timestamp %s before creating data',
    async (starredAt) => {
      const app = application();
      await expect(
        app.observe(observation({ starredAt }), 'a'),
      ).rejects.toThrow('invalid');
      expect((await app.snapshot()).projects).toEqual([]);
    },
  );

  it.each([
    'http://gitee.com/owner/project',
    'https://gitee.com.evil.test/owner/project',
    'https://www.gitee.com/owner/project',
    'https://gitee.com:443/owner/project',
    'https://gitee.com:8443/owner/project',
    'https://user:password@gitee.com/owner/project',
    'https://gitee.com@evil.test/owner/project',
    'https://gitee.com/owner/project/issues',
    'https://gitee.com/owner//project',
    'https://gitee.com/owner/../other/project',
    'https://gitee.com/owner/%2e%2e/other/project',
    'https://gitee.com/owner/pro%2fject',
    'https://gitee.com/owner\\project',
    'https://gitee.com/settings/profile',
    'https://gitee.com/api/v5',
    'https://gitee.com/Explore/all',
    'https://gitee.com/-owner/project',
    'https://gitee.com/owner/.',
  ])(
    'rejects unsafe or non-repository Gitee input %s at both application entrances',
    async (url) => {
      const app = application();
      await expect(app.addProject(url)).rejects.toThrow('invalid');
      await expect(app.observe(observation({ url }), 'a')).rejects.toThrow(
        'invalid',
      );
      expect((await app.snapshot()).projects).toEqual([]);
    },
  );

  it('rejects incomplete platform preferences without changing stored settings', async () => {
    const app = application();
    const before = (await app.snapshot()).preferences;
    await expect(
      app.setPreferences({
        ...before,
        pageEnhancements: { github: false },
      } as typeof before),
    ).rejects.toThrow('invalid');
    expect((await app.snapshot()).preferences).toEqual(before);
  });

  it('upgrades a real v1 database without losing records, scopes, identities or preferences', async () => {
    const name = crypto.randomUUID();
    const ids = ['stable-project', 'url-project', 'unclaimed-project'];
    const records = ids.map((id, index) => ({
      id,
      note: `Note ${id}`,
      explanation: 'Personal explanation',
      tags: ['saved'],
      revision: index + 3,
      updatedAt: '2024-01-02T03:04:05.000Z',
    }));
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open(name, 1);
      request.onerror = () => reject(request.error);
      request.onupgradeneeded = () => {
        for (const store of [
          'projects',
          'repositories',
          'records',
          'settings',
        ]) {
          const table = request.result.createObjectStore(store, {
            keyPath: 'id',
          });
          if (store === 'repositories') {
            table.createIndex('scope-url', ['scopeKey', 'url']);
            table.createIndex('scope-stable-id', ['scopeKey', 'stableId'], {
              unique: true,
            });
          }
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction(
          ['projects', 'repositories', 'records', 'settings'],
          'readwrite',
        );
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onabort = () => {
          db.close();
          reject(tx.error);
        };
        for (const [index, id] of ids.entries()) {
          const scope =
            index === 2
              ? { kind: 'unclaimed', id: 'legacy-region' }
              : { kind: 'pending-account', login: 'alice' };
          tx.objectStore('projects').put({
            id,
            scope,
            starState: index === 2 ? 'unconfirmed' : 'page-confirmed',
          });
          tx.objectStore('repositories').put({
            id,
            platform: 'github',
            scopeKey: index === 2 ? 'unclaimed:legacy-region' : 'pending:alice',
            url: `https://github.com/owner/project-${index}`,
            owner: 'owner',
            name: `project-${index}`,
            stableId: index === 0 ? '101' : null,
            platformDescription: 'Legacy description',
          });
          tx.objectStore('records').put(records[index]);
        }
        tx.objectStore('settings').put({
          id: 'preferences',
          value: { locale: 'en', theme: 'dark' },
        });
        tx.objectStore('settings').put({
          id: 'unrelated',
          value: 'keep this setting',
        });
      };
    });
    const app = application(name);
    const migrated = await app.snapshot();
    expect(migrated.preferences).toEqual({
      locale: 'en',
      theme: 'dark',
      pageEnhancements: { github: true, gitee: false },
    });
    expect(migrated.accounts).toEqual([]);
    expect(migrated.syncs).toEqual({});
    expect(migrated.projects).toHaveLength(3);
    for (const { id, ...record } of records) {
      expect(
        migrated.projects.find((project) => project.id === id),
      ).toMatchObject({
        id,
        starredAt: null,
        record,
        repository: {
          platform: 'github',
          platformDescription: 'Legacy description',
        },
      });
    }
    const renamed = await observed(
      app,
      observation({
        stableId: '101',
        url: 'https://github.com/new-owner/renamed',
      }),
    );
    expect(renamed.id).toBe(ids[0]);
    expect(renamed.record.note).toBe('Note stable-project');
    expect(
      (
        await observed(
          app,
          observation({ url: 'https://github.com/owner/project-1' }),
        )
      ).id,
    ).toBe(ids[1]);
    expect(
      (
        await observed(
          app,
          observation({
            url: 'https://github.com/owner/project-2',
            viewerLogin: null,
          }),
          'legacy-region',
        )
      ).id,
    ).toBe(ids[2]);
    const gitee = await observed(
      app,
      observation({
        url: 'https://gitee.com/new-owner/renamed',
        stableId: '101',
      }),
    );
    expect(gitee.id).not.toBe(renamed.id);
    await app.close();
    const reopened = await application(name).snapshot();
    expect(
      reopened.projects.find((project) => project.id === ids[0])?.record,
    ).toEqual(renamed.record);
    expect(reopened.preferences).toEqual(migrated.preferences);
    const db = await databaseResult(indexedDB.open(name, 3));
    try {
      const setting = await databaseResult(
        db
          .transaction('settings', 'readonly')
          .objectStore('settings')
          .get('unrelated'),
      );
      expect(setting).toEqual({ id: 'unrelated', value: 'keep this setting' });
    } finally {
      db.close();
    }
  });
});
