import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { githubFixture } from './github-fixture';
import { giteeFixture, starListFixture } from './platform-fixture';

async function openManager(page: Page, extensionId: string) {
  await page.goto(`chrome-extension://${extensionId}/manager.html`);
  await page.getByLabel(/语言|Language/).selectOption('en');
}

async function enableGitee(manager: Page) {
  const extensionId = new URL(manager.url()).hostname;
  const settings = await manager.context().newPage();
  try {
    // Headless Chromium cannot click its native permission prompt; preapprove only the host in browser settings.
    await settings.goto(`chrome://extensions/?id=${extensionId}`);
    await settings.evaluate(async (id) => {
      const browserSettings = chrome as typeof chrome & {
        developerPrivate: {
          addHostPermission(extensionId: string, host: string): Promise<void>;
        };
      };
      await browserSettings.developerPrivate.addHostPermission(
        id,
        'https://gitee.com/*',
      );
    }, extensionId);
  } finally {
    await settings.close();
  }
  await manager
    .getByRole('button', { name: 'Gitee — Enable page notes', exact: true })
    .click();
  await expect(
    manager.getByRole('button', {
      name: 'Gitee — Disable page notes',
      exact: true,
    }),
  ).toBeEnabled();
}

async function saveNote(page: Page, note: string) {
  const editor = page.frameLocator('iframe');
  await editor.getByRole('textbox', { name: 'Note', exact: true }).fill(note);
  await editor
    .getByRole('button', { name: 'Save record', exact: true })
    .click();
  await expect(
    editor.getByText('Saved locally', { exact: true }),
  ).toBeVisible();
  await editor
    .getByRole('button', { name: 'Close editor', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

test('Gitee opt-in: newly starred, hidden controls, shared edits and retained unstarred records', async ({
  context,
  extensionId,
}, testInfo) => {
  const manager = await context.newPage();
  await openManager(manager, extensionId);
  await manager.getByLabel('Appearance').selectOption('dark');
  await context.route('https://gitee.com/smoke/example', (route) =>
    route.fulfill({ contentType: 'text/html', body: giteeFixture(false) }),
  );
  const gitee = await context.newPage();
  await gitee.goto('https://gitee.com/smoke/example');
  await expect(
    gitee.getByRole('button', { name: 'Edit repository note', exact: true }),
  ).toHaveCount(0);
  await enableGitee(manager);
  await gitee.getByRole('link', { name: 'Star', exact: true }).click();
  const entry = gitee.getByRole('button', {
    name: 'Edit repository note',
    exact: true,
  });
  await expect(entry).toBeVisible();
  await entry.focus();
  await gitee.keyboard.press('Enter');
  const editor = gitee.frameLocator('iframe');
  await editor
    .getByRole('textbox', { name: 'Note', exact: true })
    .fill('Gitee local note');
  await editor
    .getByRole('textbox', { name: 'Explanation', exact: true })
    .fill('Independent personal explanation');
  await editor
    .getByRole('textbox', { name: 'Tags', exact: true })
    .fill(' Tools, tools, JS, javascript');
  await editor
    .getByRole('button', { name: 'Save record', exact: true })
    .click();
  await expect(
    editor.getByText('Saved locally', { exact: true }),
  ).toBeVisible();
  await expect(
    editor.getByText('Gitee platform description', { exact: true }),
  ).toBeVisible();
  await editor.getByLabel('Language').selectOption('zh-CN');
  await expect(
    editor.getByRole('textbox', { name: '备注', exact: true }),
  ).toHaveValue('Gitee local note');
  await testInfo.attach('gitee-editor-dark-zh', {
    body: await gitee.screenshot(),
    contentType: 'image/png',
  });
  await editor.getByLabel('语言').selectOption('en');
  await editor
    .getByRole('button', { name: 'Close editor', exact: true })
    .click();
  await expect(gitee.getByRole('dialog')).toHaveCount(0);

  await entry.click();
  await editor
    .getByRole('textbox', { name: 'Note', exact: true })
    .fill('Draft survives native loading');
  // Only the external native DOM fixture changes: temporary recognition loss must not destroy the React draft.
  await gitee.locator('.star-container').evaluate((control) => {
    control.setAttribute('hidden', '');
  });
  await expect(entry).toHaveCount(0);
  await expect(
    editor.getByRole('textbox', { name: 'Note', exact: true }),
  ).toHaveValue('Draft survives native loading');
  await editor
    .getByRole('textbox', { name: 'Note', exact: true })
    .press('Escape');
  await editor
    .getByRole('dialog', { name: 'Confirm this action', exact: true })
    .getByRole('button', { name: 'Cancel', exact: true })
    .click();
  await expect(
    editor.getByRole('textbox', { name: 'Note', exact: true }),
  ).toHaveValue('Draft survives native loading');
  await editor
    .getByRole('button', { name: 'Save record', exact: true })
    .click();
  await expect(
    editor.getByText('Saved locally', { exact: true }),
  ).toBeVisible();
  await editor
    .getByRole('button', { name: 'Close editor', exact: true })
    .click();
  await manager.reload();
  await expect(
    manager.getByRole('textbox', { name: 'Note', exact: true }),
  ).toHaveValue('Draft survives native loading');
  await expect(
    manager.getByText('Star observed on page', { exact: true }),
  ).toBeVisible();
  await gitee
    .getByRole('button', { name: 'Restore native control', exact: true })
    .click();
  await expect(entry).toBeVisible();
  await gitee.reload();
  // Reload serves the fixture's unstarred state, not a network success inferred by the extension.
  await expect(entry).toHaveCount(0);
  await manager.reload();
  await manager.getByLabel('Library filter').selectOption('cancelled');
  await expect(
    manager.getByRole('textbox', { name: 'Note', exact: true }),
  ).toHaveValue('Draft survives native loading');
  await expect(
    manager.getByText('Star cancelled · personal record retained', {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    manager.getByRole('textbox', { name: 'Tags', exact: true }),
  ).toHaveValue('tools, js, javascript');
});

for (const platform of ['github', 'gitee'] as const) {
  test(`${platform} Star list: dynamic rows, SPA redraw and cancellation keep one editable record per identity`, async ({
    context,
    extensionId,
  }) => {
    const manager = await context.newPage();
    await openManager(manager, extensionId);
    if (platform === 'gitee') await enableGitee(manager);
    const listUrl =
      platform === 'github'
        ? 'https://github.com/smoke-user?tab=stars'
        : 'https://gitee.com/smoke-user/starred';
    await context.route(`${listUrl}*`, (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: starListFixture(platform),
      }),
    );
    const page = await context.newPage();
    await page.goto(listUrl);
    const notes = page.getByRole('button', {
      name: 'Edit repository note',
      exact: true,
    });
    await expect(notes).toHaveCount(1);
    await notes.first().click();
    await saveNote(page, `${platform} list note`);
    await page.getByRole('button', { name: 'Load more', exact: true }).click();
    await expect(notes).toHaveCount(2);
    await page
      .getByRole('button', { name: 'Redraw list', exact: true })
      .click();
    await page
      .getByRole('button', { name: 'Next list page', exact: true })
      .click();
    await expect(notes).toHaveCount(2);
    await notes.first().click();
    await expect(
      page
        .frameLocator('iframe')
        .getByRole('textbox', { name: 'Note', exact: true }),
    ).toHaveValue(`${platform} list note`);
    await page
      .frameLocator('iframe')
      .getByRole('button', { name: 'Close editor', exact: true })
      .click();
    const unstar = page.getByRole(platform === 'github' ? 'button' : 'link', {
      name:
        platform === 'github'
          ? 'Unstar this repository'
          : 'Unstar smoke/example',
      exact: true,
    });
    await unstar.first().click();
    await expect(notes).toHaveCount(1);
    await manager.reload();
    await manager.getByLabel('Library filter').selectOption('cancelled');
    const library = manager.getByRole('complementary', {
      name: 'Local library',
      exact: true,
    });
    await expect(
      library.getByRole('button').filter({ hasText: 'smoke/example' }),
    ).toHaveCount(1);
    await library
      .getByRole('button')
      .filter({ hasText: 'smoke/example' })
      .click();
    await expect(
      manager.getByRole('textbox', { name: 'Note', exact: true }),
    ).toHaveValue(`${platform} list note`);
    await expect(
      manager.getByText('Star cancelled · personal record retained', {
        exact: true,
      }),
    ).toBeVisible();

    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    await expect(
      popup.getByRole('status', { name: 'Sync status', exact: true }),
    ).toContainText('No accounts connected');
    const recent = popup.getByRole('region', {
      name: 'Recently modified personal records',
      exact: true,
    });
    await expect(
      recent.getByRole('button').filter({ hasText: 'smoke/example' }),
    ).toHaveCount(0);
    await page
      .getByRole(platform === 'github' ? 'button' : 'link', {
        name:
          platform === 'github' ? 'Star this repository' : 'Star smoke/example',
        exact: true,
      })
      .click();
    await recent
      .getByRole('button')
      .filter({ hasText: 'smoke/example' })
      .click();
    await expect(
      popup.getByRole('textbox', { name: 'Note', exact: true }),
    ).toHaveValue(`${platform} list note`);
    await expect(
      popup.getByRole('region', {
        name: 'Recently starred · known times only',
        exact: true,
      }),
    ).toHaveCount(0);
    const openedManager = context.waitForEvent('page');
    await popup
      .getByRole('button', { name: 'Open manager', exact: true })
      .click();
    await expect(await openedManager).toHaveURL(/\/manager\.html\?project=/);
  });
}

test('platform toggles and native permission revocation clean existing entries without losing local records', async ({
  context,
  extensionId,
}, testInfo) => {
  const manager = await context.newPage();
  await openManager(manager, extensionId);
  await context.route('https://github.com/smoke/example', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: githubFixture({ starred: true }),
    }),
  );
  await context.route('https://gitee.com/smoke/example', (route) =>
    route.fulfill({ contentType: 'text/html', body: giteeFixture() }),
  );
  const github = await context.newPage();
  await github.goto('https://github.com/smoke/example');
  await github
    .getByRole('button', { name: 'Edit repository note', exact: true })
    .click();
  await saveNote(github, 'GitHub only');
  await enableGitee(manager);
  const gitee = await context.newPage();
  await gitee.goto('https://gitee.com/smoke/example');
  await gitee
    .getByRole('button', { name: 'Edit repository note', exact: true })
    .click();
  await saveNote(gitee, 'Gitee only');
  const popup = await context.newPage();
  await popup.setViewportSize({ width: 420, height: 680 });
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  const recent = popup.getByRole('region', {
    name: 'Recently modified personal records',
    exact: true,
  });
  const githubRecent = recent.getByRole('button').filter({ hasText: 'GitHub' });
  await githubRecent.focus();
  await githubRecent.press('Enter');
  await popup
    .getByRole('textbox', { name: 'Note', exact: true })
    .fill('Unsaved popup draft');
  const giteeRecent = recent.getByRole('button').filter({ hasText: 'Gitee' });
  await giteeRecent.click();
  await popup
    .getByRole('dialog', { name: 'Confirm this action', exact: true })
    .getByRole('button', { name: 'Cancel', exact: true })
    .click();
  await expect(
    popup.getByRole('textbox', { name: 'Note', exact: true }),
  ).toHaveValue('Unsaved popup draft');
  await giteeRecent.click();
  await popup
    .getByRole('dialog', { name: 'Confirm this action', exact: true })
    .getByRole('button', { name: 'Continue', exact: true })
    .click();
  await expect(
    popup.getByRole('textbox', { name: 'Note', exact: true }),
  ).toHaveValue('Gitee only');
  expect(
    await popup.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await testInfo.attach('popup-recent-records', {
    body: await popup.screenshot({ fullPage: true }),
    contentType: 'image/png',
  });
  await popup.close();
  await manager
    .getByRole('button', { name: 'GitHub — Disable page notes', exact: true })
    .click();
  await expect(
    github.getByRole('button', { name: 'Edit repository note', exact: true }),
  ).toHaveCount(0);
  await expect(
    gitee.getByRole('button', { name: 'Edit repository note', exact: true }),
  ).toHaveCount(1);
  await github.reload();
  await expect(
    github.getByRole('button', { name: 'Edit repository note', exact: true }),
  ).toHaveCount(0);
  await manager
    .getByRole('button', { name: 'GitHub — Enable page notes', exact: true })
    .click();
  await expect(
    github.getByRole('button', { name: 'Edit repository note', exact: true }),
  ).toHaveCount(1);
  await manager
    .getByRole('button', { name: 'Gitee — Disable page notes', exact: true })
    .click();
  await expect(
    gitee.getByRole('button', { name: 'Edit repository note', exact: true }),
  ).toHaveCount(0);
  await enableGitee(manager);
  await expect(
    gitee.getByRole('button', { name: 'Edit repository note', exact: true }),
  ).toHaveCount(1);
  // Remove the real optional browser permission at the browser boundary, not application state.
  expect(
    await manager.evaluate(() =>
      chrome.permissions.remove({ origins: ['https://gitee.com/*'] }),
    ),
  ).toBe(true);
  await expect(
    gitee.getByRole('button', { name: 'Edit repository note', exact: true }),
  ).toHaveCount(0);
  await expect(
    manager.getByRole('button', {
      name: 'Gitee — Enable page notes',
      exact: true,
    }),
  ).toBeEnabled();
  await expect(
    github.getByRole('button', { name: 'Edit repository note', exact: true }),
  ).toHaveCount(1);
  const library = manager.getByRole('complementary', {
    name: 'Local library',
    exact: true,
  });
  const choices = library
    .getByRole('button')
    .filter({ hasText: 'smoke/example' });
  await expect(choices).toHaveCount(2);
  await choices.filter({ hasText: 'Gitee' }).click();
  await expect(
    manager.getByRole('textbox', { name: 'Note', exact: true }),
  ).toHaveValue('Gitee only');
  await manager
    .getByRole('textbox', { name: 'Note', exact: true })
    .fill('Still editable without platform access');
  await manager
    .getByRole('button', { name: 'Save record', exact: true })
    .click();
  await expect(
    manager.getByText('Saved locally', { exact: true }),
  ).toBeVisible();
  await choices.filter({ hasText: 'GitHub' }).click();
  await expect(
    manager.getByRole('textbox', { name: 'Note', exact: true }),
  ).toHaveValue('GitHub only');
});

test('page observations cannot cross platforms, leave their repository or read personal records', async ({
  context,
  extensionId,
}) => {
  const manager = await context.newPage();
  await openManager(manager, extensionId);
  await context.route('https://github.com/smoke/example', (route) =>
    route.fulfill({ contentType: 'text/html', body: githubFixture() }),
  );
  const github = await context.newPage();
  await github.goto('https://github.com/smoke/example');
  const worker = context.serviceWorkers()[0];
  if (!worker) throw new Error('Extension worker unavailable');
  const codes = await worker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({
      url: 'https://github.com/smoke/example',
    });
    if (tab?.id === undefined) throw new Error('Fixture tab unavailable');
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: async () => {
        const observation = {
          stableId: null,
          platformDescription: null,
          viewerLogin: null,
          starred: true,
        };
        const responses = await Promise.all([
          chrome.runtime.sendMessage({
            channel: 'star-manager',
            type: 'snapshot',
          }),
          chrome.runtime.sendMessage({
            channel: 'star-manager',
            type: 'observe',
            observation: {
              ...observation,
              url: 'https://gitee.com/smoke/example',
            },
          }),
          chrome.runtime.sendMessage({
            channel: 'star-manager',
            type: 'observe',
            observation: {
              ...observation,
              url: 'https://github.com/smoke/other',
            },
          }),
        ]);
        return responses.map((response: { ok: boolean; code?: string }) => ({
          ok: response.ok,
          code: response.code,
        }));
      },
    });
    return result?.result;
  });
  expect(codes).toEqual([
    { ok: false, code: 'forbidden' },
    { ok: false, code: 'forbidden' },
    { ok: false, code: 'forbidden' },
  ]);
  await manager.reload();
  await expect(
    manager.getByRole('heading', {
      name: 'Give your next Star some context.',
      exact: true,
    }),
  ).toBeVisible();
});

test('popup orders only explicitly dated confirmed Stars and does not treat repository update time as Star time', async ({
  context,
  extensionId,
}) => {
  const manager = await context.newPage();
  await openManager(manager, extensionId);
  const listUrl = 'https://github.com/smoke-user?tab=stars';
  await context.route(listUrl, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: starListFixture('github'),
    }),
  );
  const list = await context.newPage();
  await list.goto(listUrl);
  await list.getByRole('button', { name: 'Load more', exact: true }).click();
  await expect(
    list.getByRole('button', { name: 'Edit repository note', exact: true }),
  ).toHaveCount(2);
  const worker = context.serviceWorkers()[0];
  if (!worker) throw new Error('Extension worker unavailable');
  // Structured Adapter-seam fixtures supply known times; native DOM fixture contains only repository Updated time.
  await worker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({
      url: 'https://github.com/smoke-user?tab=stars',
    });
    if (tab?.id === undefined) throw new Error('Fixture tab unavailable');
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: async () => {
        for (const [name, starredAt] of [
          ['example', '2024-01-02T03:04:05Z'],
          ['second', '2025-02-03T04:05:06Z'],
          ['unknown-time', null],
        ]) {
          const result = await chrome.runtime.sendMessage({
            channel: 'star-manager',
            type: 'observe',
            observation: {
              url: 'https://github.com/smoke/' + name,
              stableId: null,
              platformDescription: null,
              viewerLogin: 'smoke-user',
              starred: true,
              starredAt,
            },
          });
          if (!result.ok) throw new Error('Fixture observation failed');
        }
      },
    });
  });
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  await expect(
    popup.getByRole('status', { name: 'Sync status', exact: true }),
  ).toHaveText(/No accounts connected/);
  const knownStars = popup.getByRole('region', {
    name: 'Recently starred · known times only',
    exact: true,
  });
  await expect(knownStars.getByRole('button')).toHaveCount(2);
  await expect(knownStars.getByRole('button').first()).toContainText(
    'smoke/second',
  );
  await expect(knownStars.getByRole('button').last()).toContainText(
    'smoke/example',
  );
  await knownStars.getByRole('button').first().click();
  await expect(popup.getByRole('heading', { level: 2 })).toContainText([
    'smoke/second',
    'Recently starred · known times only',
  ]);
});

test('Gitee list identities preserve distinct URL case through shared editors and cancellation', async ({
  context,
  extensionId,
}) => {
  const manager = await context.newPage();
  await openManager(manager, extensionId);
  await enableGitee(manager);
  const listUrl = 'https://gitee.com/smoke-user/starred';
  await context.route(listUrl, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: starListFixture('gitee', ['Example', 'example']),
    }),
  );
  const page = await context.newPage();
  await page.goto(listUrl);
  const entries = page.getByRole('button', {
    name: 'Edit repository note',
    exact: true,
  });
  await expect(entries).toHaveCount(2);
  await page
    .locator('#row-Example')
    .getByRole('button', { name: 'Edit repository note', exact: true })
    .click();
  await saveNote(page, 'Uppercase identity');
  await page
    .locator('#row-example')
    .getByRole('button', { name: 'Edit repository note', exact: true })
    .click();
  await saveNote(page, 'Lowercase identity');
  for (const [name, note] of [
    ['Example', 'Uppercase identity'],
    ['example', 'Lowercase identity'],
  ]) {
    await page
      .locator(`#row-${name}`)
      .getByRole('button', { name: 'Edit repository note', exact: true })
      .click();
    await expect(
      page
        .frameLocator('iframe')
        .getByRole('textbox', { name: 'Note', exact: true }),
    ).toHaveValue(note ?? '');
    await page
      .frameLocator('iframe')
      .getByRole('button', { name: 'Close editor', exact: true })
      .click();
  }
  await page
    .getByRole('link', { name: 'Unstar smoke/Example', exact: true })
    .click();
  await expect(
    page
      .locator('#row-Example')
      .getByRole('button', { name: 'Edit repository note', exact: true }),
  ).toHaveCount(0);
  await expect(
    page
      .locator('#row-example')
      .getByRole('button', { name: 'Edit repository note', exact: true }),
  ).toBeVisible();
  await manager.reload();
  await manager.getByLabel('Library filter').selectOption('all');
  await expect(
    manager
      .getByRole('complementary', { name: 'Local library', exact: true })
      .getByRole('button')
      .filter({ hasText: 'smoke/' }),
  ).toHaveCount(2);
});

test('a repository named stars remains editable on its repository page, popup and genuine Star list', async ({
  context,
  extensionId,
}) => {
  const manager = await context.newPage();
  await openManager(manager, extensionId);
  const repositoryUrl = 'https://github.com/smoke/stars';
  await context.route(repositoryUrl, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: githubFixture({ starred: true }).replaceAll(
        'smoke/example',
        'smoke/stars',
      ),
    }),
  );
  const repository = await context.newPage();
  await repository.goto(repositoryUrl);
  await repository
    .getByRole('button', { name: 'Edit repository note', exact: true })
    .click();
  await saveNote(repository, 'Repository named stars');
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  await repository.bringToFront();
  await popup.reload();
  await expect(
    popup.getByRole('textbox', { name: 'Note', exact: true }),
  ).toHaveValue('Repository named stars');
  const listUrl = 'https://github.com/smoke-user?tab=stars';
  await context.route(listUrl, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: starListFixture('github', ['stars']),
    }),
  );
  await repository.goto(listUrl);
  await repository
    .getByRole('button', { name: 'Edit repository note', exact: true })
    .click();
  await expect(
    repository
      .frameLocator('iframe')
      .getByRole('textbox', { name: 'Note', exact: true }),
  ).toHaveValue('Repository named stars');
});
