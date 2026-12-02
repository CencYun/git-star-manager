import type { Page, Route } from '@playwright/test';
import type {
  AppRequest,
  ResponseValues,
  RpcResult,
} from '../../src/runtime/messages';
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

async function openManager(
  page: Page,
  extensionId: string,
  projectId?: string,
) {
  await page.goto(
    `chrome-extension://${extensionId}/manager.html${projectId ? '?project=' + projectId : ''}`,
  );
  await page.getByLabel(/语言|Language/).selectOption('en');
}

test('schedule is opt-in and enable, interval changes and disable survive reload', async ({
  context,
  extensionId,
}, testInfo) => {
  const manager = await context.newPage();
  await openManager(manager, extensionId);
  const enabled = manager.getByRole('combobox', {
    name: 'Background sync',
    exact: true,
  });
  const interval = manager.getByLabel('Sync interval (minutes)', {
    exact: true,
  });
  const save = manager.getByRole('button', {
    name: 'Save sync schedule',
    exact: true,
  });
  const status = manager.getByRole('status', { name: 'Schedule status' });
  await expect(enabled).toHaveValue('false');
  await expect(interval).toHaveValue('30');
  await expect(interval).toBeDisabled();
  await expect(interval).toHaveAttribute('min', '1');
  await expect(interval).toHaveAttribute('max', '1440');
  await expect(status).toHaveText('Scheduled sync is disabled.');

  await enabled.selectOption('true');
  await expect(interval).toBeEnabled();
  await save.click();
  await expect(status).toContainText('Next scheduled check');
  await expect(status.locator('time')).toHaveAttribute('datetime', /T/);
  await testInfo.attach('lifecycle-schedule-enabled', {
    body: await manager
      .getByRole('region', { name: 'Scheduled sync', exact: true })
      .screenshot(),
    contentType: 'image/png',
  });
  await manager.reload();
  await expect(enabled).toHaveValue('true');
  await expect(interval).toHaveValue('30');

  await interval.fill('45');
  await save.click();
  await expect
    .poll(
      async () =>
        (await rpc(manager, { type: 'snapshot' })).syncSchedule.intervalMinutes,
    )
    .toBe(45);
  await manager.reload();
  await expect(interval).toHaveValue('45');
  await enabled.selectOption('false');
  await save.click();
  await expect(status).toHaveText('Scheduled sync is disabled.');
  await manager.reload();
  await expect(enabled).toHaveValue('false');
  await expect(interval).toBeDisabled();
  expect((await rpc(manager, { type: 'snapshot' })).syncSchedule).toMatchObject(
    {
      enabled: false,
      intervalMinutes: 45,
      nextRunAt: null,
    },
  );
});

test('cancelled Stars hide by default without losing a live draft, remain deep-linkable and restore their record', async ({
  context,
  extensionId,
}) => {
  const manager = await context.newPage();
  await openManager(manager, extensionId);
  await rpc(manager, {
    type: 'add-project',
    url: 'https://github.com/local/active',
  });
  const url = 'https://github.com/smoke/example';
  await context.route(url, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: githubFixture({ starred: true }),
    }),
  );
  const platform = await context.newPage();
  await platform.goto(url);
  await expect(
    platform.getByRole('button', { name: 'Edit repository note', exact: true }),
  ).toBeVisible();
  const source = (await rpc(manager, { type: 'snapshot' })).projects.find(
    (item) => item.repository.url === url,
  );
  expect(source).toBeDefined();
  if (!source) throw new Error('Page observation did not create a project');
  await openManager(manager, extensionId, source.id);
  const note = manager.getByRole('textbox', { name: 'Note', exact: true });
  await note.fill('Saved personal context');
  await manager
    .getByRole('button', { name: 'Save record', exact: true })
    .click();
  await expect(
    manager.getByText('Saved locally', { exact: true }),
  ).toBeVisible();
  await note.fill('Draft survives cancellation');
  await platform
    .getByRole('button', { name: 'Unstar smoke/example', exact: true })
    .click();
  await expect(
    manager
      .getByRole('article')
      .getByText('Star cancelled · personal record retained', { exact: true }),
  ).toBeVisible();
  const library = manager.getByRole('complementary', { name: 'Local library' });
  await expect(
    library.getByRole('button').filter({ hasText: 'smoke/example' }),
  ).toHaveCount(0);
  await expect(note).toHaveValue('Draft survives cancellation');
  await manager
    .getByRole('button', { name: 'Refresh records', exact: true })
    .click();
  await expect(note).toHaveValue('Draft survives cancellation');

  const filter = manager.getByRole('combobox', {
    name: 'Library filter',
    exact: true,
  });
  await filter.selectOption('cancelled');
  await expect(
    library.getByRole('button').filter({ hasText: 'smoke/example' }),
  ).toHaveCount(1);
  await filter.selectOption('active');
  const confirmation = manager.getByRole('dialog', {
    name: 'Confirm this action',
  });
  await confirmation
    .getByRole('button', { name: 'Cancel', exact: true })
    .click();
  await expect(filter).toHaveValue('cancelled');
  await expect(note).toHaveValue('Draft survives cancellation');
  await manager
    .getByRole('button', { name: 'Save record', exact: true })
    .click();
  await expect(
    manager.getByText('Saved locally', { exact: true }),
  ).toBeVisible();
  await filter.selectOption('active');
  await manager.reload();
  await expect(filter).toHaveValue('active');
  await expect(
    library.getByRole('button').filter({ hasText: 'smoke/example' }),
  ).toHaveCount(0);
  await expect(note).toHaveCount(0);

  await openManager(manager, extensionId, source.id);
  await expect(note).toHaveValue('Draft survives cancellation');
  await expect(
    library.getByRole('button').filter({ hasText: 'smoke/example' }),
  ).toHaveCount(0);
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  await expect(
    popup
      .getByRole('region', {
        name: 'Recently modified personal records',
        exact: true,
      })
      .getByRole('button'),
  ).toHaveCount(0);
  await popup.close();
  await platform
    .getByRole('button', { name: 'Star smoke/example', exact: true })
    .click();
  await expect(
    library.getByRole('button').filter({ hasText: 'smoke/example' }),
  ).toHaveCount(1);
  await expect(note).toHaveValue('Draft survives cancellation');
  expect(
    (await rpc(manager, { type: 'snapshot' })).projects.find(
      (item) => item.id === source.id,
    )?.record.note,
  ).toBe('Draft survives cancellation');
});

test('API history, manual matching, availability expiry and nonblocking popup use the built extension', async ({
  context,
  extensionId,
}, testInfo) => {
  const manager = await context.newPage();
  await openManager(manager, extensionId);
  const settings = await context.newPage();
  try {
    // Preapprove only the fixture API host; no native permission prompt or user credentials.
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

  let owner = 'smoke';
  let name = 'original';
  let mode: 'normal' | 'inaccessible' | 'failed' | 'held' = 'normal';
  let heldRoute: Route | undefined;
  let apiRequests = 0;
  const repository = () => ({
    id: 90001,
    owner: { login: owner },
    name,
    description: 'Fixture platform metadata',
    topics: ['fixture'],
    updated_at: '2026-01-01T00:00:00Z',
  });
  await context.route('https://api.github.com/**', async (route) => {
    apiRequests += 1;
    const path = new URL(route.request().url()).pathname;
    if (path === '/user') {
      await route.fulfill({ json: { id: 80001, login: 'fixture-user' } });
      return;
    }
    if (path === '/user/starred') {
      if (mode === 'failed') {
        await route.abort('failed');
        return;
      }
      if (mode === 'held') {
        heldRoute = route;
        return;
      }
      await route.fulfill({
        json:
          mode === 'inaccessible'
            ? []
            : [
                {
                  repo: repository(),
                  starred_at: '2026-01-01T00:00:00Z',
                },
              ],
      });
      return;
    }
    if (path.startsWith('/repos/') || path.startsWith('/repositories/')) {
      await route.fulfill(
        mode === 'inaccessible'
          ? { status: 404, json: { message: 'Not Found' } }
          : { json: repository() },
      );
      return;
    }
    if (path.startsWith('/user/starred/')) {
      await route.fulfill({ status: 204 });
      return;
    }
    throw new Error(`Unexpected platform fixture request: ${path}`);
  });
  await manager.locator('#token-github').fill('browser-fixture-token');
  await manager
    .locator('form')
    .filter({ has: manager.locator('#token-github') })
    .getByRole('button', { name: 'Connect account', exact: true })
    .click();
  const accounts = manager.getByRole('region', {
    name: 'Platform accounts',
    exact: true,
  });
  await expect(
    accounts.getByText('GitHub · fixture-user', { exact: true }),
  ).toBeVisible();
  const account = (await rpc(manager, { type: 'snapshot' })).accounts.find(
    (item) => item.platform === 'github',
  );
  if (!account)
    throw new Error('Connection UI did not create the fixture account');
  await rpc(manager, { type: 'sync-account', accountId: account.id });
  const target = (await rpc(manager, { type: 'snapshot' })).projects[0];
  if (!target) throw new Error('Fixture sync did not create the target');
  await rpc(manager, {
    type: 'save-record',
    projectId: target.id,
    fields: {
      note: '',
      explanation: 'Target personal explanation',
      tags: ['target'],
    },
    expectedRevision: target.record.revision,
  });
  owner = 'transferred';
  name = 'renamed';
  await rpc(manager, { type: 'sync-account', accountId: account.id });
  await openManager(manager, extensionId, target.id);
  const oldLink = manager.getByRole('link', {
    name: 'https://github.com/smoke/original — Open repository (new tab)',
    exact: true,
  });
  await expect(oldLink).toHaveAttribute(
    'href',
    'https://github.com/smoke/original',
  );
  await expect(oldLink).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(
    manager.getByRole('status', { name: 'Repository status', exact: true }),
  ).toContainText('Repository accessible · recently confirmed');

  const source = await rpc(manager, {
    type: 'add-project',
    url: 'https://github.com/local/ambiguous',
  });
  await rpc(manager, {
    type: 'save-record',
    projectId: source.projectId,
    fields: { note: 'Source personal note', explanation: '', tags: ['source'] },
    expectedRevision: 0,
  });
  await openManager(manager, extensionId, source.projectId);
  await expect(
    manager.getByRole('status', { name: 'Repository status', exact: true }),
  ).toContainText('Availability unknown or stale');
  const claim = manager.getByRole('button', {
    name: 'Claim record',
    exact: true,
  });
  await expect(claim).toBeDisabled();
  await manager
    .getByLabel('API-confirmed target record', { exact: true })
    .selectOption(target.id);
  await expect(
    manager.getByRole('region', { name: 'Source record', exact: true }),
  ).toContainText('Source personal note');
  await expect(
    manager.getByRole('region', {
      name: 'API-confirmed target record',
      exact: true,
    }),
  ).toContainText('Target personal explanation');
  await testInfo.attach('lifecycle-manual-match-identities', {
    body: await manager
      .getByRole('region', { name: 'Match or claim a record', exact: true })
      .screenshot(),
    contentType: 'image/png',
  });
  await claim.click();
  const confirmation = manager.getByRole('dialog', {
    name: 'Confirm this action',
  });
  await expect(confirmation).toContainText(
    'https://github.com/local/ambiguous',
  );
  await expect(confirmation).toContainText(
    'https://github.com/transferred/renamed',
  );
  await expect(confirmation).toContainText('90001');
  await expect(confirmation).toContainText('Source personal note');
  await expect(confirmation).toContainText('Target personal explanation');
  await confirmation
    .getByRole('button', { name: 'Cancel', exact: true })
    .click();
  expect((await rpc(manager, { type: 'snapshot' })).projects).toHaveLength(2);
  await claim.click();
  await confirmation
    .getByRole('button', { name: 'Continue', exact: true })
    .click();
  await expect(
    manager.getByRole('textbox', { name: 'Note', exact: true }),
  ).toHaveValue('Source personal note');
  await expect(
    manager.getByRole('textbox', { name: 'Explanation', exact: true }),
  ).toHaveValue('Target personal explanation');
  const merged = (await rpc(manager, { type: 'snapshot' })).projects;
  expect(merged).toHaveLength(1);
  expect(merged[0]?.id).toBe(target.id);
  expect(merged[0]?.record.tags).toEqual(
    expect.arrayContaining(['target', 'source']),
  );

  const conflictSource = await rpc(manager, {
    type: 'add-project',
    url: 'https://github.com/local/conflicting',
  });
  await rpc(manager, {
    type: 'save-record',
    projectId: conflictSource.projectId,
    fields: { note: 'Different source note', explanation: '', tags: [] },
    expectedRevision: 0,
  });
  await openManager(manager, extensionId, conflictSource.projectId);
  await manager
    .getByLabel('API-confirmed target record', { exact: true })
    .selectOption(target.id);
  await claim.click();
  await confirmation
    .getByRole('button', { name: 'Continue', exact: true })
    .click();
  await expect(
    manager.getByText(
      'The local record conflicts with the confirmed account record. Neither record was changed.',
      { exact: true },
    ),
  ).toBeVisible();
  const retained = (await rpc(manager, { type: 'snapshot' })).projects;
  expect(
    retained.find((item) => item.id === conflictSource.projectId)?.record.note,
  ).toBe('Different source note');
  expect(retained.find((item) => item.id === target.id)?.record.note).toBe(
    'Source personal note',
  );

  const mismatchingUrl = 'https://github.com/smoke/example';
  await context.route(mismatchingUrl, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: githubFixture({ starred: true }).replace(
        'content="90001"',
        'content="90002"',
      ),
    }),
  );
  const platform = await context.newPage();
  await platform.goto(mismatchingUrl);
  await expect(
    platform.getByRole('button', { name: 'Edit repository note', exact: true }),
  ).toBeVisible();
  const mismatching = (await rpc(manager, { type: 'snapshot' })).projects.find(
    (item) => item.repository.url === mismatchingUrl,
  );
  if (!mismatching)
    throw new Error(
      'Fixture observation did not create the mismatching identity',
    );
  await openManager(manager, extensionId, mismatching.id);
  await expect(
    manager
      .getByLabel('API-confirmed target record', { exact: true })
      .getByRole('option'),
  ).toHaveCount(1);
  await expect(claim).toBeDisabled();
  await platform.close();

  await openManager(manager, extensionId, target.id);
  mode = 'inaccessible';
  await rpc(manager, { type: 'sync-account', accountId: account.id });
  const state = manager.getByRole('status', {
    name: 'Repository status',
    exact: true,
  });
  await expect(state).toContainText(
    'the platform cannot distinguish deletion from missing access',
  );
  await expect(
    manager
      .getByRole('article')
      .getByText('Star cancelled · personal record retained', { exact: true }),
  ).toHaveCount(0);
  await expect(
    manager.getByRole('textbox', { name: 'Note', exact: true }),
  ).toHaveValue('Source personal note');
  await testInfo.attach('lifecycle-unavailable-status-history', {
    body: await manager.getByRole('article').screenshot(),
    contentType: 'image/png',
  });
  mode = 'failed';
  await manager.getByRole('button', { name: 'Sync now', exact: true }).click();
  await expect(state).toContainText(
    'Sync failed; last successful data is retained',
  );
  await expect(
    manager.getByText('Network error', { exact: true }),
  ).toBeVisible();

  mode = 'held';
  const syncing = rpc(manager, { type: 'sync-account', accountId: account.id });
  try {
    await expect.poll(() => Boolean(heldRoute)).toBe(true);
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    await expect(
      popup.getByRole('button', { name: 'Open manager', exact: true }),
    ).toBeEnabled();
    await expect(
      popup
        .getByRole('region', {
          name: 'Recently modified personal records',
          exact: true,
        })
        .getByRole('button')
        .filter({ hasText: 'transferred/renamed' }),
    ).toBeVisible();
    await popup.close();
  } finally {
    mode = 'normal';
    await heldRoute?.fulfill({
      json: [{ repo: repository(), starred_at: '2026-01-01T00:00:00Z' }],
    });
    await syncing;
  }
  const checkedBeforeOpen = (
    await rpc(manager, { type: 'snapshot' })
  ).projects.find((item) => item.id === target.id)?.lastCheckedAt;
  if (!checkedBeforeOpen)
    throw new Error('Synced target has no successful check time');
  const requestsBeforeOpen = apiRequests;
  const freshnessManager = await context.newPage();
  await freshnessManager.clock.install({
    time: new Date(Date.now() - 5 * 60_000),
  });
  await openManager(freshnessManager, extensionId, target.id);
  await expect.poll(() => apiRequests).toBeGreaterThan(requestsBeforeOpen);
  await expect
    .poll(
      async () =>
        (await rpc(freshnessManager, { type: 'snapshot' })).syncs[account.id]
          ?.status,
    )
    .toBe('complete');

  const status = freshnessManager.getByRole('status', {
    name: 'Repository status',
    exact: true,
  });
  const note = freshnessManager.getByRole('textbox', {
    name: 'Note',
    exact: true,
  });
  const initial = await rpc(freshnessManager, { type: 'snapshot' });
  expect(initial.syncSchedule).toMatchObject({
    enabled: false,
    intervalMinutes: 30,
  });
  const lastCheckedAt = initial.projects.find(
    (item) => item.id === target.id,
  )?.lastCheckedAt;
  if (!lastCheckedAt)
    throw new Error('Synced target has no successful check time');
  const checkedAt = Date.parse(lastCheckedAt);
  await expect(status).toContainText('Availability unknown or stale');

  await freshnessManager.clock.pauseAt(new Date(checkedAt + 1000));
  await rpc(freshnessManager, {
    type: 'set-sync-schedule',
    schedule: { enabled: false, intervalMinutes: 2 },
  });
  await expect(status).toContainText(
    'Repository accessible · recently confirmed',
  );
  await note.fill('Draft survives availability expiry');
  mode = 'failed';
  await freshnessManager
    .getByRole('button', { name: 'Sync now', exact: true })
    .click();
  await expect(
    freshnessManager.getByText('Network error', { exact: true }),
  ).toBeVisible();
  expect(
    (await rpc(freshnessManager, { type: 'snapshot' })).projects.find(
      (item) => item.id === target.id,
    )?.lastCheckedAt,
  ).toBe(lastCheckedAt);

  const initialDeadlineDelay =
    checkedAt +
    2 * 60_000 +
    1 -
    (await freshnessManager.evaluate(() => Date.now()));
  expect(initialDeadlineDelay).toBeGreaterThan(0);
  const requestsBeforeExpiry = apiRequests;
  await freshnessManager.clock.runFor(initialDeadlineDelay);
  await expect(status).toContainText('Availability unknown or stale');
  await expect(note).toHaveValue('Draft survives availability expiry');
  expect(apiRequests).toBe(requestsBeforeExpiry);

  mode = 'normal';
  const requestsBeforeSuccessfulSync = apiRequests;
  await freshnessManager
    .getByRole('button', { name: 'Sync now', exact: true })
    .click();
  await expect
    .poll(() => apiRequests)
    .toBeGreaterThan(requestsBeforeSuccessfulSync);
  await expect
    .poll(
      async () =>
        (await rpc(freshnessManager, { type: 'snapshot' })).syncs[account.id]
          ?.status,
    )
    .toBe('complete');
  const refreshedAt = (
    await rpc(freshnessManager, { type: 'snapshot' })
  ).projects.find((item) => item.id === target.id)?.lastCheckedAt;
  if (!refreshedAt)
    throw new Error('Successful refresh did not update the check time');

  const requestsBeforeRearm = apiRequests;
  const rearmedManager = await context.newPage();
  await rearmedManager.clock.install({
    time: new Date(Date.now() - 5 * 60_000),
  });
  await openManager(rearmedManager, extensionId, target.id);
  await expect.poll(() => apiRequests).toBeGreaterThan(requestsBeforeRearm);
  await expect
    .poll(
      async () =>
        (await rpc(rearmedManager, { type: 'snapshot' })).syncs[account.id]
          ?.status,
    )
    .toBe('complete');
  const rearmedSnapshot = await rpc(rearmedManager, { type: 'snapshot' });
  expect(rearmedSnapshot.syncSchedule).toMatchObject({
    enabled: false,
    intervalMinutes: 2,
  });
  const rearmedAt = rearmedSnapshot.projects.find(
    (item) => item.id === target.id,
  )?.lastCheckedAt;
  if (!rearmedAt)
    throw new Error('Reopened project has no successful check time');
  const rearmedStatus = rearmedManager.getByRole('status', {
    name: 'Repository status',
    exact: true,
  });
  await expect(rearmedStatus).toContainText('Availability unknown or stale');
  await rearmedManager.clock.pauseAt(new Date(Date.parse(rearmedAt) + 1000));
  await rpc(rearmedManager, {
    type: 'set-sync-schedule',
    schedule: { enabled: false, intervalMinutes: 1 },
  });
  await expect(rearmedStatus).toContainText(
    'Repository accessible · recently confirmed',
  );
  const rearmedDeadlineDelay =
    Date.parse(rearmedAt) +
    60_000 +
    1 -
    (await rearmedManager.evaluate(() => Date.now()));
  expect(rearmedDeadlineDelay).toBeGreaterThan(0);
  const requestsBeforeRearmedExpiry = apiRequests;
  await rearmedManager.clock.runFor(rearmedDeadlineDelay);
  await expect(rearmedStatus).toContainText('Availability unknown or stale');
  await expect(note).toHaveValue('Draft survives availability expiry');
  expect(apiRequests).toBe(requestsBeforeRearmedExpiry);

  const screenshotPath = testInfo.outputPath(
    'lifecycle-repository-availability-expired.png',
  );
  await freshnessManager.getByRole('article').screenshot({
    path: screenshotPath,
  });
  await testInfo.attach('lifecycle-repository-availability-expired', {
    path: screenshotPath,
    contentType: 'image/png',
  });
});
