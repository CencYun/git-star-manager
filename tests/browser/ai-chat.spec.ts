import { createServer } from 'node:http';
import type { BrowserContext, Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import type { AiProtocol } from '../../src/application/ai-chat-types';
import { pixelPng } from '../fixtures/pixel-png';
import type {
  AppRequest,
  ResponseValues,
  RpcResult,
} from '../../src/runtime/messages';
import { expect, test } from './fixtures';

async function rpc<T extends AppRequest>(
  page: Page,
  message: T,
): Promise<ResponseValues[T['type']]> {
  const result = await page.evaluate(
    async (payload) =>
      (await chrome.runtime.sendMessage({
        channel: 'star-manager',
        ...payload,
      })) as RpcResult<ResponseValues[T['type']]>,
    message,
  );
  if (!result.ok) throw new Error(result.code);
  return result.value;
}

const targets = [
  {
    protocol: 'openai-chat',
    name: 'Chat fixture',
    path: '/v1/chat/completions',
    answer: 'Chat text',
  },
  {
    protocol: 'openai-responses',
    name: 'Responses fixture',
    path: '/v1/responses',
    answer: 'Responses text',
  },
  {
    protocol: 'anthropic-messages',
    name: 'Anthropic fixture',
    path: '/v1/messages',
    answer: 'Messages text',
  },
] as const;

async function grantHost(context: BrowserContext, id: string, host: string) {
  const settings = await context.newPage();
  try {
    await settings.goto(`chrome://extensions/?id=${id}`);
    await settings.evaluate(
      async ({ id, host }) => {
        const browserSettings = chrome as typeof chrome & {
          developerPrivate: {
            addHostPermission(id: string, host: string): Promise<void>;
          };
        };
        await browserSettings.developerPrivate.addHostPermission(id, host);
      },
      { id, host },
    );
  } finally {
    await settings.close();
  }
}

async function openChat(manager: Page, extensionId: string) {
  await manager.goto(`chrome-extension://${extensionId}/manager.html`);
  await manager.getByLabel(/语言|Language/).selectOption('en');
  await manager.getByRole('link', { name: 'AI chat', exact: true }).click();
  await expect(
    manager.getByRole('heading', { name: 'AI chat', exact: true }),
  ).toBeVisible();
  return manager;
}

async function createProfile(
  page: Page,
  endpoint: string,
  protocol: AiProtocol,
  name: string,
  streaming = false,
  imageInput = false,
) {
  await page.getByRole('button', { name: 'New profile' }).click();
  await page.getByLabel('Profile name').fill(name);
  await page
    .getByRole('combobox', { name: 'Protocol', exact: true })
    .selectOption(protocol);
  await page.getByLabel('API endpoint').fill(endpoint);
  await page.getByLabel('Model ID').fill('fixture-model');
  await page
    .getByLabel('API key', { exact: true })
    .fill('browser-fixture-model-key');
  if (streaming)
    await page.getByLabel('This model supports streaming text').check();
  if (imageInput)
    await page.getByLabel('This model accepts images in chat').check();
  const save = page.getByRole('button', { name: 'Save profile' });
  await save.click();
  await expect(page.getByRole('alert')).toContainText(
    'Confirm the local or private-network HTTP exception',
  );
  await page.getByRole('checkbox', { name: /I understand HTTP/ }).check();
  await save.click();
  await expect(save).toHaveCount(0);
}

async function sendMessage(page: Page, message: string) {
  await page
    .getByRole('textbox', { name: 'Message', exact: true })
    .fill(message);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
}

test('uses the built AI page, narrowly granted host access, and all three real browser request paths', async ({
  context,
  extensionId,
}) => {
  const requests: Array<{
    path: string;
    body: string;
    authorization: string | undefined;
    apiKey: string | string[] | undefined;
  }> = [];
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += String(chunk);
    const path = request.url ?? '';
    requests.push({
      path,
      body,
      authorization: request.headers.authorization,
      apiKey: request.headers['x-api-key'],
    });
    if (path === '/v1/messages' && body.includes('Do not follow redirect')) {
      response
        .writeHead(307, {
          location: `http://localhost:${request.socket.localPort}/unexpected-target`,
        })
        .end();
      return;
    }
    const fixture = targets.find((item) => item.path === path);
    if (!fixture) {
      response.writeHead(404).end();
      return;
    }
    const result =
      fixture.protocol === 'openai-chat'
        ? {
            choices: [
              { message: { content: fixture.answer }, finish_reason: 'stop' },
            ],
          }
        : fixture.protocol === 'openai-responses'
          ? {
              status: 'completed',
              output: [
                {
                  type: 'message',
                  role: 'assistant',
                  content: [{ type: 'output_text', text: fixture.answer }],
                },
              ],
            }
          : {
              stop_reason: 'end_turn',
              content: [{ type: 'text', text: fixture.answer }],
            };
    response
      .writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify(result));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    if (!address || typeof address === 'string')
      throw new Error('Expected fixture port');
    const origin = `http://127.0.0.1:${address.port}`;
    const page = await openChat(await context.newPage(), extensionId);
    const check = (pattern: string) =>
      page.evaluate(
        (origin) => chrome.permissions.contains({ origins: [origin] }),
        pattern,
      );
    expect(await check(`${origin}/*`)).toBe(false);
    // Headless tests use Chromium's site settings because the native prompt is outside the document.
    await grantHost(context, extensionId, `${origin}/*`);
    expect(await check('https://unrelated.example.test/*')).toBe(false);
    expect(await check('http://*/*')).toBe(false);

    for (const target of targets) {
      await createProfile(
        page,
        origin + target.path,
        target.protocol,
        target.name,
      );
      expect(await check(`${origin}/*`)).toBe(true);
      expect(await check('http://127.0.0.1:1/*')).toBe(false);
      await page
        .getByRole('combobox', { name: 'Active AI profile' })
        .selectOption({ label: target.name });
      await expect(
        page.getByRole('region', { name: 'Request target' }),
      ).toContainText(origin + target.path);
      await page.getByRole('button', { name: 'New conversation' }).click();
      await sendMessage(page, `Organize ${target.name}`);
      await expect(
        page.getByText(target.answer, { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole('status').filter({ hasText: 'Completed' }),
      ).toBeVisible();
    }
    expect(requests.map(({ path }) => path)).toEqual(
      targets.map(({ path }) => path),
    );
    expect(requests[0]?.authorization).toBe('Bearer browser-fixture-model-key');
    expect(requests[1]?.authorization).toBe('Bearer browser-fixture-model-key');
    expect(requests[2]?.apiKey).toBe('browser-fixture-model-key');
    expect(requests.map(({ body }) => body).join('')).not.toContain(
      'browser-fixture-model-key',
    );

    await sendMessage(page, 'Do not follow redirect');
    await expect(page.getByRole('alert')).toContainText(
      'The endpoint returned a redirect',
    );
    expect(requests.map(({ path }) => path)).toEqual([
      ...targets.map(({ path }) => path),
      '/v1/messages',
    ]);

    expect(
      await page.evaluate(
        (origin) => chrome.permissions.remove({ origins: [origin] }),
        `${origin}/*`,
      ),
    ).toBe(true);
    await sendMessage(page, 'A request after permission removal');
    await expect(page.getByRole('alert')).toContainText(
      'Allow access to the displayed target',
    );
    expect(requests).toHaveLength(4);

    await grantHost(context, extensionId, `${origin}/*`);
    await page
      .getByRole('button', { name: 'Allow access to this target' })
      .click();
    await expect.poll(() => check(`${origin}/*`)).toBe(true);
    for (const [index, target] of targets.entries()) {
      const profiles = page.getByRole('combobox', {
        name: 'Active AI profile',
      });
      await profiles.selectOption({ label: target.name });
      await page.getByRole('button', { name: 'Delete profile' }).click();
      await page
        .getByRole('dialog')
        .getByRole('button', { name: 'Continue' })
        .click();
      await expect(
        profiles.getByRole('option', { name: target.name }),
      ).toHaveCount(0);
      expect(await check(`${origin}/*`)).toBe(index !== targets.length - 1);
    }
    expect(await check('https://github.com/*')).toBe(true);

    await page.reload();
    await page
      .getByRole('button', { name: 'Organize Anthropic fixture' })
      .click();
    await expect(
      page.getByText('Messages text', { exact: true }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Delete turn' }).click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Continue' })
      .click();
    await expect(page.getByText('Messages text', { exact: true })).toHaveCount(
      0,
    );
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('keeps streamed text across a real worker stop and cancels without resending', async ({
  context,
  extensionId,
}) => {
  let requests = 0;
  const server = createServer((request, response) => {
    request.resume();
    requests++;
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    if (requests === 3) {
      response.flushHeaders();
      return;
    }
    response.write(
      'data: ' +
        JSON.stringify({
          choices: [
            {
              index: 0,
              delta: { content: `Partial reply ${requests}` },
              finish_reason: null,
            },
          ],
        }) +
        '\n\n',
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    if (!address || typeof address === 'string')
      throw new Error('Expected fixture port');
    const origin = `http://127.0.0.1:${address.port}`;
    const page = await openChat(await context.newPage(), extensionId);
    await grantHost(context, extensionId, `${origin}/*`);
    await createProfile(
      page,
      origin + '/v1/chat/completions',
      'openai-chat',
      'Streaming fixture',
      true,
    );
    const profile = page.getByRole('combobox', { name: 'Active AI profile' });
    await profile.selectOption({ label: 'Streaming fixture' });
    await sendMessage(page, 'Interrupted conversation');
    await expect(
      page.getByText('Partial reply 1', { exact: true }),
    ).toBeVisible();
    const cdp = await context.newCDPSession(page);
    await cdp.send('ServiceWorker.enable');
    await cdp.send('ServiceWorker.stopAllWorkers');
    await expect(
      page
        .getByRole('listitem')
        .filter({ hasText: 'Partial reply 1' })
        .getByText('Request interrupted.', { exact: true }),
    ).toBeVisible();
    await page.reload();
    await page
      .getByRole('button', { name: 'Interrupted conversation' })
      .click();
    await expect(
      page.getByText('Partial reply 1', { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText('Request interrupted.', { exact: true }),
    ).toBeVisible();
    expect(requests).toBe(1);

    await profile.selectOption({ label: 'Streaming fixture' });
    await page.getByRole('button', { name: 'New conversation' }).click();
    await sendMessage(page, 'Cancelled conversation');
    await expect(
      page.getByText('Partial reply 2', { exact: true }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Cancel request' }).click();
    await expect(
      page.getByRole('status').filter({ hasText: 'Request cancelled.' }),
    ).toBeVisible();
    expect(requests).toBe(2);

    await page.getByRole('button', { name: 'New conversation' }).click();
    await sendMessage(page, 'Private text before a reply');
    await expect.poll(() => requests).toBe(3);
    await cdp.send('ServiceWorker.stopAllWorkers');
    await page.reload();
    await page
      .getByRole('button', { name: 'Conversation without a reply' })
      .click();
    await expect(
      page.getByText('Request interrupted.', { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText('Private text before a reply', { exact: true }),
    ).toHaveCount(0);
    expect(requests).toBe(3);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('AI search, sync, verified links and reviewed changes reach the real local library', async ({
  context,
  extensionId,
}) => {
  const requests: string[] = [];
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += String(chunk);
    requests.push(body);
    const name = [
      'search_local',
      'propose_record',
      'open_project',
      'request_sync',
    ].find((name) => body.includes(`"name":"${name}"`));
    if (!name) {
      if (body.includes('Why did this project match?')) {
        response.writeHead(200, { 'Content-Type': 'application/json' }).end(
          JSON.stringify({
            choices: [
              {
                message: { content: 'Its name matches portable and CLI.' },
                finish_reason: 'stop',
              },
            ],
          }),
        );
      } else response.writeHead(422).end();
      return;
    }
    const args =
      name === 'search_local'
        ? {
            text: body.includes('Search for absent')
              ? 'absent'
              : 'portable cli',
            keywordExpansions: body.includes('Search for absent')
              ? []
              : ['portable terminal'],
            sort: 'name-asc',
          }
        : name === 'propose_record'
          ? { note: 'Reviewed offline tool', tags: ['cli'] }
          : {};
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(
      JSON.stringify({
        choices: [
          {
            message: {
              content: 'Fabricated repository',
              tool_calls: [
                {
                  id: 'call_1',
                  type: 'function',
                  function: { name, arguments: JSON.stringify(args) },
                },
              ],
            },
            finish_reason: 'tool_calls',
          },
        ],
      }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    if (!address || typeof address === 'string')
      throw new Error('Expected fixture port');
    const origin = `http://127.0.0.1:${address.port}`;
    const page = await openChat(await context.newPage(), extensionId);
    const manager = await context.newPage();
    await manager.goto(`chrome-extension://${extensionId}/manager.html`);
    let failSync = false;
    const repositories = ['portable-cli', 'portable-terminal'].map(
      (name, index) => ({
        id: 90001 + index,
        name,
        owner: { login: 'smoke' },
        description: 'Fixture platform description',
        topics: ['portable'],
        updated_at: '2026-01-01T00:00:00Z',
      }),
    );
    const platformRequests: string[] = [];
    await context.route('https://api.github.com/**', async (route) => {
      const path = new URL(route.request().url()).pathname;
      const method = route.request().method();
      platformRequests.push(`${method} ${path}`);
      if (method === 'GET' && path === '/user') {
        await route.fulfill({ json: { id: 111, login: 'fixture-account' } });
      } else if (method === 'GET' && path === '/user/starred') {
        if (failSync) await route.fulfill({ status: 500 });
        else
          await route.fulfill({
            json: repositories.map((repo) => ({
              repo,
              starred_at: '2026-02-03T04:05:06Z',
            })),
          });
      } else {
        throw new Error(`Unexpected platform request ${method} ${path}`);
      }
    });
    await grantHost(context, extensionId, 'https://api.github.com/*');
    await grantHost(context, extensionId, `${origin}/*`);
    const token = manager.locator('#token-github');
    await token.fill('fixture-platform-key');
    await manager
      .locator('form')
      .filter({ has: token })
      .getByRole('button', { name: 'Connect account', exact: true })
      .click();
    await expect
      .poll(
        async () => (await rpc(manager, { type: 'snapshot' })).accounts.length,
      )
      .toBe(1);
    const account = (await rpc(manager, { type: 'snapshot' })).accounts[0];
    if (!account) throw new Error('Expected fixture account');
    await rpc(manager, { type: 'sync-account', accountId: account.id });
    const local = (await rpc(manager, { type: 'snapshot' })).projects.find(
      (item) => item.repository.name === 'portable-cli',
    );
    if (!local) throw new Error('Expected synced local project');
    failSync = true;
    await rpc(manager, { type: 'sync-account', accountId: account.id });
    expect(
      (await rpc(manager, { type: 'snapshot' })).syncs[account.id]?.incomplete,
    ).toBe(true);

    await createProfile(
      page,
      `${origin}/v1/chat/completions`,
      'openai-chat',
      'Tool fixture',
    );
    await page
      .getByRole('combobox', { name: 'Active AI profile' })
      .selectOption({ label: 'Tool fixture' });
    const mode = page.getByRole('combobox', {
      name: 'Chat action',
      exact: true,
    });
    await mode.selectOption('search');
    await sendMessage(page, 'Find my portable CLI projects');
    const results = page
      .getByRole('region', { name: 'Search results', exact: true })
      .first();
    await expect(results).toContainText('portable-cli');
    await expect(results).toContainText('portable-terminal');
    await expect(results).toContainText(local.id);
    await expect(results).toContainText('portable terminal');
    await expect(results).toContainText('incomplete');
    await expect(
      page.getByText('Fabricated repository', { exact: true }),
    ).toHaveCount(0);
    expect(requests[0]).not.toContain('Fixture platform description');
    expect(requests[0]).not.toContain('fixture-platform-key');

    await sendMessage(page, 'Search for absent');
    await expect(
      page.getByText('No matches found in the currently synced data.', {
        exact: true,
      }),
    ).toBeVisible();
    const sync = results.getByRole('button', {
      name: /Sync now.*fixture-account/,
    });
    await sync.click();
    await expect(results.getByRole('alert')).toContainText(
      'Sync failed; last successful data is retained',
    );
    const syncRequests = platformRequests.filter(
      (entry) => entry === 'GET /user/starred',
    ).length;
    failSync = false;
    await results
      .getByRole('button', { name: /Sync now.*fixture-account/ })
      .click();
    await expect
      .poll(
        () =>
          platformRequests.filter((entry) => entry === 'GET /user/starred')
            .length,
      )
      .toBeGreaterThan(syncRequests);
    await expect
      .poll(
        async () =>
          (await rpc(manager, { type: 'snapshot' })).syncs[account.id]?.status,
      )
      .toBe('complete');

    await mode.selectOption('sync');
    await page
      .getByRole('combobox', { name: 'Platform account', exact: true })
      .selectOption(account.id);
    await sendMessage(page, 'Request a sync for this account');
    const syncTurn = page.getByRole('listitem').filter({
      has: page.getByText('Request a sync for this account', { exact: true }),
    });
    await syncTurn
      .getByRole('button', { name: /Sync now.*fixture-account/ })
      .click();
    await expect(syncTurn).toContainText('Sync complete.');

    await results
      .getByRole('button', { name: /Ask about project · smoke\/portable-cli/ })
      .click();
    await expect(
      page.getByRole('textbox', { name: 'Message', exact: true }),
    ).toBeFocused();
    await sendMessage(page, 'Why did this project match?');
    await expect(
      page.getByText('Its name matches portable and CLI.', { exact: true }),
    ).toBeVisible();
    const explanation = requests.find((body) =>
      body.includes('Why did this project match?'),
    );
    expect(explanation).toContain('selectedProjectData');
    expect(explanation).toContain('searchKeywords');
    expect(explanation).not.toContain('portable-terminal');

    await mode.selectOption('suggest');
    await page
      .getByRole('combobox', { name: 'Selected project' })
      .selectOption(local.id);
    await expect(
      page.getByText('Project fields sent to the current model', {
        exact: true,
      }),
    ).toBeVisible();
    await sendMessage(page, 'Propose a note and a tag for this project');
    const preview = page.getByRole('region', { name: 'Record change preview' });
    await expect(preview).toContainText('Reviewed offline tool');
    expect(
      (await rpc(manager, { type: 'snapshot' })).projects.find(
        ({ id }) => id === local.id,
      )?.record.note,
    ).toBe('');
    const suggestion = requests.find((body) =>
      body.includes('Propose a note and a tag for this project'),
    );
    expect(suggestion).toContain('Fixture platform description');
    expect(suggestion).not.toContain('portable-terminal');

    await rpc(manager, {
      type: 'save-record',
      projectId: local.id,
      expectedRevision: local.record.revision,
      fields: {
        note: 'Concurrent manual note',
        explanation: 'Keep my separate explanation',
        tags: [],
      },
    });
    await preview
      .getByRole('button', { name: 'Confirm and save changes' })
      .click();
    await expect(preview).toContainText('Concurrent manual note');
    expect(
      (await rpc(manager, { type: 'snapshot' })).projects.find(
        ({ id }) => id === local.id,
      )?.record.note,
    ).toBe('Concurrent manual note');
    await preview
      .getByRole('button', { name: 'Confirm updated changes' })
      .click();
    await expect(preview).toContainText('Record changes saved.');
    await expect(
      preview.getByRole('heading', { name: 'Record change preview' }),
    ).toBeFocused();

    await manager.goto(
      `chrome-extension://${extensionId}/manager.html?project=${local.id}`,
    );
    await expect(
      manager.getByRole('textbox', { name: 'Note', exact: true }),
    ).toHaveValue('Reviewed offline tool');
    expect(
      (await rpc(manager, { type: 'snapshot' })).projects.find(
        ({ id }) => id === local.id,
      ),
    ).toMatchObject({
      record: { explanation: 'Keep my separate explanation', tags: ['cli'] },
      repository: { platformDescription: 'Fixture platform description' },
    });

    await mode.selectOption('open');
    await page
      .getByRole('combobox', { name: 'Selected project' })
      .selectOption(local.id);
    await sendMessage(page, 'Open this repository');
    const open = page.getByRole('button', {
      name: 'Open repository (new tab)',
      exact: true,
    });
    await expect(open).toBeVisible();
    const firstRepo = repositories[0];
    if (!firstRepo) throw new Error('Expected fixture repository');
    firstRepo.name = 'renamed-cli';
    await rpc(manager, { type: 'sync-account', accountId: account.id });
    // Chromium can start an extension-created tab's first navigation before Playwright routes it.
    await page.evaluate(() => {
      const create = chrome.tabs.create.bind(chrome.tabs);
      Object.defineProperty(chrome.tabs, 'create', {
        value: (options: chrome.tabs.CreateProperties) => {
          sessionStorage.setItem('fixture-navigation', JSON.stringify(options));
          return create({ ...options, url: 'about:blank' });
        },
      });
    });
    const [opened] = await Promise.all([
      context.waitForEvent('page'),
      open.click(),
    ]);
    const target = await page.evaluate(() =>
      sessionStorage.getItem('fixture-navigation'),
    );
    expect(target && JSON.parse(target)).toEqual({
      url: 'https://github.com/smoke/renamed-cli',
    });
    await expect(opened).toHaveURL('about:blank');
    expect(await opened.evaluate(() => window.opener === null)).toBe(true);
    expect(platformRequests.every((entry) => entry.startsWith('GET '))).toBe(
      true,
    );
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('reviews and saves a fixed batch through pause, worker restart, resume and cancellation', async ({
  context,
  extensionId,
}) => {
  const sent: string[] = [];
  const deferred = new Map<string, () => void>();
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += String(chunk);
    const project = body.match(/smoke\/(batch-[a-z])/)?.[1];
    sent.push(project ?? 'plan');
    const respond = () =>
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(
        JSON.stringify({
          choices: [
            {
              message: {
                tool_calls: [
                  {
                    id: 'call_1',
                    type: 'function',
                    function: {
                      name: project ? 'propose_record' : 'search_local',
                      arguments: JSON.stringify(
                        project === 'batch-b'
                          ? { note: 'Unexpected field' }
                          : project
                            ? { explanation: `Reviewed ${project}` }
                            : { sort: 'name-asc', hasExplanation: false },
                      ),
                    },
                  },
                ],
              },
              finish_reason: 'tool_calls',
            },
          ],
        }),
      );
    if (project && ['batch-c', 'batch-d', 'batch-g'].includes(project))
      deferred.set(project, respond);
    else respond();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    if (!address || typeof address === 'string')
      throw new Error('Expected fixture port');
    const origin = `http://127.0.0.1:${address.port}`;
    const page = await openChat(await context.newPage(), extensionId);
    const manager = await context.newPage();
    await manager.goto(`chrome-extension://${extensionId}/manager.html`);
    const names = [
      'batch-a',
      'batch-b',
      'batch-c',
      'batch-d',
      'batch-e',
      'batch-f',
    ];
    let syncError = false;
    await context.route('https://api.github.com/**', async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/user')
        await route.fulfill({ json: { id: 112, login: 'batch-account' } });
      else if (path === '/user/starred') {
        if (syncError) await route.fulfill({ status: 500 });
        else
          await route.fulfill({
            json: names.map((name, index) => ({
              starred_at: '2026-02-03T04:05:06Z',
              repo: {
                id: 90100 + index,
                name,
                owner: { login: 'smoke' },
                description: 'Platform description',
                topics: ['test'],
                updated_at: '2026-01-01T00:00:00Z',
              },
            })),
          });
      } else {
        throw new Error(`Unexpected platform request ${path}`);
      }
    });
    await grantHost(context, extensionId, 'https://api.github.com/*');
    await grantHost(context, extensionId, `${origin}/*`);
    const token = manager.locator('#token-github');
    await token.fill('fixture-platform-key');
    await manager
      .locator('form')
      .filter({ has: token })
      .getByRole('button', { name: 'Connect account', exact: true })
      .click();
    await expect
      .poll(
        async () => (await rpc(manager, { type: 'snapshot' })).projects.length,
      )
      .toBe(6);
    const account = (await rpc(manager, { type: 'snapshot' })).accounts[0];
    if (!account) throw new Error('Missing fixture account');
    syncError = true;
    await rpc(manager, { type: 'sync-account', accountId: account.id });

    await createProfile(
      page,
      origin + '/v1/chat/completions',
      'openai-chat',
      'Batch fixture',
    );
    await page
      .getByRole('combobox', { name: 'Active AI profile' })
      .selectOption({ label: 'Batch fixture' });
    await page
      .getByRole('combobox', { name: 'Chat action' })
      .selectOption('batch');
    const prompt = 'Generate project explanations for all of my Stars';
    await page
      .getByRole('textbox', { name: 'Message', exact: true })
      .fill(prompt);
    await page.getByRole('button', { name: 'Find batch targets' }).click();
    const batch = page.getByRole('region', { name: 'Batch organization' });
    await expect(
      batch.getByText('Waiting for send confirmation'),
    ).toBeVisible();
    await expect(batch).toContainText('6 matching projects');
    await expect(batch).toContainText('batch-account');
    await expect(batch).toContainText('Some sources may be missing projects');
    expect(sent).toEqual(['plan']);

    syncError = false;
    names.push('batch-g');
    await batch
      .getByRole('button', { name: /Sync now.*batch-account/ })
      .click();
    await expect(batch).toContainText('Sync complete');
    await batch.getByRole('button', { name: 'Recalculate scope' }).click();
    await expect(batch).toContainText('7 matching projects');
    await expect(
      batch.getByText('smoke/batch-g', { exact: true }),
    ).toBeVisible();
    await expect(batch).toContainText('Has explanation');
    await batch.getByText('Edit local scope', { exact: true }).click();
    await batch.getByRole('button', { name: 'Use this local scope' }).click();
    await expect(batch).not.toContainText('Has explanation');
    await expect(batch).toContainText('7 matching projects');
    expect(sent).toEqual(['plan']);
    await expect(
      page.getByText(origin + '/v1/chat/completions').first(),
    ).toBeVisible();
    await batch.getByRole('button', { name: 'Confirm scope and send' }).click();
    await expect.poll(() => deferred.has('batch-c')).toBe(true);
    await batch.getByRole('button', { name: 'Pause batch' }).click();
    await expect(batch).toContainText('Pausing after the current group');
    deferred.get('batch-c')?.();
    await expect(batch.getByText('Paused', { exact: true })).toBeVisible();
    expect([...sent.slice(1)].sort()).toEqual([
      'batch-a',
      'batch-b',
      'batch-c',
    ]);
    await expect(batch).toContainText('2 generated');
    await expect(batch).toContainText('1 failed');

    const project = (await rpc(manager, { type: 'snapshot' })).projects.find(
      ({ repository }) => repository.name === 'batch-a',
    );
    if (!project) throw new Error('Missing fixture project');
    expect(project.record.explanation).toBe('');
    await batch
      .getByText('Record change preview · smoke/batch-a', { exact: true })
      .click();
    await expect(batch.getByText('Reviewed batch-a')).toBeVisible();
    await rpc(manager, {
      type: 'save-record',
      projectId: project.id,
      expectedRevision: project.record.revision,
      fields: {
        note: 'Keep this note',
        explanation: 'My newer explanation',
        tags: [],
      },
    });
    await batch
      .getByRole('checkbox', { name: 'Select preview for smoke/batch-a' })
      .check();
    await batch.getByRole('button', { name: 'Save selected (1)' }).click();
    await expect(
      batch.getByText('My newer explanation', { exact: true }),
    ).toBeVisible();
    await expect(batch).toContainText('0 saved');
    await batch
      .getByRole('checkbox', { name: /Select preview for smoke\/batch-a/ })
      .check();
    await batch.getByRole('button', { name: 'Save selected (1)' }).click();
    await expect(batch).toContainText('1 saved');
    await batch
      .getByRole('button', { name: 'Continue queued projects' })
      .click();
    await expect
      .poll(
        () =>
          sent.filter((item) =>
            ['batch-d', 'batch-e', 'batch-f'].includes(item),
          ).length,
      )
      .toBe(3);
    const cdp = await context.newCDPSession(page);
    await cdp.send('ServiceWorker.enable');
    await cdp.send('ServiceWorker.stopAllWorkers');
    await expect(batch.getByText('Interrupted', { exact: true })).toBeVisible();
    await page.reload();
    await page.getByRole('button', { name: prompt, exact: true }).click();
    await expect(batch.getByText('Interrupted', { exact: true })).toBeVisible();
    await expect(batch).toContainText('Request outcome unknown');
    await expect(batch).toContainText('1 saved');
    expect(sent.filter((item) => item === 'batch-d')).toHaveLength(1);
    await batch
      .getByRole('checkbox', { name: 'Select preview for smoke/batch-c' })
      .check();
    await batch.getByRole('button', { name: 'Dismiss selected (1)' }).click();
    await expect(batch).toContainText('Suggestion dismissed.');
    await batch
      .getByRole('button', { name: 'Continue queued projects' })
      .click();
    await expect.poll(() => deferred.has('batch-g')).toBe(true);
    await batch
      .getByRole('button', { name: 'Cancel remaining requests' })
      .click();
    await expect(batch).toContainText('Request cancelled.');
    expect([...sent.slice(1)].sort()).toEqual(names);

    await manager.goto(
      `chrome-extension://${extensionId}/manager.html?project=${project.id}`,
    );
    await expect(
      manager.getByRole('textbox', {
        name: 'Explanation',
        exact: true,
      }),
    ).toHaveValue('Reviewed batch-a');
    expect(
      (await rpc(manager, { type: 'snapshot' })).projects
        .filter(({ record }) => record.explanation)
        .map(({ record }) => [record.revision, record.note]),
    ).toEqual([[2, 'Keep this note']]);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

const pngFile = {
  name: 'fixture.png',
  mimeType: 'image/png',
  buffer: Buffer.from(pixelPng, 'base64'),
};

async function imageFixture() {
  const requests: Array<{ path: string; body: string; contentType?: string }> =
    [];
  const server = createServer(async (request, response) => {
    const parts = [];
    for await (const chunk of request) parts.push(chunk as Buffer);
    const path = request.url ?? '';
    const body = Buffer.concat(parts).toString('latin1');
    requests.push({ path, body, contentType: request.headers['content-type'] });
    if (/Cancel (?:the edit|image analysis)|Interrupt the edit/.test(body))
      return;
    const result =
      path === '/v1/chat/completions'
        ? {
            choices: [
              {
                message: { content: 'Screenshot analyzed.' },
                finish_reason: 'stop',
              },
            ],
          }
        : {
            data: [
              {
                b64_json: body.includes('Return invalid PNG')
                  ? pixelPng.slice(0, 24)
                  : pixelPng,
              },
            ],
          };
    response
      .writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify(result));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new Error('Expected fixture port');
  return {
    origin: `http://127.0.0.1:${address.port}`,
    requests,
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

test('uploads, pastes, and drops chat images, with first-use consent and explicit local retention', async ({
  context,
  extensionId,
}) => {
  const { origin, requests, close } = await imageFixture();
  try {
    const page = await openChat(await context.newPage(), extensionId);
    await grantHost(context, extensionId, `${origin}/*`);
    const endpoint = `${origin}/v1/chat/completions`;
    await createProfile(
      page,
      endpoint,
      'openai-chat',
      'Vision profile',
      false,
      true,
    );
    const profilePicker = page.getByRole('combobox', {
      name: 'Active AI profile',
    });
    await profilePicker.selectOption({ label: 'Vision profile' });
    const input = page.getByLabel('Attach an image', { exact: true });
    await input.setInputFiles(pngFile);
    await expect(
      page.getByRole('img', { name: 'Image preview' }),
    ).toHaveJSProperty('naturalWidth', 1);
    expect(requests).toHaveLength(0);
    await sendMessage(page, 'Uploaded image');
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText(endpoint);
    await expect(dialog).toContainText('recent text from this conversation');
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    expect(requests).toHaveLength(0);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await dialog.getByRole('button', { name: 'Continue' }).click();
    await expect(
      page.getByText('Screenshot analyzed.', { exact: true }),
    ).toBeVisible();
    expect(requests[0]?.body).toContain(`data:image/png;base64,${pixelPng}`);

    await page.reload();
    await page
      .getByRole('button', { name: 'Uploaded image', exact: true })
      .click();
    await expect(
      page.getByText('Image attachment unavailable on this device.'),
    ).toBeVisible();
    await profilePicker.selectOption({ label: 'Vision profile' });
    const message = page.getByRole('textbox', { name: 'Message', exact: true });
    await message.evaluate((element, base64) => {
      const bytes = Uint8Array.from(atob(base64), (value) =>
        value.charCodeAt(0),
      );
      const clipboardData = new DataTransfer();
      clipboardData.items.add(
        new File([bytes], 'clipboard.png', { type: 'image/png' }),
      );
      element.dispatchEvent(
        new ClipboardEvent('paste', {
          bubbles: true,
          cancelable: true,
          clipboardData,
        }),
      );
    }, pixelPng);
    await expect(
      page.getByRole('img', { name: 'Image preview' }),
    ).toHaveJSProperty('naturalWidth', 1);
    await sendMessage(page, 'Pasted image');
    await expect.poll(() => requests.length).toBe(2);
    await page.getByRole('button', { name: 'Save attachment locally' }).click();
    await expect(
      page.getByText('Image attachment saved on this device.'),
    ).toBeVisible();
    await page.reload();
    await page
      .getByRole('button', { name: 'Uploaded image', exact: true })
      .click();
    await expect(
      page.getByText('Image attachment saved on this device.'),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Delete local attachment' }).click();
    await dialog.getByRole('button', { name: 'Continue' }).click();
    await expect(
      page.getByText('Image attachment unavailable on this device.'),
    ).toHaveCount(2);
    expect(requests).toHaveLength(2);

    await profilePicker.selectOption({ label: 'Vision profile' });
    await input.evaluate((element, base64) => {
      const bytes = Uint8Array.from(atob(base64), (value) =>
        value.charCodeAt(0),
      );
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(
        new File([bytes], 'dropped.png', { type: 'image/png' }),
      );
      element.dispatchEvent(
        new DragEvent('drop', {
          bubbles: true,
          cancelable: true,
          dataTransfer,
        }),
      );
    }, pixelPng);
    await expect(
      page.getByRole('img', { name: 'Image preview' }),
    ).toHaveJSProperty('naturalWidth', 1);
    await sendMessage(page, 'Dropped image');
    await expect.poll(() => requests.length).toBe(3);
    expect(requests.map(({ body }) => body)).toEqual(
      requests.map(() => expect.stringContaining(pixelPng)),
    );
    expect(
      requests[2]?.body.match(new RegExp('data:image/png;base64,', 'g')),
    ).toHaveLength(1);
    await expect(
      page.getByRole('status').filter({ hasText: 'Completed' }),
    ).toBeVisible();
    await input.setInputFiles(pngFile);
    const draftPreview = page
      .locator('form')
      .getByRole('img', { name: 'Image preview' });
    await expect(draftPreview).toHaveJSProperty('naturalWidth', 1);
    await sendMessage(page, 'Cancel image analysis');
    await expect.poll(() => requests.length).toBe(4);
    await page.getByRole('button', { name: 'Cancel request' }).click();
    await expect(
      page.getByRole('status').filter({ hasText: 'Cancelled' }),
    ).toBeVisible();
    await expect(message).toHaveValue('Cancel image analysis');
    await expect(draftPreview).toHaveJSProperty('naturalWidth', 1);
  } finally {
    await close();
  }
});

test('generates, previews, saves, exports, deletes and cancels Images cards through the built extension', async ({
  context,
  extensionId,
}) => {
  const { origin, requests, close } = await imageFixture();
  try {
    const manager = await context.newPage();
    await manager.goto(`chrome-extension://${extensionId}/manager.html`);
    await manager.getByLabel(/语言|Language/).selectOption('en');
    const { projectId } = await rpc(manager, {
      type: 'add-project',
      url: 'https://github.com/local/card-project',
    });
    await rpc(manager, {
      type: 'save-record',
      projectId,
      expectedRevision: 0,
      fields: {
        note: 'Card fixture note',
        explanation: 'Do not share explanation',
        tags: ['private-tag'],
      },
    });
    await manager.goto(
      `chrome-extension://${extensionId}/manager.html?project=${projectId}`,
    );
    await expect(
      rpc(manager, { type: 'ai-visual-card', projectId }),
    ).rejects.toThrow('forbidden');
    const opened = context.waitForEvent('page');
    await manager
      .getByRole('link', { name: 'Open project visual cards' })
      .click();
    const page = await opened;
    await grantHost(context, extensionId, `${origin}/*`);
    const heading = page.getByRole('heading', { name: 'Project visual cards' });
    await expect(heading).toBeVisible();
    await createProfile(
      page,
      `${origin}/v1/images`,
      'openai-images',
      'Images profile',
    );
    await page.getByRole('checkbox', { name: 'Note', exact: true }).check();
    await expect(
      page.getByText('Card fixture note', { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText('Do not share explanation', { exact: true }),
    ).toHaveCount(0);
    const generate = page.getByRole('button', { name: 'Generate card' });
    const dialog = page.getByRole('dialog');
    await generate.click();
    await expect(dialog).toContainText(`${origin}/v1/images/generations`);
    expect(requests).toHaveLength(0);
    await dialog.getByRole('button', { name: 'Continue' }).click();
    const preview = page.getByRole('region', {
      name: 'Unsaved visual card preview',
    });
    await expect(preview.getByRole('img')).toHaveJSProperty('naturalWidth', 1);
    const saved = page.getByRole('region', {
      name: 'Saved visual card',
      exact: true,
    });
    await expect(saved).toHaveCount(0);
    expect(requests[0]?.body).toContain('Card fixture note');
    expect(requests[0]?.body).not.toMatch(
      /Do not share explanation|private-tag|card-project/,
    );
    await page.getByRole('button', { name: 'Save card to project' }).click();
    await expect(saved.getByRole('img')).toHaveJSProperty('naturalWidth', 1);
    await page.reload();
    await expect(saved.getByRole('img')).toHaveJSProperty('naturalWidth', 1);
    const downloadPromise = page.waitForEvent('download');
    await saved.getByRole('link', { name: 'Export image' }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe('project-visual-card.png');
    expect(await readFile(await download.path())).toEqual(pngFile.buffer);
    expect(requests).toHaveLength(1);
    await saved.getByRole('button', { name: 'Delete saved card' }).click();
    await dialog.getByRole('button', { name: 'Continue' }).click();
    await expect(saved).toHaveCount(0);

    await page
      .getByRole('combobox', { name: 'Active AI profile' })
      .selectOption({ label: 'Images profile' });
    await page.getByLabel('Image operation').selectOption('edit');
    const edit = page.getByRole('button', { name: 'Edit an image' });
    const instruction = page.getByLabel('Editing instructions');
    await instruction.fill('Improve contrast');
    await expect(edit).toBeDisabled();
    await page
      .getByLabel('Attach an image', { exact: true })
      .setInputFiles(pngFile);
    await edit.click();
    await expect(dialog).toContainText(`${origin}/v1/images/edits`);
    await dialog.getByRole('button', { name: 'Continue' }).click();
    await expect(preview.getByRole('img')).toHaveJSProperty('naturalWidth', 1);
    expect(requests[1]?.contentType).toMatch(/^multipart\/form-data/);
    expect(requests[1]?.body).toContain('Improve contrast');
    expect(requests[1]?.body).toContain(pngFile.buffer.toString('latin1'));
    await page.getByRole('button', { name: 'Discard preview' }).click();
    await instruction.fill('Cancel the edit');
    await edit.click();
    await dialog.getByRole('button', { name: 'Continue' }).click();
    await expect.poll(() => requests.length).toBe(3);
    await page.getByRole('button', { name: 'Cancel request' }).click();
    await expect(
      page.getByRole('status').filter({ hasText: 'Cancelled' }),
    ).toBeVisible();
    await expect(preview).toHaveCount(0);
    await expect(saved).toHaveCount(0);

    await instruction.fill('Return invalid PNG');
    await edit.click();
    await dialog.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByRole('alert')).toContainText(
      'The response format did not match',
    );
    await expect(preview).toHaveCount(0);

    await instruction.fill('Interrupt the edit');
    await edit.click();
    await dialog.getByRole('button', { name: 'Continue' }).click();
    await expect.poll(() => requests.length).toBe(5);
    const cdp = await context.newCDPSession(page);
    await cdp.send('ServiceWorker.enable');
    await cdp.send('ServiceWorker.stopAllWorkers');
    await page.reload();
    await expect(page.getByRole('alert')).toContainText(
      'The image request was interrupted.',
    );
    await expect(saved).toHaveCount(0);
    expect(requests).toHaveLength(5);
  } finally {
    await close();
  }
});

test('discovers on GitHub and Gitee, saves candidates, and transfers only after a manual fixture Star and confirmation', async ({
  context,
  extensionId,
}) => {
  test.setTimeout(30_000);
  const githubPath = '/fixture-tools/portable-cli';
  const githubUrl = `https://github.com${githubPath}`;
  const githubRepo = {
    id: 401,
    name: 'portable-cli',
    owner: { login: 'fixture-tools' },
    html_url: githubUrl,
    private: false,
    description: 'Official GitHub portable CLI description',
    stargazers_count: 27,
  };
  const giteeRepo = {
    id: 401,
    name: 'Chinese Portable CLI',
    owner: 'fixture-tools',
    path: 'gitee-cli',
    url: 'https://gitee.com/fixture-tools/gitee-cli',
    description: 'Official Gitee CLI description',
  };
  let starred = false;
  const platformRequests: string[] = [];
  const model = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const request = JSON.parse(Buffer.concat(chunks).toString()) as {
      tools: { function: { name: string } }[];
    };
    const name = request.tools[0]?.function.name;
    const args =
      name === 'search_repositories'
        ? { query: 'portable cli' }
        : {
            recommendations: [{ ref: 1, reason: 'description' }],
          };
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        choices: [
          {
            finish_reason: 'tool_calls',
            message: {
              content: 'Unverified prose should stay hidden',
              tool_calls: [
                {
                  type: 'function',
                  id: 'discovery-fixture',
                  function: { name, arguments: JSON.stringify(args) },
                },
              ],
            },
          },
        ],
      }),
    );
  });
  await new Promise<void>((resolve) => model.listen(0, '127.0.0.1', resolve));
  try {
    const address = model.address();
    if (!address || typeof address === 'string')
      throw new Error('Missing model port');
    const modelHost = `http://127.0.0.1:${address.port}`;
    await grantHost(context, extensionId, `${modelHost}/*`);
    await grantHost(context, extensionId, 'https://api.github.com/*');
    await grantHost(context, extensionId, 'https://gitee.com/*');

    await context.route('https://api.github.com/**', async (route) => {
      const { pathname, searchParams } = new URL(route.request().url());
      const method = route.request().method();
      platformRequests.push(`${method} ${pathname}`);
      expect(method).toBe('GET');
      if (pathname === '/user') {
        await route.fulfill({ json: { id: 111, login: 'discovery-account' } });
      } else if (pathname === '/user/starred') {
        await route.fulfill({ json: starred ? [{ repo: githubRepo }] : [] });
      } else if (pathname === '/search/repositories') {
        expect(searchParams.get('q')).toBe('portable cli is:public');
        await route.fulfill({
          json: { items: [githubRepo], incomplete_results: false },
        });
      } else if (pathname === '/repositories/401') {
        await route.fulfill({ json: githubRepo });
      } else if (pathname === `/user/starred${githubPath}`) {
        await route.fulfill({ status: starred ? 204 : 404 });
      } else {
        await route.abort();
      }
    });
    await context.route('https://gitee.com/api/v5/**', async (route) => {
      const { pathname, searchParams } = new URL(route.request().url());
      const method = route.request().method();
      platformRequests.push(`${method} ${pathname}`);
      expect(method).toBe('GET');
      if (pathname === '/api/v5/search/repos') {
        expect(searchParams.get('q')).toBe('portable cli');
        await route.fulfill({ json: { data: [giteeRepo], total_count: 1 } });
      } else {
        await route.abort();
      }
    });
    await context.route(`${githubUrl}*`, async (route) => {
      if (new URL(route.request().url()).searchParams.has('fixture-star'))
        starred = true;
      await route.fulfill({
        contentType: 'text/html',
        body: `<main><h1>Portable CLI</h1><form method="get"><button name="fixture-star" value="1">${starred ? 'Starred' : 'Star'}</button></form></main>`,
      });
    });

    const manager = await context.newPage();
    await manager.goto(`chrome-extension://${extensionId}/manager.html`);
    await manager.getByLabel(/语言|Language/).selectOption('en');
    const token = manager.locator('#token-github');
    await token.fill('fixture-discovery-token');
    await manager
      .locator('form')
      .filter({ has: token })
      .getByRole('button', { name: 'Connect account', exact: true })
      .click();
    await expect
      .poll(
        async () =>
          (await rpc(manager, { type: 'snapshot' })).accounts[0]?.connected,
      )
      .toBe(true);
    await manager.getByRole('link', { name: 'AI chat', exact: true }).click();
    await createProfile(
      manager,
      `${modelHost}/v1/chat/completions`,
      'openai-chat',
      'Discovery fixture',
    );
    await manager
      .getByRole('combobox', { name: 'Active AI profile' })
      .selectOption({ label: 'Discovery fixture' });
    await manager
      .getByRole('combobox', { name: 'Chat action' })
      .selectOption('discover');
    const message = manager.getByRole('textbox', {
      name: 'Message',
      exact: true,
    });
    const find = manager.getByRole('button', { name: 'Find candidates' });
    await message.fill('Find a portable command line tool on GitHub.');
    await expect(find).toBeDisabled();
    await manager.getByLabel('Official search source').selectOption('github');
    await find.click();
    const github = manager
      .getByRole('region', { name: 'Candidate discovery results' })
      .filter({ hasText: 'Official GitHub portable CLI description' });
    await expect(github).toContainText('Platform Stars 27');
    await expect(github).toContainText('AI recommendation reason');
    await expect(
      github.getByRole('link', { name: /fixture-tools\/portable-cli/ }),
    ).toHaveAttribute('href', githubUrl);
    await github.getByRole('button', { name: 'Save candidate' }).click();
    await expect(github.getByRole('status')).toHaveText(
      'Candidate saved locally',
    );

    await message.fill('Find a portable command line tool on Gitee.');
    await manager.getByLabel('Official search source').selectOption('gitee');
    await find.click();
    const gitee = manager
      .getByRole('region', { name: 'Candidate discovery results' })
      .filter({ hasText: 'Official Gitee CLI description' });
    await expect(gitee).toContainText(giteeRepo.url);
    await expect(
      gitee.getByRole('link', { name: /Chinese Portable CLI/ }),
    ).toBeVisible();
    await expect(gitee).not.toContainText('Platform Stars');
    await gitee.getByRole('button', { name: 'Save candidate' }).click();
    await expect(gitee.getByRole('status')).toHaveText(
      'Candidate saved locally',
    );
    await expect(
      manager.getByText('Unverified prose should stay hidden'),
    ).toHaveCount(0);

    const candidateTab = context.waitForEvent('page');
    await github.getByRole('link', { name: 'Saved candidates' }).click();
    const candidatePage = await candidateTab;
    await expect(
      candidatePage.getByRole('heading', {
        name: 'Saved candidates',
        exact: true,
      }),
    ).toBeVisible();
    const shortlist = candidatePage.getByRole('listitem', {
      name: 'fixture-tools/portable-cli',
    });
    await shortlist.getByRole('button', { name: 'Edit candidate' }).click();
    await shortlist
      .getByRole('textbox', { name: 'Note', exact: true })
      .fill('Try the offline mode');
    await shortlist.getByLabel('Tags', { exact: true }).fill('CLI, offline');
    await shortlist.getByRole('button', { name: 'Save record' }).click();
    await expect(shortlist).toContainText('Try the offline mode');
    await shortlist
      .getByLabel('Platform account')
      .selectOption({ label: 'GitHub · discovery-account' });
    const preview = shortlist.getByRole('button', { name: /I starred it/ });
    await preview.click();
    await expect(shortlist.getByRole('alert')).toContainText(
      'Star could not be confirmed',
    );

    const repositoryTab = context.waitForEvent('page');
    await shortlist
      .getByRole('link', { name: /fixture-tools\/portable-cli/ })
      .click();
    const repositoryPage = await repositoryTab;
    await repositoryPage
      .getByRole('button', { name: 'Star', exact: true })
      .click();
    await expect(
      repositoryPage.getByRole('button', { name: 'Starred' }),
    ).toBeVisible();
    await repositoryPage.close();
    await preview.click();
    const previewFields = shortlist.getByRole('region', {
      name: 'Transfer preview',
    });
    await expect(previewFields).toContainText('Try the offline mode');
    await expect(previewFields).toContainText('GitHub · discovery-account');
    await previewFields.getByRole('button', { name: 'Cancel' }).click();
    await expect(shortlist).toBeVisible();
    await preview.click();
    await previewFields
      .getByRole('button', { name: 'Confirm transfer' })
      .click();
    await expect(shortlist).toHaveCount(0);
    const giteeCandidate = candidatePage.getByRole('listitem', {
      name: 'fixture-tools/gitee-cli',
    });
    await expect(giteeCandidate).toContainText(
      'The platform API does not support verifying',
    );
    await giteeCandidate
      .getByRole('button', { name: 'Edit candidate' })
      .click();
    const note = giteeCandidate.getByRole('textbox', {
      name: 'Note',
      exact: true,
    });
    await note.fill('Draft from the first tab');
    const otherTab = await context.newPage();
    await otherTab.goto(`chrome-extension://${extensionId}/ai.html?candidates`);
    const saved = (await rpc(otherTab, { type: 'ai-candidates' })).rows[0];
    if (saved?.repository.platform !== 'gitee')
      throw new Error('Missing saved Gitee candidate');
    await rpc(otherTab, {
      type: 'ai-candidate-edit',
      input: {
        id: saved.id,
        revision: saved.revision,
        note: 'Note saved in the other tab',
        tags: [],
      },
    });
    const refresh = candidatePage.getByRole('button', {
      name: 'Refresh records',
    });
    await refresh.click();
    const savedVersion = giteeCandidate.getByRole('region', {
      name: 'Latest saved version',
    });
    await expect(savedVersion).toContainText('Note saved in the other tab');
    await expect(note).toHaveValue('Draft from the first tab');
    const saveRecord = giteeCandidate.getByRole('button', {
      name: 'Save record',
    });
    await expect(saveRecord).toBeDisabled();
    await savedVersion
      .getByRole('button', { name: 'Keep my draft for next save' })
      .click();
    await saveRecord.click();
    await expect(giteeCandidate).toContainText('Draft from the first tab');

    await giteeCandidate
      .getByRole('button', { name: 'Edit candidate' })
      .click();
    await note.fill('Draft to copy after removal');
    const latest = (await rpc(otherTab, { type: 'ai-candidates' })).rows[0];
    if (!latest) throw new Error('Missing edited candidate');
    await rpc(otherTab, {
      type: 'ai-candidate-remove',
      input: [{ id: latest.id, revision: latest.revision }],
    });
    await refresh.click();
    await expect(giteeCandidate.getByRole('alert')).toContainText(
      'removed in another window',
    );
    await expect(note).toHaveValue('Draft to copy after removal');
    await expect(saveRecord).toBeDisabled();
    await giteeCandidate
      .getByRole('button', { name: 'Cancel', exact: true })
      .click();
    await candidatePage
      .getByRole('dialog')
      .getByRole('button', { name: 'Continue' })
      .click();
    await expect(giteeCandidate).toHaveCount(0);
    await otherTab.close();

    await candidatePage
      .getByRole('link', { name: 'Repository record' })
      .click();
    await expect(
      candidatePage.getByRole('textbox', { name: 'Note', exact: true }),
    ).toHaveValue('Try the offline mode');
    expect(
      platformRequests.filter(
        (request) => request === `GET /user/starred${githubPath}`,
      ),
    ).toHaveLength(4);
  } finally {
    await new Promise<void>((resolve, reject) =>
      model.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
