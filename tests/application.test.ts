import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { createApplication } from '../src/application/application';
import type {
  PageObservation,
  StarManagementApplication,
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
  viewerLogin: 'Alice',
  starred: true,
  ...overrides,
});
afterEach(async () => {
  await Promise.all(opened.splice(0).map((app) => app.close()));
});

describe('Star Management Application', () => {
  it('reopens persisted personal content separately from platform metadata and normalizes only tag formatting', async () => {
    const name = crypto.randomUUID();
    const first = application(name);
    const project = await first.observe(observation(), 'tab-a');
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
    const alice = await app.observe(observation(), 'tab-a');
    const sameAlice = await app.observe(
      observation({ viewerLogin: ' ALICE ' }),
      'tab-b',
    );
    const bob = await app.observe(observation({ viewerLogin: 'bob' }), 'tab-a');
    const unknownA = await app.observe(
      observation({ viewerLogin: null }),
      'unknown-a',
    );
    const unknownB = await app.observe(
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
    const first = await app.observe(
      observation({
        url: 'https://github.com/Owner/Project.git/?tab=readme#intro',
      }),
      'a',
    );
    const same = await app.observe(observation(), 'a');
    const different = await app.observe(
      observation({ url: 'https://github.com/another/project' }),
      'a',
    );
    expect(first.repository.url).toBe('https://github.com/owner/project');
    expect(same.id).toBe(first.id);
    expect(different.id).not.toBe(first.id);
  });

  it('backfills stable identity and follows a rename without replacing personal content', async () => {
    const app = application();
    const initial = await app.observe(observation(), 'a');
    await app.saveRecord(
      initial.id,
      { note: 'Keep me', explanation: 'Personal', tags: ['saved'] },
      0,
    );
    await app.observe(observation({ stableId: '101' }), 'a');
    const renamed = await app.observe(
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
    const first = await app.observe(observation({ stableId: '101' }), 'a');
    await app.saveRecord(
      first.id,
      { note: 'Original repository', explanation: '', tags: [] },
      0,
    );
    const reused = await app.observe(observation({ stableId: '202' }), 'a');
    expect(reused.id).not.toBe(first.id);
    expect(reused.record.note).toBe('');
    expect(
      (await app.snapshot()).projects.find((p) => p.id === first.id)?.record
        .note,
    ).toBe('Original repository');
  });
  it('keeps multiple URL-identified repositories in the same pending-account scope', async () => {
    const app = application();
    const first = await app.observe(
      observation({ url: 'https://github.com/owner/first' }),
      'a',
    );
    const second = await app.observe(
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
    const project = await app.observe(observation(), 'a');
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
    const project = await left.observe(observation(), 'a');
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

  it('creates manual entries only as unclaimed and unconfirmed and persists language/theme', async () => {
    const name = crypto.randomUUID();
    const app = application(name);
    const local = await app.addProject('https://github.com/owner/project');
    await app.setPreferences({ locale: 'en', theme: 'dark' });
    const snapshot = await application(name).snapshot();
    expect(local.scope.kind).toBe('unclaimed');
    expect(local.starState).toBe('unconfirmed');
    expect(snapshot.preferences).toEqual({ locale: 'en', theme: 'dark' });
  });

  it('rejects off-platform URLs and invalid observations before they can create records', async () => {
    const app = application();
    await expect(
      app.addProject('https://github.com.evil.test/owner/project'),
    ).rejects.toThrow('invalid');
    await expect(
      app.addProject('https://github.com/owner/project/issues'),
    ).rejects.toThrow('invalid');
    await expect(
      app.observe(
        { ...observation(), starred: false } as unknown as PageObservation,
        'a',
      ),
    ).rejects.toThrow('invalid');
    expect((await app.snapshot()).projects).toEqual([]);
  });
});
