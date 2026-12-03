import 'fake-indexeddb/auto';
import { afterEach, expect, it, vi } from 'vitest';
import { createApplication } from '../src/application/application';
import type { StarManagementApplication } from '../src/application/types';
import {
  createAiImagesProvider,
  createAiTextProvider,
  type AiFetch,
} from '../src/platform/ai-providers';
import { pixelPng } from './fixtures/pixel-png';

const opened: StarManagementApplication[] = [];
const chatProfile = {
  name: 'Vision fixture',
  protocol: 'openai-chat',
  endpoint: 'https://vision.example.test/v1/chat/completions',
  model: 'fixture-model',
  streaming: false,
  allowInsecureHttp: false,
  credential: { action: 'replace', apiKey: 'vision-fixture-key' },
} as const;
const png = { mimeType: 'image/png', base64: pixelPng } as const;

function application(
  fetcher: AiFetch,
  name = crypto.randomUUID(),
  decodeImage?: () => Promise<void>,
) {
  const app = createApplication(name, {
    ai: {
      requestText: createAiTextProvider(fetcher),
      requestImage: createAiImagesProvider(fetcher),
      canAccess: async () => true,
      decodeImage,
    },
  });
  opened.push(app);
  return app;
}

afterEach(async () => {
  await Promise.all(opened.splice(0).map((app) => app.close()));
});

it('requires first-use consent before sending a current Chat image and never uploads the historical attachment', async () => {
  const name = crypto.randomUUID();
  const fixture = vi.fn<AiFetch>(async () =>
    Response.json({
      choices: [{ message: { content: 'A diagram.' }, finish_reason: 'stop' }],
    }),
  );
  const app = application(fixture, name);
  const profile = await app.aiChat.saveProfile({
    ...chatProfile,
    imageInput: true,
  });
  const turnId = crypto.randomUUID();
  const input = {
    conversationId: null,
    turnId,
    profileId: profile.id,
    profileRevision: profile.revision,
    message: 'Describe the screenshot.',
    image: png,
  };
  await expect(app.aiChat.send(input)).rejects.toMatchObject({
    code: 'ai-image-consent',
  });
  expect(fixture).not.toHaveBeenCalled();
  await expect(
    app.aiChat.send({ ...input, imageConsent: true }),
  ).resolves.toMatchObject({ status: 'succeeded' });
  expect(fixture.mock.calls[0]?.[0]).toBe(chatProfile.endpoint);
  const payload = JSON.parse(String(fixture.mock.calls[0]?.[1].body));
  expect(payload.messages[1]).toEqual({
    role: 'user',
    content: [
      { type: 'text', text: input.message },
      {
        type: 'image_url',
        image_url: { url: `data:image/png;base64,${pixelPng}` },
      },
    ],
  });
  expect(payload).not.toHaveProperty('tools');
  await app.close();
  const reopened = application(fixture, name);
  const history = await reopened.aiChat.conversation(turnId);
  expect(history?.turns[0]).toMatchObject({
    imageUnavailable: true,
    assistant: 'A diagram.',
  });
  expect(JSON.stringify(history)).not.toContain(pixelPng);
  expect(fixture).toHaveBeenCalledTimes(1);
  await reopened.aiChat.send({
    ...input,
    conversationId: turnId,
    turnId: crypto.randomUUID(),
    image: undefined,
  });
  expect(fixture.mock.calls[1]?.[1].body).not.toContain(pixelPng);
  await expect(
    reopened.aiChat.send({
      ...input,
      conversationId: turnId,
      turnId: crypto.randomUUID(),
    }),
  ).resolves.toMatchObject({ status: 'succeeded' });
});

it.each([
  {
    protocol: 'openai-responses',
    endpoint: 'https://responses.example.test/v1/responses',
    response: {
      status: 'completed',
      output: [
        {
          type: 'message',
          role: 'assistant',
          content: [{ type: 'output_text', text: 'A diagram.' }],
        },
      ],
    },
    imagePart: {
      type: 'input_image',
      image_url: `data:image/png;base64,${pixelPng}`,
      detail: 'auto',
    },
  },
  {
    protocol: 'anthropic-messages',
    endpoint: 'https://messages.example.test/v1/messages',
    response: {
      stop_reason: 'end_turn',
      content: [{ type: 'text', text: 'A diagram.' }],
    },
    imagePart: {
      type: 'image',
      source: { type: 'base64', media_type: 'image/png', data: pixelPng },
    },
  },
] as const)(
  'sends $protocol image input only to the opted-in profile',
  async ({ protocol, endpoint, response, imagePart }) => {
    const fixture = vi.fn<AiFetch>(async () => Response.json(response));
    const app = application(fixture);
    const profile = await app.aiChat.saveProfile({
      ...chatProfile,
      protocol,
      endpoint,
      imageInput: true,
    });
    await expect(
      app.aiChat.send({
        conversationId: null,
        turnId: crypto.randomUUID(),
        profileId: profile.id,
        profileRevision: profile.revision,
        message: 'Describe the screenshot.',
        image: png,
        imageConsent: true,
      }),
    ).resolves.toEqual({ status: 'succeeded' });
    const [sentEndpoint, init] = fixture.mock.calls[0] ?? [];
    expect(sentEndpoint).toBe(endpoint);
    const payload = JSON.parse(String(init?.body));
    expect((payload.input ?? payload.messages)[0].content[1]).toEqual(
      imagePart,
    );
    expect(payload).not.toHaveProperty('tools');
  },
);

it('uses separate authorized Images endpoints and associates bytes only after the user saves a generated result', async () => {
  const fixture = vi.fn<AiFetch>(async () =>
    Response.json({ data: [{ b64_json: pixelPng }] }),
  );
  const app = application(fixture);
  const observed = await app.observe(
    {
      url: 'https://github.com/private/project',
      stableId: '42',
      platformDescription: 'Platform-only text',
      viewerLogin: 'alice',
      starred: true,
    },
    'fixture',
  );
  if (!observed) throw new Error('Expected a project');
  const { id: projectId, record } = observed;
  const updated = await app.saveRecord(
    projectId,
    {
      note: 'Selected note',
      explanation: 'Private explanation',
      tags: ['private-tag'],
    },
    record.revision,
  );
  const profile = await app.aiChat.saveProfile({
    ...chatProfile,
    protocol: 'openai-images',
    endpoint: 'https://images.example.test/v1/images',
  });
  const selection = await app.aiChat.visualCardFields(projectId);
  expect(selection).toMatchObject({
    note: 'Selected note',
    explanation: 'Private explanation',
  });
  const base = {
    confirmed: true as const,
    requestId: crypto.randomUUID(),
    profileId: profile.id,
    profileRevision: profile.revision,
    projectId,
  };
  const generate = {
    ...base,
    kind: 'generate' as const,
    fields: ['note' as const],
    revision: updated.record.revision,
  };
  expect(fixture).not.toHaveBeenCalled();
  await expect(
    app.aiChat.requestVisualCard({ ...generate, confirmed: undefined }),
  ).rejects.toMatchObject({ code: 'ai-image-consent' });
  expect(fixture).not.toHaveBeenCalled();
  const output = await app.aiChat.requestVisualCard(generate);
  expect(output).toEqual({ status: 'succeeded', image: png });
  expect(await app.aiChat.visualCard(projectId)).toBeNull();
  const [url, init] = fixture.mock.calls[0] ?? [];
  expect(url).toBe('https://images.example.test/v1/images/generations');
  expect(new Headers(init?.headers).get('authorization')).toBe(
    'Bearer vision-fixture-key',
  );
  expect(init?.body).toContain('Selected note');
  for (const excluded of [
    'Private explanation',
    'private-tag',
    'Platform-only text',
    'private/project',
  ])
    expect(init?.body).not.toContain(excluded);
  const saved = await app.aiChat.saveVisualCard(projectId, png, null);
  expect(await app.aiChat.visualCard(projectId)).toEqual(saved);
  await app.aiChat.deleteVisualCard(projectId, saved.revision);
  expect(await app.aiChat.visualCard(projectId)).toBeNull();

  await expect(
    app.aiChat.requestVisualCard({
      ...base,
      kind: 'edit',
      instruction: 'Increase contrast',
      image: png,
    }),
  ).resolves.toEqual({ status: 'succeeded', image: png });
  const [editUrl, editInit] = fixture.mock.calls[1] ?? [];
  expect(editUrl).toBe('https://images.example.test/v1/images/edits');
  expect(editInit?.body).toBeInstanceOf(FormData);
  const form = editInit?.body as FormData;
  expect(form.get('prompt')).toBe('Increase contrast');
  expect(form.get('image')).toBeInstanceOf(Blob);
  expect((form.get('image') as File).type).toBe('image/png');
});

it('rejects unsupported, malformed, oversized, and tool-enabled image turns before any dispatch', async () => {
  const fixture = vi.fn<AiFetch>();
  const app = application(fixture);
  const text = await app.aiChat.saveProfile(chatProfile);
  const vision = await app.aiChat.saveProfile({
    ...chatProfile,
    name: 'Vision',
    imageInput: true,
  });
  const images = await app.aiChat.saveProfile({
    ...chatProfile,
    protocol: 'openai-images',
    endpoint: 'https://images.example.test/v1/images',
  });
  const draft = {
    conversationId: null,
    turnId: crypto.randomUUID(),
    message: 'Analyze',
    image: png,
    imageConsent: true as const,
  };
  const visionInput = {
    ...draft,
    profileId: vision.id,
    profileRevision: vision.revision,
  };
  await expect(
    app.aiChat.send({
      ...draft,
      profileId: text.id,
      profileRevision: text.revision,
    }),
  ).rejects.toMatchObject({ code: 'ai-capability' });
  await expect(
    app.aiChat.send({
      ...draft,
      profileId: images.id,
      profileRevision: images.revision,
      image: undefined,
    }),
  ).rejects.toMatchObject({ code: 'ai-capability' });
  await expect(
    app.aiChat.send({ ...visionInput, action: { kind: 'search' } }),
  ).rejects.toMatchObject({ code: 'ai-capability' });
  await expect(
    app.aiChat.send({
      ...visionInput,
      image: { ...png, mimeType: 'image/jpeg' },
    }),
  ).rejects.toMatchObject({ code: 'ai-image-invalid' });
  await expect(
    app.aiChat.send({
      ...visionInput,
      image: { ...png, base64: 'A'.repeat(4 * 1024 * 1024 + 4) },
    }),
  ).rejects.toMatchObject({ code: 'invalid' });
  expect(await app.aiChat.conversations()).toEqual([]);
  expect(fixture).not.toHaveBeenCalled();
});

it('scopes consent to the exact profile revision and rejects unexpected tool output from image analysis', async () => {
  const fixture = vi.fn<AiFetch>(async () =>
    Response.json({
      choices: [
        {
          message: {
            tool_calls: [
              {
                type: 'function',
                function: {
                  name: 'propose_record',
                  arguments: '{"note":"injected"}',
                },
              },
            ],
          },
          finish_reason: 'tool_calls',
        },
      ],
    }),
  );
  const app = application(fixture);
  const profile = await app.aiChat.saveProfile({
    ...chatProfile,
    imageInput: true,
  });
  const draft = {
    conversationId: null,
    turnId: crypto.randomUUID(),
    profileId: profile.id,
    profileRevision: profile.revision,
    message: 'Analyze',
    image: png,
  };
  const project = await app.addProject('https://github.com/local/never-write');
  await expect(
    app.aiChat.send({ ...draft, imageConsent: true }),
  ).resolves.toEqual({ status: 'failed', error: 'forbidden' });
  expect(
    JSON.parse(String(fixture.mock.calls[0]?.[1].body)),
  ).not.toHaveProperty('tools');
  expect((await app.snapshot()).projects[0]?.record).toEqual(project.record);
  const changed = await app.aiChat.saveProfile({
    ...chatProfile,
    edit: { id: profile.id, revision: profile.revision },
    imageInput: true,
    model: 'changed-model',
    credential: { action: 'keep' },
  });
  await expect(
    app.aiChat.send({
      ...draft,
      turnId: crypto.randomUUID(),
      profileRevision: changed.revision,
    }),
  ).rejects.toMatchObject({ code: 'ai-image-consent' });
  expect(fixture).toHaveBeenCalledTimes(1);
});

it('cancels a pending Images request without saving a card and reports an invalid provider response', async () => {
  const started = Promise.withResolvers<void>();
  const fixture = vi
    .fn<AiFetch>()
    .mockImplementationOnce(
      async (_, init) =>
        new Promise((_, reject) => {
          init.signal?.addEventListener(
            'abort',
            () => reject(init.signal?.reason),
            { once: true },
          );
          started.resolve();
        }),
    )
    .mockResolvedValueOnce(
      Response.json({
        data: [{ url: 'https://untrusted.example.test/image.png' }],
      }),
    );
  const app = application(fixture);
  const project = await app.addProject('https://github.com/local/project');
  const profile = await app.aiChat.saveProfile({
    ...chatProfile,
    protocol: 'openai-images',
    endpoint: 'https://images.example.test/v1/images',
  });
  const input = {
    kind: 'edit' as const,
    confirmed: true as const,
    profileId: profile.id,
    profileRevision: profile.revision,
    projectId: project.id,
    requestId: crypto.randomUUID(),
    instruction: 'Adjust contrast',
    image: png,
  };
  const operation = app.aiChat.requestVisualCard(input);
  await started.promise;
  await app.aiChat.cancelVisualCard(input.requestId);
  await expect(operation).resolves.toEqual({ status: 'cancelled' });
  await expect(
    app.aiChat.requestVisualCard({ ...input, requestId: crypto.randomUUID() }),
  ).resolves.toEqual({ status: 'failed', error: 'invalid-response' });
  expect(fixture).toHaveBeenCalledTimes(2);
  expect(await app.aiChat.visualCard(project.id)).toBeNull();
});

it('keeps an existing visual card and the project record on stale writes and quota failure', async () => {
  const app = application(vi.fn<AiFetch>());
  const project = await app.addProject('https://github.com/local/project');
  const saved = await app.aiChat.saveVisualCard(project.id, png, null);
  await expect(
    app.aiChat.saveVisualCard(project.id, png, null),
  ).rejects.toMatchObject({ code: 'conflict' });
  const replacement = await app.aiChat.saveVisualCard(
    project.id,
    png,
    saved.revision,
  );
  await expect(
    app.aiChat.deleteVisualCard(project.id, saved.revision),
  ).rejects.toMatchObject({ code: 'conflict' });
  const quota = vi
    .spyOn(IDBObjectStore.prototype, 'put')
    .mockImplementationOnce(() => {
      throw new DOMException('fixture storage full', 'QuotaExceededError');
    });
  try {
    await expect(
      app.aiChat.saveVisualCard(project.id, png, replacement.revision),
    ).rejects.toMatchObject({ code: 'ai-image-quota' });
  } finally {
    quota.mockRestore();
  }
  expect(await app.aiChat.visualCard(project.id)).toEqual(replacement);
  expect((await app.snapshot()).projects[0]?.record).toEqual(project.record);
});

it('keeps saved chat attachments out of backup and removes bytes when the related history is deleted', async () => {
  const fixture = vi.fn<AiFetch>(async () =>
    Response.json({
      choices: [{ message: { content: 'Text advice' }, finish_reason: 'stop' }],
    }),
  );
  const app = application(fixture);
  const project = await app.observe(
    {
      url: 'https://github.com/local/project',
      stableId: '42',
      platformDescription: null,
      viewerLogin: 'alice',
      starred: true,
    },
    'fixture',
  );
  if (!project) throw new Error('Missing project');
  await app.aiChat.saveVisualCard(project.id, png, null);
  const profile = await app.aiChat.saveProfile({
    ...chatProfile,
    imageInput: true,
  });
  const turnId = crypto.randomUUID();
  await app.aiChat.send({
    conversationId: null,
    turnId,
    profileId: profile.id,
    profileRevision: profile.revision,
    message: 'Analyze',
    image: png,
    imageConsent: true,
  });
  expect(await app.aiChat.chatImage(turnId, turnId)).toBeNull();
  await app.aiChat.saveChatImage(turnId, turnId, png);
  expect(await app.aiChat.chatImage(turnId, turnId)).toEqual(png);
  expect((await app.aiChat.conversation(turnId))?.turns[0]).toMatchObject({
    imageSaved: true,
  });
  const exported = await app.exportBackup([
    { platform: 'github', kind: 'pending-account', login: 'alice' },
  ]);
  expect(JSON.stringify(exported)).not.toMatch(
    new RegExp(`Text advice|${pixelPng.slice(0, 20)}`),
  );
  await app.aiChat.clearHistory();
  expect(await app.aiChat.chatImage(turnId, turnId)).toBeNull();
  expect(await app.aiChat.visualCard(project.id)).toMatchObject({ image: png });
});

it('cancels while the Images result is being validated without making a preview available', async () => {
  const decoding = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const fixture = vi.fn<AiFetch>(async () =>
    Response.json({ data: [{ b64_json: pixelPng }] }),
  );
  const app = application(fixture, crypto.randomUUID(), async () => {
    decoding.resolve();
    await resume.promise;
  });
  const project = await app.addProject('https://github.com/local/project');
  const profile = await app.aiChat.saveProfile({
    ...chatProfile,
    protocol: 'openai-images',
    endpoint: 'https://images.example.test/v1/images',
  });
  const requestId = crypto.randomUUID();
  const result = app.aiChat.requestVisualCard({
    requestId,
    confirmed: true,
    projectId: project.id,
    profileId: profile.id,
    profileRevision: profile.revision,
    kind: 'generate',
    fields: ['note'],
    revision: project.record.revision,
  });
  await decoding.promise;
  try {
    expect(await app.aiChat.visualJob(project.id)).toEqual({
      requestId,
      status: 'running',
    });
    await app.aiChat.cancelVisualCard(requestId);
  } finally {
    resume.resolve();
  }
  await expect(result).resolves.toEqual({ status: 'cancelled' });
  expect(await app.aiChat.visualJob(project.id)).toBeNull();
  expect(await app.aiChat.visualCard(project.id)).toBeNull();
});
