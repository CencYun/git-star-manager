import { test, expect } from './fixtures';
import { githubFixture } from './github-fixture';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const repositoryUrl = 'https://github.com/smoke/example';

test('built extension: confirmed page entry, shared editors, persistence, offline save and safe clear', async ({
  context,
  extensionId,
}, testInfo) => {
  const manager = await context.newPage();
  await manager.goto(`chrome-extension://${extensionId}/manager.html`);
  await manager.getByLabel(/语言|Language/).selectOption('en');
  await manager.getByLabel('Appearance').selectOption('dark');

  await context.route(repositoryUrl, (route) =>
    route.fulfill({ contentType: 'text/html', body: githubFixture() }),
  );
  const github = await context.newPage();
  await github.goto(repositoryUrl);
  await expect(github.getByRole('button', { name: /note/i })).toHaveCount(0);
  // Only this external DOM fixture simulates the platform response; the extension never performs Star.
  await github
    .getByRole('button', { name: 'Star smoke/example', exact: true })
    .click();
  await expect(
    github.getByRole('button', { name: 'Unstar smoke/example', exact: true }),
  ).toBeVisible();
  const noteButton = github.getByRole('button', {
    name: 'Edit repository note',
    exact: true,
  });
  await expect(
    github
      .locator('#native-star-action + [data-star-manager-entry]')
      .getByRole('button', { name: 'Edit repository note', exact: true }),
  ).toBeVisible();
  const starBox = await github.locator('#native-star-action').boundingBox();
  const noteBox = await noteButton.boundingBox();
  if (!starBox || !noteBox) throw new Error('Missing repository actions');
  expect(noteBox.x).toBeGreaterThanOrEqual(starBox.x + starBox.width);
  expect(noteBox.y).toBeLessThan(starBox.y + starBox.height);
  expect(noteBox.y + noteBox.height).toBeGreaterThan(starBox.y);
  await noteButton.click();
  const editor = github.frameLocator('iframe');
  await expect(
    editor.getByRole('textbox', { name: 'Note', exact: true }),
  ).toBeVisible();
  const close = { name: 'Close editor', exact: true };
  const openManager = { name: 'Open manager', exact: true };
  const editorHeader = editor.getByRole('banner');
  await expect(github.getByRole('button', close)).toHaveCount(0);
  await expect(editorHeader.getByRole('button', close)).toBeVisible();
  await expect(editorHeader.getByRole('button', openManager)).toBeInViewport();
  await editor
    .getByRole('textbox', { name: 'Note', exact: true })
    .fill('Read the implementation');
  await editor
    .getByRole('textbox', { name: 'Explanation', exact: true })
    .fill('Personal explanation, not the platform description');
  await editor
    .getByRole('textbox', { name: 'Tags', exact: true })
    .fill(' TypeScript, typescript, JS, javascript');
  await editor
    .getByRole('button', { name: 'Save record', exact: true })
    .click();
  await expect(
    editor.getByText('Saved locally', { exact: true }),
  ).toBeVisible();
  const openedManager = context.waitForEvent('page');
  await editorHeader.getByRole('button', openManager).click();
  const opened = await openedManager;
  await expect(opened).toHaveURL(/manager\.html\?project=/);
  await opened.close();
  await editorHeader.getByRole('button', close).click();
  await expect(github.getByRole('dialog')).toHaveCount(0);
  await expect(noteButton).toBeFocused();
  await noteButton.click();
  await expect(
    editor.getByRole('textbox', { name: 'Note', exact: true }),
  ).toHaveValue('Read the implementation');

  const popup = await context.newPage();
  await popup.setViewportSize({ width: 420, height: 680 });
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  // A popup opened as a test tab must inspect the actual active GitHub tab, not itself.
  await github.bringToFront();
  await popup.reload();
  const popupNote = popup.getByRole('textbox', { name: 'Note', exact: true });
  await expect(popupNote).toHaveValue('Read the implementation');
  await expect(popupNote).toBeInViewport();
  await expect(
    popup.getByRole('banner').getByRole('button', openManager),
  ).toBeInViewport();
  await expect(
    popup.getByRole('region', { name: 'Search results', exact: true }),
  ).toHaveCount(0);
  const explanation = popup.getByRole('textbox', {
    name: 'Explanation',
    exact: true,
  });
  await expect(explanation).toBeHidden();
  await testInfo.attach('popup-current-record', {
    body: await popup.screenshot({
      path: testInfo.outputPath('popup-current-record.png'),
    }),
    contentType: 'image/png',
  });
  await popup.getByText('Explanation and tags', { exact: true }).click();
  await expect(explanation).toHaveValue(
    'Personal explanation, not the platform description',
  );
  await popup.close();

  const cdp = await context.newCDPSession(manager);
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.stopAllWorkers');
  await manager.reload();
  await expect(
    manager.getByRole('textbox', { name: 'Note', exact: true }),
  ).toHaveValue('Read the implementation');
  await context.setOffline(true);
  await manager
    .getByRole('textbox', { name: 'Note', exact: true })
    .fill('Saved while offline');
  await manager
    .getByRole('button', { name: 'Save record', exact: true })
    .click();
  await expect(
    manager.getByText('Saved locally', { exact: true }),
  ).toBeVisible();
  await manager.reload();
  await expect(
    manager.getByRole('textbox', { name: 'Note', exact: true }),
  ).toHaveValue('Saved while offline');
  await testInfo.attach('manager-dark', {
    body: await manager.screenshot(),
    contentType: 'image/png',
  });
  await context.setOffline(false);

  await manager
    .getByRole('button', { name: 'Clear personal fields', exact: true })
    .click();
  await manager
    .getByRole('dialog', { name: 'Confirm this action' })
    .getByRole('button', { name: 'Continue', exact: true })
    .click();
  await expect(
    manager.getByRole('textbox', { name: 'Note', exact: true }),
  ).toHaveValue('');
  await expect(
    manager.getByRole('textbox', { name: 'Explanation', exact: true }),
  ).toHaveValue('');
  await expect(
    manager.getByRole('textbox', { name: 'Tags', exact: true }),
  ).toHaveValue('');
  await expect(
    manager.getByText('Description supplied by the platform', { exact: true }),
  ).toBeVisible();
});

test('navigating to a repository subpage without a Star control removes the page entry', async ({
  context,
  extensionId,
}) => {
  const manager = await context.newPage();
  await manager.goto(`chrome-extension://${extensionId}/manager.html`);
  await manager.getByLabel(/语言|Language/).selectOption('en');
  await context.route(repositoryUrl, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: githubFixture({ starred: true }),
    }),
  );
  const github = await context.newPage();
  await github.goto(repositoryUrl);
  await expect(
    github.getByRole('button', { name: 'Edit repository note' }),
  ).toBeVisible();
  await github.evaluate(() => {
    history.pushState(null, '', '/smoke/example/blob/main/README.md');
    document.querySelector('#native-star')?.remove();
  });
  await expect(
    github.getByRole('button', {
      name: /Edit repository note|Repository unclear/,
    }),
  ).toHaveCount(0);
});

test('ambiguous repository identity leaves native Star intact and creates no project', async ({
  context,
  extensionId,
}) => {
  await context.route(repositoryUrl, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: githubFixture({ identity: false, starred: true }),
    }),
  );
  const github = await context.newPage();
  await github.goto(repositoryUrl);
  await expect(
    github.getByRole('button', { name: 'Unstar smoke/example', exact: true }),
  ).toBeVisible();
  await expect(github.getByRole('button', { name: /note/i })).toHaveCount(0);
  await github
    .getByRole('button', { name: 'Unstar smoke/example', exact: true })
    .click();
  await expect(github.getByText('Not starred', { exact: true })).toBeVisible();
  const manager = await context.newPage();
  await manager.goto(`chrome-extension://${extensionId}/manager.html`);
  await manager.getByLabel(/语言|Language/).selectOption('en');
  await expect(
    manager.getByRole('textbox', { name: 'Note', exact: true }),
  ).toHaveCount(0);
  await expect(
    manager.getByRole('button', { name: 'Add URL', exact: true }),
  ).toBeVisible();
});

test('saved local content and preferences survive a full browser restart', async ({
  playwright,
}) => {
  const profile = await mkdtemp(join(tmpdir(), 'star-manager-smoke-'));
  const extensionPath = resolve('dist');
  const launch = () =>
    playwright.chromium.launchPersistentContext(profile, {
      channel: 'chromium',
      headless: true,
      args: [
        '--disable-extensions-except=' + extensionPath,
        '--load-extension=' + extensionPath,
      ],
    });
  let context = await launch();
  try {
    const worker =
      context.serviceWorkers()[0] ??
      (await context.waitForEvent('serviceworker'));
    const managerUrl = `chrome-extension://${new URL(worker.url()).hostname}/manager.html`;
    const first = await context.newPage();
    await first.goto(managerUrl);
    await first.getByLabel(/语言|Language/).selectOption('en');
    await first.getByLabel('Appearance').selectOption('dark');
    await first
      .getByLabel('GitHub or Gitee repository URL', { exact: true })
      .fill('https://github.com/local/restart');
    await first.getByRole('button', { name: 'Add URL', exact: true }).click();
    await first
      .getByRole('textbox', { name: 'Note', exact: true })
      .fill('Survives a browser restart');
    await first
      .getByRole('button', { name: 'Save record', exact: true })
      .click();
    await expect(
      first.getByText('Saved locally', { exact: true }),
    ).toBeVisible();
    await context.close();
    context = await launch();
    await context.setOffline(true);
    const reopened = await context.newPage();
    await reopened.goto(managerUrl);
    await reopened
      .getByLabel('Library filter', { exact: true })
      .selectOption('unconfirmed');
    await expect(
      reopened.getByRole('textbox', { name: 'Note', exact: true }),
    ).toHaveValue('Survives a browser restart');
    await expect(reopened.getByLabel('Appearance')).toHaveValue('dark');
    await expect(
      reopened
        .getByRole('article')
        .getByText('Unverified local entry · Star not confirmed', {
          exact: true,
        }),
    ).toBeVisible();
  } finally {
    await context.close();
    await rm(profile, { recursive: true, force: true });
  }
});

test('two editors preserve a stale draft and require explicit comparison before replacing saved content', async ({
  context,
  extensionId,
}) => {
  const first = await context.newPage();
  const managerUrl = `chrome-extension://${extensionId}/manager.html`;
  await first.goto(managerUrl);
  await first.getByLabel(/语言|Language/).selectOption('en');
  await first
    .getByLabel('GitHub or Gitee repository URL', { exact: true })
    .fill('https://github.com/local/concurrent');
  await first.getByRole('button', { name: 'Add URL', exact: true }).click();
  await first
    .getByRole('textbox', { name: 'Note', exact: true })
    .fill('Original note');
  await first.getByRole('button', { name: 'Save record', exact: true }).click();
  await expect(first.getByText('Saved locally', { exact: true })).toBeVisible();
  const second = await context.newPage();
  await second.goto(first.url());
  await expect(
    second.getByRole('textbox', { name: 'Note', exact: true }),
  ).toHaveValue('Original note');
  await first
    .getByRole('textbox', { name: 'Note', exact: true })
    .fill('My preserved draft');
  await second
    .getByRole('textbox', { name: 'Note', exact: true })
    .fill('Saved by the other editor');
  await second
    .getByRole('button', { name: 'Save record', exact: true })
    .click();
  await expect(
    first.getByRole('button', { name: 'Save record', exact: true }),
  ).toBeDisabled();
  await expect(
    first.getByRole('textbox', { name: 'Note', exact: true }),
  ).toHaveValue('My preserved draft');
  await first
    .getByRole('button', { name: 'Refresh saved version', exact: true })
    .click();
  await expect(
    first
      .getByRole('region', { name: 'Latest saved version' })
      .getByText('Saved by the other editor', { exact: true }),
  ).toBeVisible();
  await first
    .getByRole('button', { name: 'Keep my draft for next save', exact: true })
    .click();
  await first.getByRole('button', { name: 'Save record', exact: true }).click();
  await expect(first.getByText('Saved locally', { exact: true })).toBeVisible();
  await expect(
    second.getByRole('textbox', { name: 'Note', exact: true }),
  ).toHaveValue('My preserved draft');
});

test('manager explains independent platform-token sync capabilities without exposing tokens', async ({
  context,
  extensionId,
}) => {
  const manager = await context.newPage();
  await manager.goto(`chrome-extension://${extensionId}/manager.html`);
  await manager.getByLabel(/语言|Language/).selectOption('en');

  const accounts = manager.getByRole('region', { name: 'Platform accounts' });
  await expect(accounts).toBeVisible();
  await expect(
    accounts.getByLabel(/GitHub.*Paste a local access token/),
  ).toHaveAttribute('type', 'password');
  await expect(accounts.getByText(/Starring: read/)).toBeVisible();
  await expect(
    accounts.getByText(/No GitHub OAuth client is configured/),
  ).toBeVisible();
  await expect(
    accounts.getByText(/Gitee Stars cannot be imported/),
  ).toBeVisible();
  await expect(
    accounts.getByRole('button', { name: 'Connect account' }),
  ).toHaveCount(2);
  await expect(
    accounts.getByRole('button', { name: 'Connect account' }).first(),
  ).toBeDisabled();
  await expect(
    accounts.getByRole('button', { name: 'Connect account' }).last(),
  ).toBeDisabled();
  await expect(accounts).not.toContainText('ghp_');
});

test('hidden native controls do not trigger extension-attributed deprecated CSS warnings', async ({
  context,
  extensionId,
}) => {
  const github = await context.newPage();
  const cdp = await context.newCDPSession(github);
  const deprecations: string[] = [];
  await cdp.send('Log.enable');
  cdp.on('Log.entryAdded', ({ entry }) => {
    if (
      entry.source === 'deprecation' &&
      entry.stackTrace?.callFrames.some((frame) =>
        frame.url.startsWith(`chrome-extension://${extensionId}/`),
      )
    )
      deprecations.push(entry.text);
  });
  await context.route(repositoryUrl, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: githubFixture({ starred: true }).replace(
        '</main>',
        `<div style="display:none"><form action="/smoke/example/star">
          <button style="position-visibility:var(--native-visibility, anchors-visible)">Star</button>
        </form></div></main>`,
      ),
    }),
  );
  await github.goto(repositoryUrl);
  await github.waitForSelector('[data-star-manager-entry]', {
    state: 'attached',
  });
  expect(deprecations).toEqual([]);
});

test('manager exports scoped JSON and restores it only after reviewing and confirming the preview', async ({
  context,
  extensionId,
}) => {
  const manager = await context.newPage();
  await manager.goto(`chrome-extension://${extensionId}/manager.html`);
  await manager.getByLabel(/语言|Language/).selectOption('en');
  await manager
    .getByLabel('GitHub or Gitee repository URL')
    .fill('https://github.com/backup/example');
  await manager.getByRole('button', { name: 'Add URL', exact: true }).click();
  await manager
    .getByRole('textbox', { name: 'Note', exact: true })
    .fill('Backup me');
  await manager
    .getByRole('button', { name: 'Save record', exact: true })
    .click();
  await expect(
    manager.getByText('Saved locally', { exact: true }),
  ).toBeVisible();

  const downloadPromise = manager.waitForEvent('download');
  await manager
    .getByRole('button', { name: 'Export selected scopes', exact: true })
    .click();
  const download = await downloadPromise;
  const downloadPath = await download.path();
  if (!downloadPath) throw new Error('Backup download did not finish');
  const exported = JSON.parse(await readFile(downloadPath, 'utf8')) as {
    format: string;
    projects: { record: { note: string } }[];
  };
  expect(exported.format).toBe('star-manager-backup');
  expect(exported.projects[0]?.record.note).toBe('Backup me');
  expect(await readFile(downloadPath, 'utf8')).not.toMatch(
    /token|credential|conversation|image/i,
  );

  await manager
    .getByRole('button', { name: 'Clear personal fields', exact: true })
    .click();
  await manager
    .getByRole('dialog', { name: 'Confirm this action' })
    .getByRole('button', { name: 'Continue', exact: true })
    .click();
  await expect(
    manager.getByRole('textbox', { name: 'Note', exact: true }),
  ).toHaveValue('');
  await manager.getByLabel('Choose backup JSON').setInputFiles({
    name: 'future.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ ...exported, version: 2 })),
  });
  await expect(
    manager.getByText(
      'This file is invalid, unsupported, or too large. Local records were not changed.',
      { exact: true },
    ),
  ).toBeVisible();
  await expect(
    manager.getByRole('textbox', { name: 'Note', exact: true }),
  ).toHaveValue('');

  await manager.getByLabel('Choose backup JSON').setInputFiles(downloadPath);
  await expect(manager.getByText(/matched: 1/i)).toBeVisible();
  await manager
    .getByRole('button', { name: 'Confirm import', exact: true })
    .click();
  await manager
    .getByRole('dialog', { name: 'Confirm this action' })
    .getByRole('button', { name: 'Continue', exact: true })
    .click();
  await expect(
    manager.getByRole('textbox', { name: 'Note', exact: true }),
  ).toHaveValue('Backup me');
});
