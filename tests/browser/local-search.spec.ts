import type { BrowserContext, Page } from '@playwright/test';
import type {
  AppRequest,
  ResponseValues,
  RpcResult,
} from '../../src/runtime/messages';
import type { LocalSearchQuery } from '../../src/application/types';
import { test, expect } from './fixtures';
import { githubFixture } from './github-fixture';

async function rpc<T extends AppRequest>(
  page: Page,
  message: T,
): Promise<ResponseValues[T['type']]> {
  const result = await page.evaluate(
    async (request) =>
      (await chrome.runtime.sendMessage({
        channel: 'star-manager',
        ...request,
      })) as RpcResult<ResponseValues[T['type']]>,
    message,
  );
  if (!result.ok) throw new Error(result.code);
  return result.value;
}

async function openManager(page: Page, extensionId: string) {
  await page.goto(`chrome-extension://${extensionId}/manager.html`);
  await page.getByLabel(/语言|Language/).selectOption('en');
}

async function allowGitHubApi(context: BrowserContext, extensionId: string) {
  const settings = await context.newPage();
  try {
    await settings.goto(`chrome://extensions/?id=${extensionId}`);
    await settings.evaluate(async (id) => {
      const browserSettings = chrome as typeof chrome & {
        developerPrivate: {
          addHostPermission(extensionId: string, host: string): Promise<void>;
        };
      };
      await browserSettings.developerPrivate.addHostPermission(
        id,
        'https://api.github.com/*',
      );
    }, extensionId);
  } finally {
    await settings.close();
  }
}

test('manager and popup search local records, expose incomplete sources, and refresh after edits', async ({
  context,
  extensionId,
}, testInfo) => {
  const manager = await context.newPage();
  await openManager(manager, extensionId);
  const repository = () => ({
    id: 90101,
    owner: { login: 'search-user' },
    name: 'compass',
    description: 'Needle local reference',
    topics: ['needle', 'guide'],
    updated_at: '2026-01-01T00:00:00Z',
  });
  await context.route('https://api.github.com/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/user') {
      await route.fulfill({ json: { id: 80101, login: 'fixture-user' } });
      return;
    }
    if (path === '/user/starred') {
      await route.fulfill({
        json: [{ repo: repository(), starred_at: '2026-02-03T04:05:06Z' }],
      });
      return;
    }
    if (path.startsWith('/repos/') || path.startsWith('/repositories/')) {
      await route.fulfill({ json: repository() });
      return;
    }
    if (path.startsWith('/user/starred/')) {
      await route.fulfill({ status: 204 });
      return;
    }
    throw new Error(`Unexpected platform fixture request: ${path}`);
  });
  await allowGitHubApi(context, extensionId);

  await manager.locator('#token-github').fill('browser-fixture-token');
  await manager
    .locator('form')
    .filter({ has: manager.locator('#token-github') })
    .getByRole('button', { name: 'Connect account', exact: true })
    .click();
  await expect
    .poll(
      async () => (await rpc(manager, { type: 'snapshot' })).accounts.length,
    )
    .toBe(1);
  const account = (await rpc(manager, { type: 'snapshot' })).accounts.find(
    (item) => item.platform === 'github',
  );
  if (!account)
    throw new Error('Connection UI did not create the fixture account');
  await rpc(manager, { type: 'sync-account', accountId: account.id });
  const apiProject = (await rpc(manager, { type: 'snapshot' })).projects.find(
    (item) => item.repository.url === 'https://github.com/search-user/compass',
  );
  if (!apiProject)
    throw new Error('Fixture sync did not create the search record');
  await rpc(manager, {
    type: 'save-record',
    projectId: apiProject.id,
    fields: {
      note: 'Private local context',
      explanation: 'Curated explanation',
      tags: ['guide', 'reviewed'],
    },
    expectedRevision: apiProject.record.revision,
  });

  const observedUrl = 'https://github.com/search-observation/example';
  await context.route(observedUrl, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: githubFixture({ starred: true }).replaceAll(
        'smoke/example',
        'search-observation/example',
      ),
    }),
  );
  const observedPage = await context.newPage();
  await observedPage.goto(observedUrl);
  await expect(
    observedPage.getByRole('button', {
      name: 'Edit repository note',
      exact: true,
    }),
  ).toBeVisible();
  await observedPage.close();

  const unconfirmed = await rpc(manager, {
    type: 'add-project',
    url: 'https://github.com/local/unverified',
  });
  await rpc(manager, {
    type: 'save-record',
    projectId: unconfirmed.projectId,
    fields: {
      note: 'Private unverified context',
      explanation: 'Unverified explanation',
      tags: ['guide', 'reviewed'],
    },
    expectedRevision: 0,
  });

  const query: LocalSearchQuery = {
    text: 'compass needle',
    platform: 'github',
    accountId: account.id,
    starState: 'active',
    tags: ['GUIDE', 'reviewed'],
    hasNote: true,
    hasExplanation: true,
    availability: 'available',
    sort: 'name-asc',
  };
  const response = await rpc(manager, { type: 'search', query });
  expect(response.projectIds).toContain(apiProject.id);
  expect(response.query.tags).toEqual(['guide', 'reviewed']);

  const localSearch = manager.getByRole('region', {
    name: 'Local search',
    exact: true,
  });
  const searchFields = localSearch.getByRole('group', {
    name: 'Search fields',
    exact: true,
  });
  await expect(searchFields.getByRole('checkbox')).toHaveCount(8);
  const searchText = localSearch.getByRole('textbox', {
    name: 'Search local Stars',
    exact: true,
  });
  const libraryFilter = localSearch.getByLabel('Library filter', {
    exact: true,
  });
  const platform = localSearch.getByLabel('Platform', { exact: true });
  const platformAccount = localSearch.getByLabel('Platform account', {
    exact: true,
  });
  const hasNote = localSearch.getByLabel('Has note', { exact: true });
  const hasExplanation = localSearch.getByLabel('Has explanation', {
    exact: true,
  });
  const availability = localSearch.getByLabel('Availability', { exact: true });
  const sort = localSearch.getByLabel('Sort results', { exact: true });
  const tags = localSearch.getByRole('textbox', {
    name: 'Filter tags',
    exact: true,
  });
  await searchText.fill(query.text ?? '');
  await libraryFilter.selectOption('active');
  await platform.selectOption('github');
  await platformAccount.selectOption(account.id);
  await tags.pressSequentially('GUIDE, reviewed');
  await hasNote.selectOption({ label: 'Yes' });
  await hasExplanation.selectOption({ label: 'Yes' });
  await availability.selectOption({ label: 'Available' });
  await sort.selectOption({ label: 'Name (A–Z)' });
  await localSearch
    .getByRole('button', { name: 'Search', exact: true })
    .click();
  await expect
    .poll(() => new URL(manager.url()).searchParams.get('search'))
    .toContain('name-asc');
  const linkedQuery = JSON.parse(
    new URL(manager.url()).searchParams.get('search') ?? 'null',
  ) as LocalSearchQuery;
  expect(linkedQuery).toMatchObject({
    text: 'compass needle',
    fields: expect.arrayContaining([
      'name',
      'owner',
      'path',
      'platformDescription',
      'topics',
      'note',
      'explanation',
      'tags',
    ]),
    platform: 'github',
    accountId: account.id,
    starState: 'active',
    tags: ['guide', 'reviewed'],
    hasNote: true,
    hasExplanation: true,
    availability: 'available',
    sort: 'name-asc',
  });

  const results = manager.getByRole('complementary', {
    name: 'Local library',
    exact: true,
  });
  const matchingRecord = results
    .getByRole('button')
    .filter({ hasText: 'search-user/compass' });
  await expect(matchingRecord).toHaveCount(1);
  await expect(localSearch).toContainText('fixture-user');
  await expect(localSearch).toContainText(/last.*sync/i);
  await expect(searchText).toHaveValue('compass needle');
  await expect(libraryFilter).toHaveValue('active');
  await expect(platformAccount).toHaveValue(account.id);
  await expect(hasNote.locator('option:checked')).toHaveText('Yes');
  await expect(hasExplanation.locator('option:checked')).toHaveText('Yes');
  await expect(availability.locator('option:checked')).toHaveText('Available');
  await expect(sort.locator('option:checked')).toHaveText('Name (A–Z)');
  await testInfo.attach('local-search-manager', {
    body: await manager.screenshot({
      path: testInfo.outputPath('local-search-manager.png'),
      fullPage: true,
    }),
    contentType: 'image/png',
  });

  await matchingRecord.focus();
  await matchingRecord.press('Enter');
  await expect
    .poll(() => new URL(manager.url()).searchParams.get('project'))
    .toBe(apiProject.id);
  const note = manager.getByRole('textbox', { name: 'Note', exact: true });
  await expect(note).toHaveValue('Private local context');

  await searchText.fill('private');
  await searchText.press('Enter');
  await expect(
    results.getByRole('button').filter({ hasText: 'search-user/compass' }),
  ).toHaveCount(1);
  const noteField = searchFields.getByRole('checkbox', {
    name: 'Note',
    exact: true,
  });
  await noteField.uncheck();
  await searchText.press('Enter');
  await expect(matchingRecord).toHaveCount(0);
  await expect(
    results.getByRole('status').filter({
      hasText: 'No local Stars match these conditions.',
    }),
  ).toBeVisible();
  await noteField.check();
  await searchText.press('Enter');
  await expect(matchingRecord).toHaveCount(1);
  await note.fill('Revised local context');
  await manager
    .getByRole('button', { name: 'Save record', exact: true })
    .click();
  await expect(
    manager.getByText('Saved locally', { exact: true }),
  ).toBeVisible();
  await searchText.press('Enter');
  await expect(
    results.getByRole('button').filter({ hasText: 'search-user/compass' }),
  ).toHaveCount(0);
  await expect(
    results.getByRole('status').filter({
      hasText: 'No local Stars match these conditions.',
    }),
  ).toBeVisible();
  await note.fill('Private local context restored');
  await manager
    .getByRole('button', { name: 'Save record', exact: true })
    .click();
  await expect(
    manager.getByText('Saved locally', { exact: true }),
  ).toBeVisible();
  await searchText.press('Enter');
  await expect(
    results.getByRole('button').filter({ hasText: 'search-user/compass' }),
  ).toHaveCount(1);

  await expect(libraryFilter.locator('option[value="unconfirmed"]')).toHaveText(
    'Unconfirmed Star',
  );
  await libraryFilter.selectOption('unconfirmed');
  await searchText.fill('unverified');
  await platformAccount.selectOption('');
  await availability.selectOption('unknown');
  await localSearch
    .getByRole('button', { name: 'Search', exact: true })
    .click();
  const unconfirmedResult = results
    .getByRole('button')
    .filter({ hasText: 'local/unverified' });
  await expect(unconfirmedResult).toHaveCount(1);
  await expect(localSearch).toContainText('fixture-user');
  await expect(
    localSearch.getByRole('status').filter({
      hasText: 'Search may be incomplete',
    }),
  ).toBeVisible();

  const popup = await context.newPage();
  await popup.setViewportSize({ width: 320, height: 700 });
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  const quickSearch = popup.getByRole('region', {
    name: 'Quick local search',
    exact: true,
  });
  const popupText = quickSearch.getByRole('textbox', {
    name: 'Search local Stars',
    exact: true,
  });
  await popupText.fill('compass needle');
  await popupText.press('Enter');
  const popupResults = popup.getByRole('region', {
    name: 'Search results',
    exact: true,
  });
  const popupRecord = popupResults
    .getByRole('button')
    .filter({ hasText: 'search-user/compass' });
  await expect(popupRecord).toHaveCount(1);
  await popupRecord.focus();
  await popupRecord.press('Enter');
  await expect(
    popup.getByRole('textbox', { name: 'Note', exact: true }),
  ).toHaveValue('Private local context restored');
  expect(
    await popup.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await testInfo.attach('local-search-popup-narrow', {
    body: await popup.screenshot({
      path: testInfo.outputPath('local-search-popup-narrow.png'),
      fullPage: true,
    }),
    contentType: 'image/png',
  });

  const fullResultsPromise = context.waitForEvent('page');
  const openFullResults = quickSearch.getByRole('button', {
    name: 'Open full results',
    exact: true,
  });
  await openFullResults.focus();
  await openFullResults.press('Enter');
  const fullResults = await fullResultsPromise;
  await expect(fullResults).toHaveURL(/manager\.html\?search=/);
  const encodedQuery = new URL(fullResults.url()).searchParams.get('search');
  expect(encodedQuery).not.toBeNull();
  expect(JSON.parse(encodedQuery ?? 'null')).toMatchObject({
    text: 'compass needle',
  });
  await expect(
    fullResults.getByRole('textbox', {
      name: 'Search local Stars',
      exact: true,
    }),
  ).toHaveValue('compass needle');
});

test('a snapshot refresh during a discard prompt cannot commit stale search navigation', async ({
  context,
  extensionId,
}) => {
  const manager = await context.newPage();
  await openManager(manager, extensionId);
  const first = await rpc(manager, {
    type: 'add-project',
    url: 'https://github.com/local/first',
  });
  const second = await rpc(manager, {
    type: 'add-project',
    url: 'https://github.com/local/second',
  });
  for (const [projectId, note] of [
    [first.projectId, 'first marker'],
    [second.projectId, 'other marker'],
  ] as const)
    await rpc(manager, {
      type: 'save-record',
      projectId,
      fields: { note, explanation: '', tags: [] },
      expectedRevision: 0,
    });
  await manager.goto(
    `chrome-extension://${extensionId}/manager.html?project=${first.projectId}&search=${encodeURIComponent(JSON.stringify({ starState: 'unconfirmed' }))}`,
  );
  const note = manager.getByRole('textbox', { name: 'Note', exact: true });
  await note.fill('unsaved first draft');
  const search = manager.getByRole('textbox', {
    name: 'Search local Stars',
    exact: true,
  });
  await search.fill('other marker');
  await search.press('Enter');
  const dialog = manager.getByRole('dialog', {
    name: 'Confirm this action',
    exact: true,
  });
  await expect(dialog).toBeVisible();
  await rpc(manager, {
    type: 'save-record',
    projectId: second.projectId,
    fields: { note: 'other marker refreshed', explanation: '', tags: [] },
    expectedRevision: 1,
  });
  await expect(
    manager.getByText('other marker refreshed', { exact: true }),
  ).toHaveCount(1);
  await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(note).toHaveValue('unsaved first draft');
  expect(new URL(manager.url()).searchParams.get('project')).toBe(
    first.projectId,
  );
  expect(
    JSON.parse(new URL(manager.url()).searchParams.get('search') ?? '{}')
      .text ?? '',
  ).toBe('');
  await search.press('Enter');
  await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(note).toHaveValue('other marker refreshed');
  expect(new URL(manager.url()).searchParams.get('project')).toBe(
    second.projectId,
  );
});

for (const [caseName, value] of [
  ['empty search value', ''],
  ['malformed JSON', '%7B'],
  ['unknown query key', encodeURIComponent('{"unexpected":true}')],
  ['unsupported search field', encodeURIComponent('{"fields":["README"]}')],
] as const) {
  test(`manager rejects ${caseName} in local search URLs`, async ({
    context,
    extensionId,
  }) => {
    const manager = await context.newPage();
    await manager.goto(
      `chrome-extension://${extensionId}/manager.html?search=${value}`,
    );
    await manager.getByLabel(/语言|Language/).selectOption('en');
    await expect(
      manager.getByText(/invalid.*search|search.*invalid/i),
    ).toBeVisible();
  });
}
