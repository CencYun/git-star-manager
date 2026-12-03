import 'fake-indexeddb/auto';
import { afterEach, expect, it, vi } from 'vitest';
import { createApplication } from '../src/application/application';
import { createAiTextProvider } from '../src/platform/ai-providers';
import type { StarManagementApplication } from '../src/application/types';

const opened: StarManagementApplication[] = [];
const apiKey = 'fixture-only-private-model-key';
const chatEndpoint = 'https://chat.example.test/v1/chat/completions';
const profileInput = {
  name: 'Text model',
  protocol: 'openai-chat',
  endpoint: chatEndpoint,
  model: 'fixture-model',
  streaming: false,
  allowInsecureHttp: false,
  credential: { action: 'replace', apiKey },
} as const;

type FixtureRequest = (
  endpoint: string,
  init: RequestInit,
) => Promise<Response>;

function application(
  fixture: FixtureRequest,
  name = crypto.randomUUID(),
  canAccess: (pattern: string) => Promise<boolean> = async () => true,
  otherSavedTokens?: () => Promise<string[]>,
) {
  const app = createApplication(name, {
    ai: {
      requestText: createAiTextProvider(fixture),
      canAccess,
      otherSavedTokens,
    },
  });
  opened.push(app);
  return app;
}

afterEach(async () => {
  await Promise.all(opened.splice(0).map((app) => app.close()));
});

it('selects a named Chat profile and saves a text exchange locally without including Star data or credentials', async () => {
  const fixture = vi.fn<FixtureRequest>(async () =>
    Response.json({
      choices: [
        { message: { content: 'Use a CLI tag.' }, finish_reason: 'stop' },
      ],
    }),
  );
  const app = application(fixture);
  await app.observe(
    {
      url: 'https://github.com/local-only/private-project',
      stableId: '111',
      platformDescription: null,
      viewerLogin: 'alice',
      starred: true,
    },
    'fixture',
  );
  const profile = await app.aiChat.saveProfile(profileInput);
  await app.aiChat.saveProfile({ ...profileInput, name: 'Other model' });
  expect(await app.aiChat.profiles()).toHaveLength(2);
  expect(JSON.stringify(await app.aiChat.profiles())).not.toContain(apiKey);

  const turnId = crypto.randomUUID();
  await expect(
    app.aiChat.send({
      conversationId: null,
      turnId,
      profileId: profile.id,
      profileRevision: profile.revision,
      message: 'How can I organize command-line projects?',
    }),
  ).resolves.toEqual({ status: 'succeeded' });
  const [endpoint, init] = fixture.mock.calls[0] ?? [];
  expect(endpoint).toBe(chatEndpoint);
  expect(new Headers(init?.headers).get('authorization')).toBe(
    `Bearer ${apiKey}`,
  );
  expect(init?.credentials).toBe('omit');
  expect(init?.redirect).toBe('manual');
  expect(JSON.parse(String(init?.body))).toMatchObject({
    model: 'fixture-model',
    stream: false,
    store: false,
    messages: [
      { role: 'system', content: expect.stringContaining('Star Manager') },
      { role: 'user', content: 'How can I organize command-line projects?' },
    ],
  });
  expect(init?.body).not.toContain('private-project');
  expect(init?.body).not.toContain(apiKey);
  expect(await app.aiChat.conversation(turnId)).toMatchObject({
    turns: [
      {
        id: turnId,
        status: 'succeeded',
        assistant: 'Use a CLI tag.',
        target: { endpoint: chatEndpoint },
      },
    ],
  });
  const backup = JSON.stringify(
    await app.exportBackup([
      { platform: 'github', kind: 'pending-account', login: 'alice' },
    ]),
  );
  expect(backup).not.toContain('Use a CLI tag.');
  expect(backup).not.toContain(apiKey);
});

const encoder = new TextEncoder();
const sseHeaders = { 'content-type': 'text/event-stream; charset=utf-8' };
const event = (data: unknown) => `data: ${JSON.stringify(data)}\r\n\r\n`;
const chatDelta = (content: string) =>
  event({ choices: [{ index: 0, delta: { content }, finish_reason: null }] });
const chatEnd =
  event({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }) +
  'data: [DONE]\r\n\r\n';

function chunkedSse(payload: string) {
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        const bytes = encoder.encode(payload);
        for (let i = 0; i < bytes.length; i += 7)
          controller.enqueue(bytes.slice(i, i + 7));
        controller.close();
      },
    }),
    { headers: sseHeaders },
  );
}

function heldSse(partial: string) {
  const cancel = vi.fn();
  const response = new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(partial));
      },
      cancel,
    }),
    { headers: sseHeaders },
  );
  return {
    response,
    cancel,
  };
}

it.each([
  {
    protocol: 'openai-chat',
    path: '/v1/chat/completions',
    stream: chatDelta('你好') + chatDelta('，Star') + chatEnd,
    body: {
      store: false,
      messages: [
        { role: 'system' },
        { role: 'user', content: 'Text question' },
      ],
    },
    auth: ['authorization', `Bearer ${apiKey}`],
  },
  {
    protocol: 'openai-responses',
    path: '/v1/responses',
    stream:
      'event: response.output_text.delta\r\n' +
      event({ type: 'response.output_text.delta', delta: '你好' }) +
      event({ type: 'response.output_text.delta', delta: '，Star' }) +
      event({
        type: 'response.completed',
        response: {
          status: 'completed',
          output: [
            {
              type: 'message',
              role: 'assistant',
              content: [{ type: 'output_text', text: '你好，Star' }],
            },
          ],
        },
      }),
    body: {
      store: false,
      instructions: expect.stringContaining('Star Manager'),
      input: [{ role: 'user', content: 'Text question' }],
    },
    auth: ['authorization', `Bearer ${apiKey}`],
  },
  {
    protocol: 'anthropic-messages',
    path: '/v1/messages',
    stream:
      event({
        type: 'message_start',
        message: { role: 'assistant', content: [] },
      }) +
      event({
        type: 'content_block_start',
        index: 0,
        content_block: { type: 'text', text: '' },
      }) +
      event({
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'text_delta', text: '你好' },
      }) +
      event({
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'text_delta', text: '，Star' },
      }) +
      event({ type: 'content_block_stop', index: 0 }) +
      event({ type: 'message_delta', delta: { stop_reason: 'end_turn' } }) +
      event({ type: 'message_stop' }),
    body: {
      system: expect.stringContaining('Star Manager'),
      max_tokens: 4096,
      messages: [{ role: 'user', content: 'Text question' }],
    },
    auth: ['x-api-key', apiKey],
  },
] as const)(
  'streams text and completes only on the $protocol terminal event',
  async ({ protocol, path, stream, body, auth }) => {
    const fixture = vi.fn<FixtureRequest>(async () =>
      chunkedSse(': keepalive\r\n\r\n' + stream),
    );
    const app = application(fixture);
    const profile = await app.aiChat.saveProfile({
      ...profileInput,
      protocol,
      endpoint: 'https://ai.example.test' + path,
      streaming: true,
    });
    const turnId = crypto.randomUUID();
    await expect(
      app.aiChat.send({
        conversationId: null,
        turnId,
        profileId: profile.id,
        profileRevision: profile.revision,
        message: 'Text question',
      }),
    ).resolves.toEqual({ status: 'succeeded' });
    const [endpoint, init] = fixture.mock.calls[0] ?? [];
    expect(endpoint).toBe('https://ai.example.test' + path);
    expect(JSON.parse(String(init?.body))).toMatchObject({
      ...body,
      stream: true,
    });
    expect(new Headers(init?.headers).get(auth[0])).toBe(auth[1]);
    if (protocol === 'anthropic-messages')
      expect(new Headers(init?.headers).get('anthropic-version')).toBe(
        '2023-06-01',
      );
    expect((await app.aiChat.conversation(turnId))?.turns).toMatchObject([
      { assistant: '你好，Star', status: 'succeeded' },
    ]);
  },
);

it('keeps partial text and reports a truncated stream without treating an incomplete exchange as successful', async () => {
  const app = application(async () => chunkedSse(chatDelta('Partial answer')));
  const profile = await app.aiChat.saveProfile({
    ...profileInput,
    streaming: true,
  });
  const turnId = crypto.randomUUID();
  await expect(
    app.aiChat.send({
      conversationId: null,
      turnId,
      profileId: profile.id,
      profileRevision: profile.revision,
      message: 'Request',
    }),
  ).resolves.toEqual({ status: 'failed', error: 'ai-stream-truncated' });
  expect((await app.aiChat.conversation(turnId))?.turns).toMatchObject([
    {
      assistant: 'Partial answer',
      status: 'failed',
      error: 'ai-stream-truncated',
    },
  ]);
});

it('cancels reading the network stream and preserves only received text without echoing the key', async () => {
  const held = heldSse(
    chatDelta('Already received ') + chatDelta(apiKey.slice(0, 12)),
  );
  const app = application(async () => held.response);
  const profile = await app.aiChat.saveProfile({
    ...profileInput,
    streaming: true,
  });
  const turnId = crypto.randomUUID();
  const sending = app.aiChat.send({
    conversationId: null,
    turnId,
    profileId: profile.id,
    profileRevision: profile.revision,
    message: 'Request',
  });
  await vi.waitFor(async () =>
    expect((await app.aiChat.conversation(turnId))?.turns).toMatchObject([
      { assistant: 'Already received ', status: 'running' },
    ]),
  );
  await app.aiChat.cancel(turnId, turnId);
  await expect(sending).resolves.toEqual({ status: 'cancelled' });
  expect(held.cancel).toHaveBeenCalledOnce();
  expect((await app.aiChat.conversation(turnId))?.turns).toMatchObject([
    { assistant: 'Already received ', status: 'cancelled' },
  ]);
});

function chatReply(content: string) {
  return Response.json({
    choices: [{ message: { content }, finish_reason: 'stop' }],
  });
}

it.each([
  { status: 401, error: 'unauthorized' },
  { status: 429, error: 'rate-limited' },
  { status: 422, error: 'ai-capability' },
  { status: 307, error: 'ai-redirect' },
])(
  'reports HTTP $status without retrying, saving the prompt, or retaining provider diagnostics',
  async ({ status, error }) => {
    const fixture = vi.fn<FixtureRequest>(
      async () =>
        new Response(`Private diagnostics with ${apiKey}`, {
          status,
          headers: { location: 'https://unexpected.example.test/collect' },
        }),
    );
    const app = application(fixture);
    const profile = await app.aiChat.saveProfile(profileInput);
    const turnId = crypto.randomUUID();
    await expect(
      app.aiChat.send({
        conversationId: null,
        turnId,
        profileId: profile.id,
        profileRevision: profile.revision,
        message: 'Private question',
      }),
    ).resolves.toEqual({ status: 'failed', error });
    expect(fixture).toHaveBeenCalledTimes(1);
    expect(await app.aiChat.conversation(turnId)).toBeNull();
    expect(await app.aiChat.conversations()).toEqual([]);
  },
);

it('classifies a Responses stream failure without recording provider diagnostics', async () => {
  const app = application(async () =>
    chunkedSse(
      event({ type: 'response.output_text.delta', delta: 'Usable part' }) +
        event({
          type: 'response.failed',
          response: {
            status: 'failed',
            error: {
              code: 'rate_limit_exceeded',
              message: 'Diagnostics with private request',
            },
          },
        }),
    ),
  );
  const profile = await app.aiChat.saveProfile({
    ...profileInput,
    protocol: 'openai-responses',
    streaming: true,
  });
  const turnId = crypto.randomUUID();
  await expect(
    app.aiChat.send({
      conversationId: null,
      turnId,
      profileId: profile.id,
      profileRevision: profile.revision,
      message: 'Request',
    }),
  ).resolves.toEqual({ status: 'failed', error: 'rate-limited' });
  const conversation = await app.aiChat.conversation(turnId);
  expect(conversation?.turns).toMatchObject([
    { assistant: 'Usable part', status: 'failed', error: 'rate-limited' },
  ]);
  expect(JSON.stringify(conversation)).not.toContain('Diagnostics');
});

it('presents a streaming capability mismatch without falling back to a different mode', async () => {
  const fixture = vi.fn<FixtureRequest>(async () => chatReply('JSON only'));
  const app = application(fixture);
  const profile = await app.aiChat.saveProfile({
    ...profileInput,
    streaming: true,
  });
  const turnId = crypto.randomUUID();
  await expect(
    app.aiChat.send({
      conversationId: null,
      turnId,
      profileId: profile.id,
      profileRevision: profile.revision,
      message: 'Request',
    }),
  ).resolves.toEqual({ status: 'failed', error: 'ai-capability' });
  expect(fixture).toHaveBeenCalledTimes(1);
  expect(await app.aiChat.conversation(turnId)).toBeNull();
});

it.each([
  'http://public.example.test/v1/chat',
  'https://user:secret@example.test/v1/chat',
  'https://example.test/v1/chat?key=secret',
  'https://*.example.test/v1/chat',
  'file:///tmp/local',
])(
  'rejects unsafe endpoint configuration %s before storing a key or requesting access',
  async (endpoint) => {
    const canAccess = vi.fn(async () => true);
    const app = application(
      async () => chatReply('Reply'),
      undefined,
      canAccess,
    );
    await expect(
      app.aiChat.saveProfile({
        ...profileInput,
        endpoint,
        allowInsecureHttp: true,
      }),
    ).rejects.toMatchObject({ code: 'ai-endpoint' });
    expect(canAccess).not.toHaveBeenCalled();
    expect(await app.aiChat.profiles()).toEqual([]);
  },
);

it('requires a private HTTP confirmation and rechecks access before each request', async () => {
  const fixture = vi.fn<FixtureRequest>(async () => chatReply('Reply'));
  const allowed = new Set<string>();
  const app = application(fixture, undefined, async (pattern) =>
    allowed.has(pattern),
  );
  const input = {
    ...profileInput,
    endpoint: 'http://192.168.15.21:11434/v1/chat/completions',
  };
  await expect(app.aiChat.saveProfile(input)).rejects.toMatchObject({
    code: 'ai-http-confirmation',
  });
  await expect(
    app.aiChat.saveProfile({ ...input, allowInsecureHttp: true }),
  ).rejects.toMatchObject({ code: 'permission' });
  allowed.add('http://192.168.15.21:11434/*');
  const profile = await app.aiChat.saveProfile({
    ...input,
    allowInsecureHttp: true,
  });
  allowed.clear();
  const turnId = crypto.randomUUID();
  await expect(
    app.aiChat.send({
      conversationId: null,
      turnId,
      profileId: profile.id,
      profileRevision: profile.revision,
      message: 'Unsaved request',
    }),
  ).resolves.toEqual({ status: 'failed', error: 'permission' });
  expect(fixture).not.toHaveBeenCalled();
  expect(await app.aiChat.conversations()).toEqual([]);
});

it('requires a key decision when changing targets and rejects sends with an outdated selection', async () => {
  const fixture = vi.fn<FixtureRequest>(async () => chatReply('Reply'));
  const app = application(fixture);
  const old = await app.aiChat.saveProfile(profileInput);
  const edit = { id: old.id, revision: old.revision };
  const endpoint = 'https://new.example.test/v1/chat/completions';
  await expect(
    app.aiChat.saveProfile({
      ...profileInput,
      edit,
      endpoint,
      credential: { action: 'keep' },
    }),
  ).rejects.toMatchObject({ code: 'ai-key-target' });
  const current = await app.aiChat.saveProfile({
    ...profileInput,
    edit,
    endpoint,
    name: 'No-key local proxy',
    credential: { action: 'remove' },
  });
  expect(current).toMatchObject({
    id: old.id,
    revision: old.revision + 1,
    endpoint,
    hasApiKey: false,
  });
  const send = {
    conversationId: null,
    turnId: crypto.randomUUID(),
    profileId: old.id,
    message: 'Request',
  };
  await expect(
    app.aiChat.send({ ...send, profileRevision: old.revision }),
  ).rejects.toMatchObject({ code: 'conflict' });
  expect(fixture).not.toHaveBeenCalled();
  await expect(
    app.aiChat.send({ ...send, profileRevision: current.revision }),
  ).resolves.toEqual({ status: 'succeeded' });
  expect(
    new Headers(fixture.mock.calls[0]?.[1].headers).has('authorization'),
  ).toBe(false);
  await app.aiChat.deleteProfile(current.id, current.revision);
  expect(await app.aiChat.profiles()).toEqual([]);
  expect(
    (await app.aiChat.conversation(send.turnId))?.turns[0]?.target.endpoint,
  ).toBe(endpoint);
});

it('stores only redacted response text and blocks a pasted key from being sent as chat text', async () => {
  const fixture = vi.fn<FixtureRequest>(async () =>
    chatReply(`Echoed ${apiKey}.`),
  );
  const app = application(fixture);
  const profile = await app.aiChat.saveProfile(profileInput);
  const turnId = crypto.randomUUID();
  const input = {
    conversationId: null,
    turnId,
    profileId: profile.id,
    profileRevision: profile.revision,
  };
  await expect(
    app.aiChat.send({ ...input, message: `Can I share ${apiKey}?` }),
  ).resolves.toEqual({ status: 'failed', error: 'ai-secret' });
  expect(fixture).not.toHaveBeenCalled();
  await expect(
    app.aiChat.send({ ...input, message: 'A normal request' }),
  ).resolves.toEqual({ status: 'succeeded' });
  expect((await app.aiChat.conversation(turnId))?.turns).toMatchObject([
    { assistant: 'Echoed •••.' },
  ]);
});

it('scopes later context to the selected target and persists turn, conversation and full-history deletion', async () => {
  const fixture = vi.fn<FixtureRequest>(async () => chatReply('Answer'));
  const name = crypto.randomUUID();
  const app = application(fixture, name);
  const a = await app.aiChat.saveProfile(profileInput);
  const b = await app.aiChat.saveProfile({
    ...profileInput,
    name: 'Other account',
  });
  const send = async (
    profile: typeof a,
    conversationId: string | null,
    message: string,
  ) => {
    const turnId = crypto.randomUUID();
    await expect(
      app.aiChat.send({
        conversationId,
        turnId,
        profileId: profile.id,
        profileRevision: profile.revision,
        message,
      }),
    ).resolves.toEqual({ status: 'succeeded' });
    return turnId;
  };
  const first = await send(a, null, 'First question');
  const second = await send(a, first, 'Follow-up');
  const third = await send(b, first, 'New target question');
  const other = await send(b, null, 'Separate conversation');
  const messages = (index: number) =>
    JSON.parse(String(fixture.mock.calls[index]?.[1].body)).messages.slice(1);
  expect(messages(1)).toEqual([
    { role: 'user', content: 'First question' },
    { role: 'assistant', content: 'Answer' },
    { role: 'user', content: 'Follow-up' },
  ]);
  expect(messages(2)).toEqual([
    { role: 'user', content: 'New target question' },
  ]);
  await app.aiChat.deleteTurn(first, second);
  expect(
    (await app.aiChat.conversation(first))?.turns.map((turn) => turn.id),
  ).toEqual([first, third]);
  await app.aiChat.deleteConversation(other);
  await app.close();
  const reopened = application(fixture, name);
  expect(await reopened.aiChat.conversations()).toEqual([
    { id: first, title: 'First question' },
  ]);
  expect(await reopened.aiChat.conversation(other)).toBeNull();
  await reopened.aiChat.clearHistory();
  expect(await reopened.aiChat.conversation(first)).toBeNull();
  expect(await reopened.aiChat.conversations()).toEqual([]);
  expect(await reopened.aiChat.profiles()).toHaveLength(2);
});

it('starts fresh context when the profile revision changes at the same endpoint', async () => {
  const fixture = vi.fn<FixtureRequest>(async () => chatReply('Reply'));
  const app = application(fixture);
  const original = await app.aiChat.saveProfile(profileInput);
  const conversationId = crypto.randomUUID();
  await app.aiChat.send({
    conversationId: null,
    turnId: conversationId,
    profileId: original.id,
    profileRevision: original.revision,
    message: 'Previous account context',
  });
  const updated = await app.aiChat.saveProfile({
    ...profileInput,
    edit: { id: original.id, revision: original.revision },
    credential: { action: 'replace', apiKey: 'fixture-new-account-key' },
  });
  await expect(
    app.aiChat.send({
      conversationId,
      turnId: crypto.randomUUID(),
      profileId: updated.id,
      profileRevision: updated.revision,
      message: 'New account context',
    }),
  ).resolves.toEqual({ status: 'succeeded' });
  expect(
    JSON.parse(String(fixture.mock.calls[1]?.[1].body)).messages.slice(1),
  ).toEqual([{ role: 'user', content: 'New account context' }]);
});

it('blocks both a different saved AI key and a saved platform token before sending', async () => {
  const unrelatedKey = 'fixture-different-profile-key';
  const platformToken = 'fixture-local-platform-token';
  const fixture = vi.fn<FixtureRequest>(async () =>
    chatReply(`Echo ${unrelatedKey} and ${platformToken}`),
  );
  const app = application(fixture, undefined, undefined, async () => [
    platformToken,
  ]);
  const profile = await app.aiChat.saveProfile(profileInput);
  await app.aiChat.saveProfile({
    ...profileInput,
    name: 'Different account',
    credential: { action: 'replace', apiKey: unrelatedKey },
  });
  const input = {
    conversationId: null,
    profileId: profile.id,
    profileRevision: profile.revision,
  };
  for (const secret of [unrelatedKey, platformToken]) {
    await expect(
      app.aiChat.send({
        ...input,
        turnId: crypto.randomUUID(),
        message: `Review ${secret}`,
      }),
    ).resolves.toEqual({ status: 'failed', error: 'ai-secret' });
  }
  expect(fixture).not.toHaveBeenCalled();
  expect(await app.aiChat.conversations()).toEqual([]);
  const turnId = crypto.randomUUID();
  await expect(
    app.aiChat.send({ ...input, turnId, message: 'Review a project' }),
  ).resolves.toEqual({ status: 'succeeded' });
  expect((await app.aiChat.conversation(turnId))?.turns[0]?.assistant).toBe(
    'Echo ••• and •••',
  );
});
