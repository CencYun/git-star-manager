import 'fake-indexeddb/auto';
import { afterEach, expect, it, vi } from 'vitest';
import { createApplication } from '../src/application/application';
import type { AiTextProvider } from '../src/application/ai-chat-types';
import {
  PlatformAdapterError,
  type PlatformAdapter,
} from '../src/application/platform-sync';

const apps: ReturnType<typeof createApplication>[] = [];
const token = 'fixture-account-token';
function fixture(
  requestText: AiTextProvider,
  names = ['first', 'second'],
  canAccess = async () => true,
) {
  const db = crypto.randomUUID();
  const credentials = new Map<string, string>();
  let outage = false;
  const github: PlatformAdapter = {
    supportsStarredRepositories: true,
    authenticate: async () => ({ platformUserId: '1', login: 'fixture' }),
    starredPage: async () => {
      if (outage) throw new PlatformAdapterError('network');
      return {
        repositories: names.map((name, index) => ({
          url: `https://github.com/tools/${name}`,
          name,
          owner: 'tools',
          stableId: String(index + 1),
          platformDescription: `Description of ${name}`,
          topics: ['test'],
          updatedAt: null,
          starredAt: null,
        })),
        nextCursor: null,
      };
    },
  };
  function open() {
    const app = createApplication(db, {
      ai: { canAccess, requestText },
      adapters: { github, gitee: github },
      credentials: {
        get: async (id) => credentials.get(id) ?? null,
        set: async (id, value) => {
          credentials.set(id, value);
        },
        remove: async (id) => {
          credentials.delete(id);
        },
      },
    });
    apps.push(app);
    return app;
  }
  return {
    app: open(),
    open,
    setOutage(value: boolean) {
      outage = value;
    },
  };
}

afterEach(async () => {
  for (const app of apps.splice(0)) await app.close();
});

const profileInput = {
  name: 'Fixture model',
  endpoint: 'https://model.example.test/api',
  protocol: 'openai-chat',
  streaming: false,
  model: 'fixture-model',
  allowInsecureHttp: false,
  credential: { action: 'remove' },
} as const;

async function plan(
  app: ReturnType<typeof createApplication>,
  accountId: string,
) {
  const profile = await app.aiChat.saveProfile(profileInput);
  const id = crypto.randomUUID();
  const outcome = await app.aiChat.send({
    conversationId: null,
    turnId: id,
    profileId: profile.id,
    profileRevision: profile.revision,
    message: 'Write explanations for every project tagged research.',
    action: { kind: 'batch', accountIds: [accountId], fields: ['explanation'] },
  });
  expect(outcome).toEqual({ status: 'succeeded' });
  const batch = await app.aiChat.batch(id);
  expect(batch.id).toBe(id);
  return { batch, profile };
}

it('plans the complete local tag scope without sending project fields or changing records', async () => {
  const provider = vi.fn<AiTextProvider>(async () => ({
    name: 'search_local',
    input: { tags: ['research'], sort: 'name-asc' },
  }));
  const { app } = fixture(provider);
  const account = await app.connectAccount('github', token);
  await app.syncAccount(account.id);
  const [first] = (await app.search({ sort: 'name-asc' })).projects;
  if (!first) throw new Error('Missing first fixture project');
  await app.saveRecord(
    first.id,
    { note: 'Private note', explanation: '', tags: ['research'] },
    0,
  );

  const { batch, profile } = await plan(app, account.id);

  expect(batch.status).toBe('awaiting-send');
  expect(batch.scope.query.accountIds).toEqual([account.id]);
  expect(
    batch.items.map(({ project, status }) => [project.id, status]),
  ).toEqual([[first.id, 'queued']]);
  expect(batch.target.endpoint).toBe(profile.endpoint);
  expect(provider).toHaveBeenCalledTimes(1);
  expect(provider.mock.calls[0]?.[2]).toEqual([
    {
      role: 'user',
      content: 'Write explanations for every project tagged research.',
    },
  ]);
  expect(
    (await app.search({ tags: ['research'] })).projects[0]?.record.explanation,
  ).toBe('');
});

it('sends exactly the approved projects with the pinned profile and applies only selected previews', async () => {
  const provider = vi.fn<AiTextProvider>(
    async (_target, _key, messages, _signal, _emit, tool) => {
      if (tool?.name === 'search_local')
        return {
          name: 'search_local',
          input: { tags: ['research'], sort: 'name-asc' },
        };
      return {
        name: 'propose_record',
        input: {
          explanation: messages[0]?.content.includes('tools/first')
            ? 'First explanation'
            : 'Second explanation',
        },
      };
    },
  );
  const names = ['first', 'second'];
  const { app } = fixture(provider, names);
  const account = await app.connectAccount('github', token);
  const [first, second] = (await app.search({ sort: 'name-asc' })).projects;
  if (!first || !second) throw new Error('Missing tagged fixture projects');
  for (const project of [first, second]) {
    await app.saveRecord(
      project.id,
      { note: 'Unshared note', explanation: '', tags: ['research'] },
      0,
    );
  }
  const { batch, profile } = await plan(app, account.id);
  const id = batch.id;
  await expect(
    app.aiChat.reviewBatch({
      id,
      decision: 'apply',
      previewIds: [crypto.randomUUID()],
    }),
  ).rejects.toThrow('conflict');
  names.push('third');
  await app.syncAccount(account.id);
  const third = (await app.search({ text: 'third' })).projects[0];
  if (!third) throw new Error('Missing synced fixture project');
  await app.saveRecord(
    third.id,
    { note: '', explanation: '', tags: ['research'] },
    0,
  );
  await app.aiChat.saveProfile({
    ...profileInput,
    name: 'Different model',
    endpoint: 'https://other.example.test/api',
  });
  await app.aiChat.controlBatch({
    id,
    scopeRevision: batch.scopeRevision,
    command: 'start',
  });

  await vi.waitFor(async () => {
    expect((await app.aiChat.batch(id)).status).toBe('finished');
  });
  expect(provider).toHaveBeenCalledTimes(3);
  const sent = provider.mock.calls.slice(1);
  expect(sent.map(([target]) => target.endpoint)).toEqual([
    profile.endpoint,
    profile.endpoint,
  ]);
  expect(sent.map(([, , messages]) => messages[0]?.content).join()).not.toMatch(
    /Unshared note|tools\/third/,
  );
  expect(
    (await app.aiChat.batch(id)).items.map(
      (item) => item.status === 'generated' && item.suggestion.status,
    ),
  ).toEqual(['pending', 'pending']);
  expect(
    (await app.search({ tags: ['research'] })).projects.every(
      ({ record }) => !record.explanation,
    ),
  ).toBe(true);

  const [firstPreview, secondPreview] = (await app.aiChat.batch(id)).items;
  if (
    firstPreview?.status !== 'generated' ||
    secondPreview?.status !== 'generated'
  )
    throw new Error('Missing generated previews');
  const confirmation = {
    id,
    decision: 'apply' as const,
    previewIds: [firstPreview.previewId],
  };
  const result = await app.aiChat.reviewBatch(confirmation);
  expect(result.applied).toBe(1);
  await app.aiChat.reviewBatch({
    id,
    decision: 'dismiss',
    previewIds: [secondPreview.previewId],
  });
  expect((await app.aiChat.reviewBatch(confirmation)).applied).toBe(0);
  expect(
    (await app.search({ tags: ['research'], sort: 'name-asc' })).projects.map(
      ({ record, repository }) => [
        record.explanation,
        record.revision,
        repository.platformDescription,
      ],
    ),
  ).toEqual([
    ['First explanation', 2, 'Description of first'],
    ['', 1, 'Description of second'],
    ['', 1, 'Description of third'],
  ]);
});

it('pauses between groups and preserves both partial results and confirmed changes on cancellation', async () => {
  const firstGroup = Promise.withResolvers<void>();
  const secondGroup = Promise.withResolvers<void>();
  const sent: string[] = [];
  const provider: AiTextProvider = async (
    _target,
    _key,
    messages,
    signal,
    _emit,
    tool,
  ) => {
    if (tool?.name === 'search_local')
      return { name: 'search_local', input: { sort: 'name-asc' } };
    const item = messages[0]?.content.match(/tools\/(\w+)/)?.[1] ?? '';
    sent.push(item);
    if (['a', 'b', 'c'].includes(item)) {
      signal.addEventListener('abort', () => firstGroup.resolve(), {
        once: true,
      });
      await firstGroup.promise;
    }
    if (item === 'b')
      return { name: 'propose_record', input: { note: 'Unrequested field' } };
    if (item === 'd') {
      signal.addEventListener('abort', () => secondGroup.resolve(), {
        once: true,
      });
      await secondGroup.promise;
    }
    return { name: 'propose_record', input: { explanation: `About ${item}` } };
  };
  const { app } = fixture(provider, ['a', 'b', 'c', 'd']);
  const account = await app.connectAccount('github', token);
  const { batch } = await plan(app, account.id);
  const { id, scopeRevision } = batch;
  const control = (command: 'start' | 'pause' | 'resume' | 'cancel') =>
    app.aiChat.controlBatch({ id, scopeRevision, command });
  await control('start');
  await vi.waitFor(() => expect(sent).toEqual(['a', 'b', 'c']));
  expect((await control('pause')).status).toBe('pausing');
  firstGroup.resolve();
  await vi.waitFor(async () =>
    expect((await app.aiChat.batch(id)).status).toBe('paused'),
  );
  expect(sent).toEqual(['a', 'b', 'c']);
  const paused = await app.aiChat.batch(id);
  expect(paused.items.map((item) => item.status)).toEqual([
    'generated',
    'failed',
    'generated',
    'queued',
  ]);
  expect(paused.items[1]).toMatchObject({ error: 'ai-tool-invalid' });
  const preview = paused.items[0];
  if (preview?.status !== 'generated')
    throw new Error('Missing paused preview');
  await app.aiChat.reviewBatch({
    id,
    decision: 'apply',
    previewIds: [preview.previewId],
  });
  await control('resume');
  await vi.waitFor(() => expect(sent).toEqual(['a', 'b', 'c', 'd']));
  await control('cancel');
  const cancelled = await app.aiChat.batch(id);
  expect(cancelled.items[0]).toMatchObject({
    status: 'generated',
    suggestion: { status: 'applied' },
  });
  expect(cancelled.items[2]).toMatchObject({
    status: 'generated',
    suggestion: { status: 'pending' },
  });
  expect(cancelled.items[3]?.status).toBe('cancelled');
  expect(
    (await app.search({ sort: 'name-asc' })).projects.map(
      ({ record }) => record.explanation,
    ),
  ).toEqual(['About a', '', '', '']);
});

it('recovers durable previews and saved records without replaying interrupted requests', async () => {
  const sent: string[] = [];
  const provider: AiTextProvider = async (
    _target,
    _key,
    messages,
    signal,
    _emit,
    tool,
  ) => {
    if (tool?.name === 'search_local')
      return { name: 'search_local', input: { sort: 'name-asc' } };
    const item = messages[0]?.content.match(/tools\/(\w+)/)?.[1] ?? '';
    sent.push(item);
    if (item === 'c')
      await new Promise<void>((resolve) =>
        signal.addEventListener('abort', () => resolve(), { once: true }),
      );
    return { name: 'propose_record', input: { explanation: `About ${item}` } };
  };
  const { app, open } = fixture(provider, ['a', 'b', 'c', 'd']);
  const account = await app.connectAccount('github', token);
  const { batch } = await plan(app, account.id);
  const { id, scopeRevision } = batch;
  await app.aiChat.controlBatch({ id, scopeRevision, command: 'start' });
  await vi.waitFor(async () => {
    expect(
      (await app.aiChat.batch(id)).items.map((item) => item.status),
    ).toEqual(['generated', 'generated', 'running', 'queued']);
  });
  const preview = (await app.aiChat.batch(id)).items[0];
  if (preview?.status !== 'generated')
    throw new Error('Missing retained preview');
  await app.aiChat.reviewBatch({
    id,
    decision: 'apply',
    previewIds: [preview.previewId],
  });
  const observingApp = open();
  expect((await observingApp.aiChat.batch(id)).status).toBe('running');
  await app.close();

  const reopened = open();
  const recovered = await reopened.aiChat.batch(id);
  expect(recovered.status).toBe('interrupted');
  expect(recovered.items.map((item) => item.status)).toEqual([
    'generated',
    'generated',
    'interrupted',
    'queued',
  ]);
  expect(recovered.items[0]).toMatchObject({
    suggestion: { status: 'applied' },
  });
  expect(recovered.items[1]).toMatchObject({
    suggestion: { status: 'pending' },
  });
  expect(sent).toEqual(['a', 'b', 'c']);
  await reopened.aiChat.controlBatch({ id, scopeRevision, command: 'resume' });
  await vi.waitFor(async () =>
    expect((await reopened.aiChat.batch(id)).status).toBe('finished'),
  );
  expect(sent).toEqual(['a', 'b', 'c', 'd']);
  expect(
    (
      await reopened.aiChat.reviewBatch({
        id,
        decision: 'apply',
        previewIds: [preview.previewId],
      })
    ).applied,
  ).toBe(0);
  expect(
    (await reopened.search({ text: 'tools/a' })).projects[0]?.record.revision,
  ).toBe(1);
});

it('requires renewed approval after syncing and recalculating an incomplete scope', async () => {
  const provider = vi.fn<AiTextProvider>(async () => ({
    name: 'search_local',
    input: {},
  }));
  const names = ['first'];
  const { app, setOutage } = fixture(provider, names);
  const account = await app.connectAccount('github', token);
  setOutage(true);
  await app.syncAccount(account.id);
  const batch = (await plan(app, account.id)).batch;
  expect(batch.scope.completeness.incomplete).toBe(true);
  expect(batch.scope.total).toBe(1);
  names.push('second');
  setOutage(false);
  await app.syncAccount(account.id);
  const fresh = await app.aiChat.controlBatch({
    id: batch.id,
    scopeRevision: batch.scopeRevision,
    command: 'refresh',
  });
  expect(fresh.scope.total).toBe(2);
  expect(fresh.scope.completeness.incomplete).toBe(false);
  expect(fresh.status).toBe('awaiting-send');
  await expect(
    app.aiChat.controlBatch({
      id: batch.id,
      scopeRevision: batch.scopeRevision,
      command: 'start',
    }),
  ).rejects.toThrow('conflict');
  expect(provider).toHaveBeenCalledTimes(1);
});

it('blocks stale output both during generation and at confirmation, and lets the user dismiss conflicts', async () => {
  const reply = Promise.withResolvers<void>();
  const provider = vi.fn<AiTextProvider>(
    async (_target, _key, _messages, signal, _emit, tool) => {
      if (tool?.name === 'search_local')
        return { name: 'search_local', input: { sort: 'name-asc' } };
      signal.addEventListener('abort', () => reply.resolve(), { once: true });
      await reply.promise;
      return {
        name: 'propose_record',
        input: { explanation: 'Older model suggestion' },
      };
    },
  );
  const { app } = fixture(provider);
  const account = await app.connectAccount('github', token);
  const { batch } = await plan(app, account.id);
  const { id, scopeRevision } = batch;
  const [first, second] = (await app.search({ sort: 'name-asc' })).projects;
  if (!first || !second) throw new Error('Missing fixture projects');
  await app.aiChat.controlBatch({ id, scopeRevision, command: 'start' });
  await vi.waitFor(() => expect(provider).toHaveBeenCalledTimes(3));
  await app.saveRecord(
    first.id,
    { note: 'Newer note', explanation: 'Newer explanation', tags: [] },
    0,
  );
  reply.resolve();
  await vi.waitFor(async () =>
    expect((await app.aiChat.batch(id)).status).toBe('finished'),
  );
  const [alreadyStale, pending] = (await app.aiChat.batch(id)).items;
  if (alreadyStale?.status !== 'generated' || pending?.status !== 'generated')
    throw new Error('Missing fixture previews');
  expect(alreadyStale.suggestion.status).toBe('stale');
  expect(pending.suggestion.status).toBe('pending');
  await app.saveRecord(
    second.id,
    { note: 'Later note', explanation: 'Later explanation', tags: [] },
    0,
  );
  expect(
    (
      await app.aiChat.reviewBatch({
        id,
        decision: 'apply',
        previewIds: [pending.previewId],
      })
    ).applied,
  ).toBe(0);
  const [firstRefreshed, secondRefreshed] = (await app.aiChat.batch(id)).items;
  if (
    firstRefreshed?.status !== 'generated' ||
    secondRefreshed?.status !== 'generated'
  )
    throw new Error('Missing refreshed previews');
  expect(firstRefreshed.suggestion).toMatchObject({
    status: 'stale',
    changes: { explanation: { before: 'Newer explanation' } },
  });
  expect(secondRefreshed.suggestion).toMatchObject({
    status: 'stale',
    changes: { explanation: { before: 'Later explanation' } },
  });
  expect(
    (await app.search({ sort: 'name-asc' })).projects.map(({ record }) => [
      record.note,
      record.explanation,
    ]),
  ).toEqual([
    ['Newer note', 'Newer explanation'],
    ['Later note', 'Later explanation'],
  ]);
  await expect(
    app.aiChat.reviewBatch({
      id,
      decision: 'apply',
      previewIds: [pending.previewId],
    }),
  ).rejects.toThrow('not-found');
  await app.aiChat.reviewBatch({
    id,
    decision: 'dismiss',
    previewIds: [firstRefreshed.previewId],
  });
  expect(
    (
      await app.aiChat.reviewBatch({
        id,
        decision: 'apply',
        previewIds: [secondRefreshed.previewId],
      })
    ).batch.items,
  ).toMatchObject([
    { suggestion: { status: 'dismissed' } },
    { suggestion: { status: 'applied' } },
  ]);
  expect(
    (await app.search({ sort: 'name-asc' })).projects.map(({ record }) => [
      record.note,
      record.explanation,
    ]),
  ).toEqual([
    ['Newer note', 'Newer explanation'],
    ['Later note', 'Older model suggestion'],
  ]);
});

it('stops at the pinned profile version and deletes previews with their conversation', async () => {
  const provider = vi.fn<AiTextProvider>(async () => ({
    name: 'search_local',
    input: {},
  }));
  const { app } = fixture(provider);
  const account = await app.connectAccount('github', token);
  const { batch, profile } = await plan(app, account.id);
  const edited = await app.aiChat.saveProfile({
    ...profileInput,
    edit: { id: profile.id, revision: profile.revision },
    endpoint: 'https://changed.example.test/api',
  });
  await app.aiChat.controlBatch({
    id: batch.id,
    scopeRevision: batch.scopeRevision,
    command: 'start',
  });
  await vi.waitFor(async () =>
    expect(await app.aiChat.batch(batch.id)).toMatchObject({
      status: 'paused',
      error: 'ai-batch-profile',
      target: { endpoint: profile.endpoint },
    }),
  );
  expect(provider).toHaveBeenCalledTimes(1);
  expect(edited.endpoint).not.toBe(profile.endpoint);
  await app.aiChat.deleteConversation(batch.id);
  await expect(app.aiChat.batch(batch.id)).rejects.toThrow('not-found');
  expect((await app.search({})).total).toBe(2);
});

it('uses explicit local tags instead of a model filter before the scope is accepted', async () => {
  const provider = vi.fn<AiTextProvider>(async () => ({
    name: 'search_local',
    input: { tags: ['research'], hasExplanation: false },
  }));
  const { app } = fixture(provider);
  const account = await app.connectAccount('github', token);
  const [first, second] = (await app.search({ sort: 'name-asc' })).projects;
  if (!first || !second) throw new Error('Missing fixture projects');
  await app.saveRecord(
    first.id,
    { note: '', explanation: 'Already researched', tags: ['research'] },
    0,
  );
  await app.saveRecord(
    second.id,
    { note: '', explanation: '', tags: ['research'] },
    0,
  );
  const { batch } = await plan(app, account.id);
  expect(batch.scope.total).toBe(1);
  const corrected = await app.aiChat.controlBatch({
    id: batch.id,
    scopeRevision: batch.scopeRevision,
    command: 'refresh',
    localScope: { tags: ['research'] },
  });
  expect(corrected.items.map(({ project }) => project.id)).toEqual(
    expect.arrayContaining([first.id, second.id]),
  );
  expect(corrected.scope.total).toBe(2);
  expect(corrected.scope.query.hasExplanation).toBeUndefined();
  expect(corrected.scope.query.accountIds).toEqual([account.id]);
  expect(provider).toHaveBeenCalledTimes(1);
});

it('continues projects that had not reached their dispatch checkpoint when the app closed', async () => {
  const permission = Promise.withResolvers<boolean>();
  let hold = false;
  let permissionChecks = 0;
  const provider = vi.fn<AiTextProvider>(
    async (_target, _key, _messages, _signal, _emit, tool) =>
      tool?.name === 'search_local'
        ? { name: 'search_local', input: {} }
        : {
            name: 'propose_record',
            input: { explanation: 'Generated explanation' },
          },
  );
  const { app, open } = fixture(provider, ['a', 'b', 'c'], async () => {
    if (hold && ++permissionChecks > 1) return permission.promise;
    return true;
  });
  const account = await app.connectAccount('github', token);
  const { batch } = await plan(app, account.id);
  const { id, scopeRevision } = batch;
  hold = true;
  await app.aiChat.controlBatch({ id, scopeRevision, command: 'start' });
  await vi.waitFor(() => expect(permissionChecks).toBe(4));
  expect((await app.aiChat.batch(id)).items.map((item) => item.status)).toEqual(
    ['queued', 'queued', 'queued'],
  );
  const closing = app.close();
  permission.resolve(true);
  await closing;
  expect(provider).toHaveBeenCalledTimes(1);
  const reopened = open();
  expect((await reopened.aiChat.batch(id)).status).toBe('interrupted');
  hold = false;
  await reopened.aiChat.controlBatch({ id, scopeRevision, command: 'resume' });
  await vi.waitFor(async () =>
    expect((await reopened.aiChat.batch(id)).status).toBe('finished'),
  );
  expect(
    (await reopened.aiChat.batch(id)).items.map((item) => item.status),
  ).toEqual(['generated', 'generated', 'generated']);
  expect(provider).toHaveBeenCalledTimes(4);
});
