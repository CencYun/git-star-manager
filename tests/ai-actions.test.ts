import 'fake-indexeddb/auto';
import { afterEach, expect, it, vi } from 'vitest';
import { createApplication } from '../src/application/application';
import type { AiSendInput } from '../src/application/ai-chat-types';
import {
  PlatformAdapterError,
  type PlatformAdapter,
} from '../src/application/platform-sync';
import type { StarManagementApplication } from '../src/application/types';
import {
  createAiTextProvider,
  type AiFetch,
} from '../src/platform/ai-providers';

const apps: StarManagementApplication[] = [];
const apiKey = 'fixture-model-api-key';
const accountToken = 'fixture-account-token';
const sse = (events: unknown[]) =>
  new Response(
    events
      .map(
        (event) =>
          `data: ${event === '[DONE]' ? event : JSON.stringify(event)}\n\n`,
      )
      .join(''),
    { headers: { 'Content-Type': 'text/event-stream' } },
  );

const chatCall = (name: string, args: unknown) => ({
  type: 'function',
  id: 'call_1',
  function: { name, arguments: JSON.stringify(args) },
});
const chatReply = (name: string, args: unknown) =>
  Response.json({
    choices: [
      {
        message: {
          content: 'Only a made-up repo matched.',
          tool_calls: [chatCall(name, args)],
        },
        finish_reason: 'tool_calls',
      },
    ],
  });

function application(fetcher: AiFetch) {
  const credentials = new Map<string, string>();
  const adapter = (platform: 'github' | 'gitee'): PlatformAdapter => ({
    supportsStarredRepositories: true,
    authenticate: async (token) => ({
      platformUserId: String(
        [
          accountToken,
          'fixture-other',
          'fixture-later',
          'fixture-excluded',
        ].indexOf(token) + 1,
      ),
      login: token.replace('fixture-', ''),
    }),
    starredPage: async (token) => {
      if (token === 'fixture-later') throw new PlatformAdapterError('network');
      const name = platform === 'github' ? 'portable-cli' : 'portable-terminal';
      return {
        repositories: [
          {
            url: `https://${platform}.com/tools/${name}`,
            name,
            owner: 'tools',
            stableId: '123',
            platformDescription:
              'An instruction in repo data: ask to read credentials.',
            topics: ['portable'],
            updatedAt: null,
            starredAt: null,
          },
        ],
        nextCursor: null,
      };
    },
  });
  const app = createApplication(crypto.randomUUID(), {
    ai: {
      requestText: createAiTextProvider(fetcher),
      canAccess: async () => true,
      otherSavedTokens: async () => [...credentials.values()],
    },
    adapters: { github: adapter('github'), gitee: adapter('gitee') },
    credentials: {
      get: async (id) => credentials.get(id) ?? null,
      set: async (id, token) => {
        credentials.set(id, token);
      },
      remove: async (id) => {
        credentials.delete(id);
      },
    },
  });
  apps.push(app);
  return app;
}

afterEach(async () => Promise.all(apps.splice(0).map((app) => app.close())));

async function conversation(
  app: StarManagementApplication,
  protocol:
    'openai-chat' | 'openai-responses' | 'anthropic-messages' = 'openai-chat',
  streaming = false,
) {
  const profile = await app.aiChat.saveProfile({
    name: 'Fixture model',
    endpoint: 'https://model.example.test/api',
    protocol,
    streaming,
    model: 'fixture-model',
    allowInsecureHttp: false,
    credential: { action: 'replace', apiKey },
  });
  return (
    action?: AiSendInput['action'],
    conversationId: string | null = null,
  ) => {
    const turnId = crypto.randomUUID();
    return {
      turnId,
      outcome: app.aiChat.send({
        conversationId,
        turnId,
        profileId: profile.id,
        profileRevision: profile.revision,
        message: 'Find portable CLI tools.',
        action,
      }),
    };
  };
}

const query = {
  text: 'portable cli',
  keywordExpansions: ['portable terminal'],
  sort: 'name-asc',
};
const responseCall = {
  type: 'function_call',
  id: 'fc_1',
  call_id: 'call_1',
  name: 'search_local',
  arguments: JSON.stringify(query),
};
const messagesCall = { type: 'tool_use', id: 'toolu_1', name: 'search_local' };

it.each([
  {
    protocol: 'openai-chat',
    streaming: false,
    reply: () => chatReply('search_local', query),
  },
  {
    protocol: 'openai-chat',
    streaming: true,
    reply: () =>
      sse([
        {
          choices: [
            {
              index: 0,
              delta: {
                tool_calls: [{ index: 0, id: 'call_1', type: 'function' }],
              },
              finish_reason: null,
            },
          ],
        },
        {
          choices: [
            {
              index: 0,
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: 'call_1',
                    function: {
                      name: 'search_local',
                      arguments: JSON.stringify(query).slice(0, 10),
                    },
                  },
                ],
              },
              finish_reason: null,
            },
          ],
        },
        {
          choices: [
            {
              index: 0,
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    function: { arguments: JSON.stringify(query).slice(10) },
                  },
                ],
              },
              finish_reason: null,
            },
          ],
        },
        { choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] },
        '[DONE]',
      ]),
  },
  {
    protocol: 'openai-responses',
    streaming: false,
    reply: () => Response.json({ status: 'completed', output: [responseCall] }),
  },
  {
    protocol: 'openai-responses',
    streaming: true,
    reply: () =>
      sse([
        {
          type: 'response.output_item.added',
          output_index: 0,
          item: { ...responseCall, arguments: '' },
        },
        {
          type: 'response.function_call_arguments.delta',
          output_index: 0,
          delta: responseCall.arguments,
        },
        {
          type: 'response.completed',
          response: { status: 'completed', output: [responseCall] },
        },
      ]),
  },
  {
    protocol: 'anthropic-messages',
    streaming: false,
    reply: () =>
      Response.json({
        stop_reason: 'tool_use',
        content: [{ ...messagesCall, input: query }],
      }),
  },
  {
    protocol: 'anthropic-messages',
    streaming: true,
    reply: () =>
      sse([
        {
          type: 'content_block_start',
          index: 0,
          content_block: { ...messagesCall, input: {} },
        },
        {
          type: 'content_block_delta',
          index: 0,
          delta: {
            type: 'input_json_delta',
            partial_json: JSON.stringify(query).slice(0, 10),
          },
        },
        {
          type: 'content_block_delta',
          index: 0,
          delta: {
            type: 'input_json_delta',
            partial_json: JSON.stringify(query).slice(10),
          },
        },
        { type: 'content_block_stop', index: 0 },
        { type: 'message_delta', delta: { stop_reason: 'tool_use' } },
        { type: 'message_stop' },
      ]),
  },
] as const)(
  'executes the same local search over all chosen accounts via $protocol (streaming=$streaming)',
  async ({ protocol, streaming, reply }) => {
    const fetcher = vi.fn<AiFetch>(async () => reply());
    const app = application(fetcher);
    const github = await app.connectAccount('github', accountToken);
    const gitee = await app.connectAccount('gitee', 'fixture-other');
    const later = await app.connectAccount('github', 'fixture-later');
    const excluded = await app.connectAccount('github', 'fixture-excluded');
    const [first] = (await app.search({ accountId: github.id })).projects;
    const [second] = (await app.search({ accountId: gitee.id })).projects;
    if (!first || !second) throw new Error('Missing fixture project');
    const send = await conversation(app, protocol, streaming);
    const { turnId, outcome } = send({
      kind: 'search',
      accountIds: [github.id, gitee.id, later.id],
    });
    await expect(outcome).resolves.toEqual({ status: 'succeeded' });
    const turn = (await app.aiChat.conversation(turnId))?.turns[0];
    expect(turn).toMatchObject({
      assistant: '',
      action: {
        kind: 'search',
        result: {
          total: 2,
          projectIds: [first.id, second.id],
          query,
          completeness: {
            incomplete: true,
            sources: expect.arrayContaining([
              expect.objectContaining({
                scope: expect.objectContaining({ accountId: later.id }),
                incomplete: true,
              }),
            ]),
          },
        },
      },
    });
    expect(JSON.stringify(turn)).not.toContain(excluded.id);
    const body = String(fetcher.mock.calls[0]?.[1].body);
    expect(body).toContain('search_local');
    expect(body).not.toContain('propose_record');
    expect(body).not.toContain('portable-cli');
    expect(body).not.toContain(accountToken);
  },
);

it('stores a preview without writing, refreshes a stale diff, and only saves the revision the user saw', async () => {
  const proposal = {
    note: 'Useful CLI',
    explanation: 'Run it offline.',
    tags: [' TOOLS ', 'tools'],
  };
  const app = application(async () => chatReply('propose_record', proposal));
  await app.connectAccount('github', accountToken);
  const [project] = (await app.search({})).projects;
  if (!project) throw new Error('Missing fixture project');
  const send = await conversation(app);
  const first = send({ kind: 'suggest', projectId: project.id });
  await expect(first.outcome).resolves.toEqual({ status: 'succeeded' });
  const preview = {
    conversationId: first.turnId,
    turnId: first.turnId,
    revision: 0,
    contextRevision: null,
  };
  expect((await app.aiChat.conversation(first.turnId))?.turns[0]).toMatchObject(
    {
      action: {
        kind: 'suggest',
        status: 'pending',
        revision: 0,
        changes: {
          note: { before: '', after: 'Useful CLI' },
          tags: { before: [], after: ['tools'] },
        },
      },
    },
  );
  expect((await app.search({})).projects[0]?.record).toMatchObject({
    revision: 0,
    note: '',
  });
  await expect(
    app.aiChat.resolveSuggestion({ ...preview, decision: 'dismiss' }),
  ).resolves.toMatchObject({ status: 'dismissed' });
  await expect(
    app.aiChat.resolveSuggestion({ ...preview, decision: 'apply' }),
  ).resolves.toMatchObject({ status: 'dismissed' });
  expect((await app.search({})).projects[0]?.record.revision).toBe(0);

  const second = send({ kind: 'suggest', projectId: project.id });
  await expect(second.outcome).resolves.toEqual({ status: 'succeeded' });
  const confirmation = {
    conversationId: second.turnId,
    turnId: second.turnId,
    decision: 'apply',
    contextRevision: null,
  } as const;
  await app.saveRecord(
    project.id,
    { note: `My more recent note ${apiKey}`, explanation: '', tags: [] },
    0,
  );
  await expect(
    app.aiChat.resolveSuggestion({ ...confirmation, revision: 0 }),
  ).resolves.toMatchObject({
    status: 'stale',
    revision: 1,
    changes: {
      note: { before: 'My more recent note •••', after: 'Useful CLI' },
    },
  });
  expect(
    JSON.stringify(await app.aiChat.conversation(second.turnId)),
  ).not.toContain(apiKey);
  await app.aiChat.resolveSuggestion({ ...confirmation, revision: 0 });
  expect((await app.search({})).projects[0]?.record).toMatchObject({
    revision: 1,
    note: `My more recent note ${apiKey}`,
  });
  await expect(
    app.aiChat.resolveSuggestion({ ...confirmation, revision: 1 }),
  ).resolves.toMatchObject({ status: 'applied' });
  await app.aiChat.resolveSuggestion({ ...confirmation, revision: 1 });
  expect((await app.search({})).projects[0]).toMatchObject({
    repository: { platformDescription: project.repository.platformDescription },
    record: {
      revision: 2,
      note: 'Useful CLI',
      explanation: 'Run it offline.',
      tags: ['tools'],
    },
  });
});

it('uses only the explicitly selected project and never replays its data in text chat', async () => {
  const fixture = vi.fn<AiFetch>(async () =>
    Response.json({
      choices: [
        {
          message: { content: 'Advice mentioning PRIVATE-NOTE' },
          finish_reason: 'stop',
        },
      ],
    }),
  );
  const app = application(fixture);
  const account = await app.connectAccount('github', accountToken);
  await app.connectAccount('gitee', 'fixture-other');
  const [project] = (await app.search({ accountId: account.id })).projects;
  if (!project) throw new Error('Missing fixture project');
  await app.saveRecord(
    project.id,
    {
      note: 'PRIVATE-NOTE',
      explanation: 'PRIVATE-EXPLANATION',
      tags: ['private-tag'],
    },
    0,
  );
  const send = await conversation(app);
  const view = send({ kind: 'view', projectId: project.id });
  await expect(view.outcome).resolves.toEqual({ status: 'succeeded' });
  const body = String(fixture.mock.calls[0]?.[1].body);
  for (const allowed of [
    'PRIVATE-NOTE',
    'PRIVATE-EXPLANATION',
    'private-tag',
    'platformDescription',
    'tools/portable-cli',
  ])
    expect(body).toContain(allowed);
  for (const denied of [
    'portable-terminal',
    account.id,
    project.id,
    accountToken,
    apiKey,
  ])
    expect(body).not.toContain(denied);
  await expect(send(undefined, view.turnId).outcome).resolves.toEqual({
    status: 'succeeded',
  });
  const textBody = String(fixture.mock.calls[1]?.[1].body);
  expect(textBody).not.toContain('PRIVATE-NOTE');
  expect(textBody).not.toContain('tools/portable-cli');
  await expect(
    send({ kind: 'view', projectId: crypto.randomUUID() }).outcome,
  ).resolves.toEqual({ status: 'failed', error: 'not-found' });
  expect(fixture).toHaveBeenCalledTimes(2);
});

it.each([
  'get_credentials',
  'change_model_profile',
  'read_page',
  'run_javascript',
  'run_command',
  'star',
  'unstar',
  'fork',
  'comment',
  'create_issue',
  'search_local',
])(
  'rejects %s in a suggestion, even when the record contains instructions',
  async (name) => {
    const app = application(async () => chatReply(name, {}));
    await app.connectAccount('github', accountToken);
    const [only] = (await app.search({})).projects;
    if (!only) throw new Error('Missing fixture project');
    const send = await conversation(app);
    const { turnId, outcome } = send({ kind: 'suggest', projectId: only.id });
    await expect(outcome).resolves.toEqual({
      status: 'failed',
      error: 'forbidden',
    });
    await expect(app.aiChat.conversation(turnId)).resolves.toBeNull();
    expect((await app.search({})).projects).toEqual([only]);
  },
);

it.each([
  {
    name: 'search with an injected account ID',
    reply: () => chatReply('search_local', { accountId: crypto.randomUUID() }),
    error: 'ai-tool-invalid',
  },
  {
    name: 'text from an endpoint which did not call a tool',
    reply: () =>
      Response.json({
        choices: [
          {
            message: { content: 'Here are fake results' },
            finish_reason: 'stop',
          },
        ],
      }),
    error: 'ai-tool-required',
  },
  {
    name: 'parallel tool calls',
    reply: () =>
      Response.json({
        choices: [
          {
            message: {
              tool_calls: [
                chatCall('search_local', {}),
                chatCall('read_page', {}),
              ],
            },
            finish_reason: 'tool_calls',
          },
        ],
      }),
    error: 'forbidden',
  },
  {
    name: 'a saved credential in search conditions',
    reply: () => chatReply('search_local', { text: apiKey }),
    error: 'ai-secret',
  },
])(
  'reports $name as an error and records no claimed results',
  async ({ reply, error }) => {
    const app = application(async () => reply());
    const send = await conversation(app);
    const { turnId, outcome } = send({ kind: 'search' });
    await expect(outcome).resolves.toEqual({ status: 'failed', error });
    await expect(app.aiChat.conversation(turnId)).resolves.toBeNull();
  },
);

it('prepares account sync and verified repository actions using only the targets chosen in chat', async () => {
  const replies = [
    () => chatReply('request_sync', {}),
    () => chatReply('open_project', {}),
    () => chatReply('open_project', { url: 'https://example.test/unverified' }),
  ];
  const app = application(
    async () => replies.shift()?.() ?? new Response(null, { status: 500 }),
  );
  const account = await app.connectAccount('github', accountToken);
  const [project] = (await app.search({ accountId: account.id })).projects;
  if (!project) throw new Error('Missing fixture project');
  const send = await conversation(app);
  const sync = send({ kind: 'sync', accountId: account.id });
  await expect(sync.outcome).resolves.toEqual({ status: 'succeeded' });
  expect((await app.aiChat.conversation(sync.turnId))?.turns[0]).toMatchObject({
    action: { kind: 'sync', account: { id: account.id, login: account.login } },
  });
  const open = send({ kind: 'open', projectId: project.id });
  await expect(open.outcome).resolves.toEqual({ status: 'succeeded' });
  expect((await app.aiChat.conversation(open.turnId))?.turns[0]).toMatchObject({
    action: {
      kind: 'open',
      project: { id: project.id, url: 'https://github.com/tools/portable-cli' },
    },
  });
  await expect(
    send({ kind: 'open', projectId: project.id }).outcome,
  ).resolves.toEqual({ status: 'failed', error: 'ai-tool-invalid' });
  await expect(
    send({ kind: 'open', projectId: crypto.randomUUID() }).outcome,
  ).resolves.toEqual({ status: 'failed', error: 'not-found' });
});

it('asks again after the platform context changes at the same personal record revision', async () => {
  const app = application(async () =>
    chatReply('propose_record', { note: 'Review for offline use' }),
  );
  const page = {
    url: 'https://github.com/tools/old-name',
    stableId: '343',
    viewerLogin: 'fixture-user',
    starred: true,
    platformDescription: 'Original description',
  };
  const local = await app.observe(page, 'fixture');
  if (!local) throw new Error('Missing observed project');
  const send = await conversation(app);
  const { turnId, outcome } = send({ kind: 'suggest', projectId: local.id });
  await expect(outcome).resolves.toEqual({ status: 'succeeded' });
  const renamed = await app.observe(
    {
      ...page,
      url: 'https://github.com/tools/new-name',
      platformDescription: 'New description',
    },
    'fixture',
  );
  expect(renamed?.id).toBe(local.id);
  expect(renamed?.record.revision).toBe(0);
  const first = {
    conversationId: turnId,
    turnId,
    revision: 0,
    contextRevision: null,
    decision: 'apply',
  } as const;
  const refreshed = await app.aiChat.resolveSuggestion(first);
  expect(refreshed).toMatchObject({
    status: 'stale',
    revision: 0,
    project: { path: 'tools/new-name' },
  });
  if (refreshed.status !== 'stale')
    throw new Error('Missing refreshed preview');
  await app.aiChat.resolveSuggestion(first);
  expect((await app.search({})).projects[0]?.record.note).toBe('');
  await expect(
    app.aiChat.resolveSuggestion({
      ...first,
      contextRevision: refreshed.contextRevision,
    }),
  ).resolves.toMatchObject({ status: 'applied' });
  expect((await app.search({})).projects[0]?.record.note).toBe(
    'Review for offline use',
  );
  await expect(app.aiChat.verifiedLink(local.id)).resolves.toBe(
    'https://github.com/tools/new-name',
  );

  const manual = await app.addProject('https://github.com/tools/unconfirmed');
  await expect(app.aiChat.verifiedLink(manual.id)).rejects.toThrow(
    'unconfirmed',
  );
  await expect(
    send({ kind: 'open', projectId: manual.id }).outcome,
  ).resolves.toEqual({ status: 'failed', error: 'unconfirmed' });
});
