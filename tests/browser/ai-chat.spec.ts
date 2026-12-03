import { createServer } from 'node:http';
import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from './fixtures';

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
  protocol: (typeof targets)[number]['protocol'],
  name: string,
  streaming = false,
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
