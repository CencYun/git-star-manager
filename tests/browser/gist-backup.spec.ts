import { expect, test } from './fixtures';
import type { BrowserContext, Page, Route } from '@playwright/test';
import type {
  AppRequest,
  ResponseValues,
  RpcResult,
} from '../../src/runtime/messages';
import { decryptBackup } from '../../src/application/gist-crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const gistToken = 'fixture-gist-token';
const passphrase = 'correct horse battery staple';
const owner = { id: 42001, login: 'backup-owner' };
const otherGistToken = 'fixture-other-token';
const otherOwner = { id: 42002, login: 'backup-owner-two' };
type FixtureGist = {
  id: string;
  public: boolean;
  description: string;
  updated_at: string;
  owner: typeof owner | typeof otherOwner;
  files: Record<
    string,
    { filename: string; content: string; truncated: boolean }
  >;
};

async function rpc<T extends AppRequest>(
  page: Page,
  message: T,
): Promise<ResponseValues[T['type']]> {
  const response = await page.evaluate(
    async (request) =>
      (await chrome.runtime.sendMessage({
        channel: 'star-manager',
        ...request,
      })) as RpcResult<ResponseValues[T['type']]>,
    message,
  );
  if (!response.ok) throw new Error(response.code);
  return response.value;
}

async function allowGistOrigins(context: BrowserContext, extensionId: string) {
  const settings = await context.newPage();
  try {
    await settings.goto(`chrome://extensions/?id=${extensionId}`);
    await settings.evaluate(
      async ({ id, origins }) => {
        const browserSettings = chrome as typeof chrome & {
          developerPrivate: {
            addHostPermission(id: string, host: string): Promise<void>;
          };
        };
        await Promise.all(
          origins.map((host) =>
            browserSettings.developerPrivate.addHostPermission(id, host),
          ),
        );
      },
      {
        id: extensionId,
        origins: ['https://api.github.com/*'],
      },
    );
  } finally {
    await settings.close();
  }
}

function gistApi(gists: Map<string, FixtureGist>) {
  return async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const authorization = request.headers().authorization;
    const requestOwner =
      authorization === `Bearer ${gistToken}`
        ? owner
        : authorization === `Bearer ${otherGistToken}`
          ? otherOwner
          : null;
    if (!requestOwner) {
      await route.fulfill({
        status: 401,
        json: { message: 'Bad credentials' },
      });
      return;
    }
    if (url.pathname === '/user' && method === 'GET') {
      await route.fulfill({ json: requestOwner });
      return;
    }
    if (url.pathname === '/gists' && method === 'GET') {
      await route.fulfill({
        json: [...gists.values()].filter(
          (gist) => gist.owner.id === requestOwner.id,
        ),
      });
      return;
    }
    if (url.pathname === '/gists' && method === 'POST') {
      const body = request.postDataJSON() as {
        public: boolean;
        files: Record<string, { content: string }>;
      };
      const id = `fixture-${gists.size + 1}`;
      const content = body.files['star-manager-backup.json']?.content;
      if (body.public || !content)
        throw new Error('New Gist must be secret and contain the backup file');
      const created: FixtureGist = {
        id,
        public: false,
        description: 'Star Manager backup',
        updated_at: '2026-12-02T12:00:00Z',
        owner,
        files: {
          'star-manager-backup.json': {
            filename: 'star-manager-backup.json',
            content,
            truncated: false,
          },
        },
      };
      gists.set(id, created);
      await route.fulfill({ status: 201, json: created });
      return;
    }
    const match = /^\/gists\/([A-Za-z0-9_-]+)$/.exec(url.pathname);
    const id = match?.[1];
    const existing = id ? gists.get(id) : undefined;
    if (!existing) {
      await route.fulfill({ status: 404, json: { message: 'Not Found' } });
      return;
    }
    if (method === 'GET') {
      await route.fulfill({ json: existing });
      return;
    }
    if (method === 'PATCH') {
      const body = request.postDataJSON() as {
        files: Record<string, { content: string } | null>;
      };
      for (const [filename, file] of Object.entries(body.files)) {
        if (file)
          existing.files[filename] = {
            filename,
            content: file.content,
            truncated: false,
          };
        else delete existing.files[filename];
      }
      await route.fulfill({ json: existing });
      return;
    }
    if (method === 'DELETE') {
      gists.delete(existing.id);
      await route.fulfill({ status: 204 });
      return;
    }
    throw new Error(
      `Unexpected Gist fixture request: ${method} ${url.pathname}`,
    );
  };
}

async function addRecord(page: Page, url: string, note: string) {
  await page.getByLabel('GitHub or Gitee repository URL').fill(url);
  await page.getByRole('button', { name: 'Add URL', exact: true }).click();
  const repository = new URL(url).pathname.slice(1);
  const editor = page.getByRole('article', {
    name: `${repository} — Open repository (new tab)`,
    exact: true,
  });
  await expect(editor).toBeVisible();
  await editor.getByRole('textbox', { name: 'Note', exact: true }).fill(note);
  await editor
    .getByRole('button', { name: 'Save record', exact: true })
    .click();
  await expect(
    editor.getByText('Saved locally', { exact: true }),
  ).toBeVisible();
}

async function openManager(page: Page, extensionId: string) {
  await page.goto(`chrome-extension://${extensionId}/manager.html`);
  await page.getByLabel(/语言|Language/).selectOption('en');
}

test('encrypted Gist backup restores manually between independent browser profiles', async ({
  context,
  extensionId,
  playwright,
}) => {
  // This round trip starts a second browser profile and exercises multiple encrypted restores.
  test.setTimeout(30_000);
  const gists = new Map<string, FixtureGist>();
  await allowGistOrigins(context, extensionId);
  await context.route('https://api.github.com/**', gistApi(gists));
  const source = await context.newPage();
  await openManager(source, extensionId);
  await addRecord(
    source,
    'https://github.com/private-owner/private-repository',
    'private-note',
  );
  await addRecord(
    source,
    'https://gitee.com/local-owner/local-repository',
    'gitee-local-note',
  );
  await expect(
    source
      .getByRole('group', { name: 'Gist backup data range' })
      .getByRole('checkbox', { name: /Gitee/ }),
  ).not.toBeChecked();
  await source
    .getByLabel('Personal access token with gist scope')
    .fill(gistToken);
  await source.getByRole('button', { name: 'Authorize Gist' }).click();
  await expect(
    source.getByText(/Gist authorization identity: backup-owner/),
  ).toBeVisible();
  await source.getByLabel('Independent backup passphrase').fill(passphrase);
  await source
    .getByRole('button', { name: 'Create separate Gist backup', exact: true })
    .click();
  await expect(
    source.getByText('Gist backup uploaded.', { exact: true }),
  ).toBeVisible();

  const created = gists.get('fixture-1');
  const backupFile = created?.files['star-manager-backup.json'];
  const encryptedContent = backupFile?.content;
  if (!created || !backupFile || !encryptedContent)
    throw new Error('The Gist fixture did not receive the backup');
  const envelope = JSON.parse(encryptedContent) as Record<string, unknown>;
  const defaultBackup = await decryptBackup(envelope, passphrase);
  expect(envelope).toMatchObject({
    format: 'star-manager-encrypted-backup',
    version: 1,
    algorithm: 'AES-GCM',
    keyDerivation: 'PBKDF2',
    hash: 'SHA-256',
    iterations: 600_000,
  });
  expect(Object.keys(envelope).sort()).toEqual(
    [
      'algorithm',
      'ciphertext',
      'format',
      'hash',
      'iterations',
      'iv',
      'keyDerivation',
      'salt',
      'version',
    ].sort(),
  );
  expect(encryptedContent).not.toContain(gistToken);
  expect(JSON.stringify(defaultBackup)).not.toContain(gistToken);
  expect(JSON.stringify(defaultBackup)).not.toContain(passphrase);
  expect(
    defaultBackup.projects.map((project) => project.repository.platform),
  ).toEqual(['github']);
  expect((await rpc(source, { type: 'snapshot' })).accounts).toHaveLength(0);
  await expect(
    source.getByRole('link', { name: /gist\.github\.com\/fixture-1/ }),
  ).toBeVisible();
  await expect(source.getByText(/Last successful backup:/)).toBeVisible();

  const downloadPromise = source.waitForEvent('download');
  await source
    .getByRole('button', { name: 'Download current Gist backup content' })
    .click();
  const download = await downloadPromise;
  const downloadPath = await download.path();
  if (!downloadPath) throw new Error('Encrypted Gist content did not download');
  expect(await readFile(downloadPath, 'utf8')).toBe(encryptedContent);
  const giteeScope = source
    .getByRole('group', { name: 'Gist backup data range' })
    .getByRole('checkbox', { name: /Gitee/ });
  await giteeScope.check();
  await source.getByLabel('Independent backup passphrase').fill(passphrase);
  await source
    .getByRole('button', { name: 'Create separate Gist backup', exact: true })
    .click();
  await expect(
    source.getByText('Gist backup uploaded.', { exact: true }),
  ).toBeVisible();
  const explicitGist = gists.get('fixture-2');
  const explicitContent =
    explicitGist?.files['star-manager-backup.json']?.content;
  if (!explicitGist || !explicitContent)
    throw new Error('The explicitly scoped Gist backup was not uploaded');
  const explicitBackup = await decryptBackup(
    JSON.parse(explicitContent),
    passphrase,
  );
  expect(
    explicitBackup.projects
      .map((project) => project.repository.platform)
      .sort(),
  ).toEqual(['gitee', 'github']);
  expect(
    explicitBackup.projects.some(
      (project) => project.record.note === 'gitee-local-note',
    ),
  ).toBe(true);
  expect(JSON.stringify(explicitBackup)).not.toContain(gistToken);

  const profile = await mkdtemp(join(tmpdir(), 'star-manager-gist-restore-'));
  const extensionPath = resolve('dist');
  let recoveryContext: Awaited<
    ReturnType<typeof playwright.chromium.launchPersistentContext>
  > | null = null;
  try {
    recoveryContext = await playwright.chromium.launchPersistentContext(
      profile,
      {
        channel: 'chromium',
        headless: true,
        args: [
          '--disable-extensions-except=' + extensionPath,
          '--load-extension=' + extensionPath,
        ],
      },
    );
    const worker =
      recoveryContext.serviceWorkers()[0] ??
      (await recoveryContext.waitForEvent('serviceworker'));
    const recoveryId = new URL(worker.url()).hostname;
    await allowGistOrigins(recoveryContext, recoveryId);
    await recoveryContext.route('https://api.github.com/**', gistApi(gists));
    const recovery = await recoveryContext.newPage();
    await openManager(recovery, recoveryId);
    expect((await rpc(recovery, { type: 'snapshot' })).projects).toHaveLength(
      0,
    );
    await recovery
      .getByLabel('Personal access token with gist scope')
      .fill(gistToken);
    await recovery.getByRole('button', { name: 'Authorize Gist' }).click();
    await recovery.getByRole('button', { name: 'List my Gists' }).click();
    await recovery.getByLabel('Backup target Gist').selectOption('fixture-1');
    const passphraseInput = recovery.getByLabel(
      'Independent backup passphrase',
    );

    await passphraseInput.fill('wrong password');
    await recovery
      .getByRole('button', { name: 'Preview Gist restore' })
      .click();
    await expect(
      recovery.getByText(/Wrong passphrase or authentication failed/),
    ).toBeVisible();
    expect((await rpc(recovery, { type: 'snapshot' })).projects).toHaveLength(
      0,
    );

    const ciphertext = String(envelope.ciphertext);
    const tampered = {
      ...envelope,
      ciphertext: (ciphertext[0] === 'A' ? 'B' : 'A') + ciphertext.slice(1),
    };
    backupFile.content = JSON.stringify(tampered);
    await passphraseInput.fill(passphrase);
    await recovery
      .getByRole('button', { name: 'Preview Gist restore' })
      .click();
    await expect(
      recovery.getByText(/Wrong passphrase or authentication failed/),
    ).toBeVisible();
    expect((await rpc(recovery, { type: 'snapshot' })).projects).toHaveLength(
      0,
    );

    backupFile.content = encryptedContent;
    await passphraseInput.fill(passphrase);
    await recovery
      .getByRole('button', { name: 'Preview Gist restore' })
      .click();
    await expect(
      recovery.getByRole('button', { name: 'Confirm import', exact: true }),
    ).toBeVisible();
    await expect(
      recovery.getByText(/Included platform accounts: GitHub · Unclaimed/),
    ).toBeVisible();
    await recovery
      .getByRole('button', { name: 'Confirm import', exact: true })
      .click();
    await recovery
      .getByRole('dialog', { name: 'Confirm this action' })
      .getByRole('button', { name: 'Continue', exact: true })
      .click();
    const restored = await rpc(recovery, { type: 'snapshot' });
    expect(restored.projects).toHaveLength(1);
    expect(restored.projects[0]?.record.note).toBe('private-note');
    expect(restored.projects[0]?.repository.platform).toBe('github');

    const staleDelete = await context.newPage();
    await openManager(staleDelete, extensionId);
    await expect(
      staleDelete.getByRole('link', { name: /gist\.github\.com\/fixture-2/ }),
    ).toBeVisible();
    await source.getByRole('button', { name: 'Delete remote Gist' }).click();
    const confirmation = source.getByRole('dialog', {
      name: 'Confirm this action',
    });
    await expect(
      confirmation.getByText(/https:\/\/gist\.github\.com\/fixture-2/),
    ).toBeVisible();
    await expect(
      confirmation.getByText(/All files in the Gist will be deleted/),
    ).toBeVisible();
    await rpc(staleDelete, {
      type: 'gist-backup-select',
      gistId: 'fixture-1',
    });
    await confirmation
      .getByRole('button', { name: 'Continue', exact: true })
      .click();
    await expect(
      source.getByText(
        /Remote Gist deleted; local records and platform accounts are unchanged/,
      ),
    ).toBeVisible();
    expect(gists.has('fixture-2')).toBe(false);
    expect(gists.has('fixture-1')).toBe(true);
    expect(
      (await rpc(recovery, { type: 'snapshot' })).projects[0]?.record.note,
    ).toBe('private-note');
    expect((await rpc(source, { type: 'snapshot' })).projects).toHaveLength(2);
    await staleDelete.close();
    await source.getByRole('button', { name: 'List my Gists' }).click();
    const backupTarget = source.getByLabel('Backup target Gist');
    await backupTarget.selectOption('fixture-1');
    await expect(backupTarget).toHaveValue('fixture-1');
    await source
      .getByLabel('Personal access token with gist scope')
      .fill(otherGistToken);
    await source.getByRole('button', { name: 'Authorize Gist' }).click();
    await expect(
      source.getByText(/Gist authorization identity: backup-owner-two/),
    ).toBeVisible();
    await expect(source.getByLabel('Backup target Gist')).toHaveCount(0);
  } finally {
    await recoveryContext?.close();
    await rm(profile, { recursive: true, force: true });
  }
});

test('auto sync status and field selection converge between independent extension profiles', async ({
  context,
  extensionId,
  playwright,
}) => {
  test.setTimeout(45_000);
  const gists = new Map<string, FixtureGist>();
  const dist = resolve('dist');
  const destination = await playwright.chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    args: ['--disable-extensions-except=' + dist, '--load-extension=' + dist],
  });
  try {
    await Promise.all(
      [context, destination].map(async (browser) => {
        await allowGistOrigins(browser, extensionId);
        await browser.route('https://api.github.com/**', gistApi(gists));
      }),
    );
    const [a, b] = await Promise.all([
      context.newPage(),
      destination.newPage(),
    ]);
    await Promise.all([
      openManager(a, extensionId),
      openManager(b, extensionId),
    ]);
    for (const page of [a, b]) {
      await page
        .getByLabel('Personal access token with gist scope')
        .fill(gistToken);
      await page
        .getByRole('button', { name: 'Authorize Gist', exact: true })
        .click();
      await expect(
        page.getByText(/Gist authorization identity: backup-owner/),
      ).toBeVisible();
    }
    await addRecord(a, 'https://github.com/shared/project', 'Common baseline');
    const password = (page: Page) =>
      page.getByLabel('Independent backup passphrase');
    const status = (page: Page) =>
      page.getByRole('status', { name: 'Automatic Gist sync' });
    await password(a).fill(passphrase);
    await a
      .getByRole('button', { name: 'Create separate Gist backup' })
      .click();
    await expect(a.getByText('Gist backup uploaded.')).toBeVisible();
    await b.getByRole('button', { name: 'List my Gists' }).click();
    await b.getByLabel('Backup target Gist').selectOption('fixture-1');
    await password(b).fill(passphrase);
    await b.getByRole('button', { name: 'Preview Gist restore' }).click();
    await expect(
      b.getByText('Included platform accounts: GitHub · Unclaimed'),
    ).toBeVisible();
    const gistRange = b.getByRole('group', { name: 'Gist backup data range' });
    await expect(
      gistRange.getByRole('checkbox', { name: 'GitHub · Unclaimed' }),
    ).toBeChecked();
    await b.getByLabel('Library filter').selectOption({ label: 'All records' });
    const enable = (page: Page) =>
      page.getByRole('button', { name: 'Enable automatic sync', exact: true });
    const unlock = (page: Page) =>
      page.getByRole('button', { name: 'Unlock automatic sync', exact: true });
    const run = (page: Page) =>
      page.getByRole('button', { name: 'Sync now', exact: true });
    for (const page of [a, b]) {
      await enable(page).click();
      await expect(status(page)).toContainText('Backup password locked');
      await password(page).fill(passphrase);
      await unlock(page).click();
      await expect(status(page)).toHaveText('Changes pending');
      await run(page).click();
      await expect(status(page)).toHaveText('Sync up to date');
    }
    await expect(
      b.getByRole('textbox', { name: 'Note', exact: true }),
    ).toHaveValue('Common baseline');
    await expect(
      gistRange.getByRole('checkbox', { name: 'GitHub · Unclaimed' }),
    ).toHaveCount(1);
    await b
      .getByRole('button', { name: 'Lock automatic sync', exact: true })
      .click();
    const saveNote = async (page: Page, note: string) => {
      await page.getByRole('textbox', { name: 'Note', exact: true }).fill(note);
      await page
        .getByRole('button', { name: 'Save record', exact: true })
        .click();
      await expect(
        page.getByText('Saved locally', { exact: true }),
      ).toBeVisible();
    };
    await saveNote(b, 'Device B note');
    await expect(status(b)).toContainText('Changes pending');
    await saveNote(a, 'Device A note');
    await run(a).click();
    await expect(status(a)).toHaveText('Sync up to date');
    await password(b).fill(passphrase);
    await unlock(b).click();
    const managerLink = b.getByRole('link', { name: 'Sync conflicts (1)' });
    await expect(managerLink).toBeVisible();
    const popup = await destination.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    await expect(
      popup.getByRole('link', { name: 'Sync conflicts (1)' }),
    ).toBeVisible();
    await expect(popup.getByText('Device A note')).toHaveCount(0);
    const opened = destination.waitForEvent('page');
    await managerLink.click();
    const comparisons = await opened;
    await expect(
      comparisons.getByRole('heading', { name: 'Sync conflicts (1)' }),
    ).toBeVisible();
    await expect(
      comparisons.getByRole('radio', { name: /This device.*Device B note/ }),
    ).toBeVisible();
    await comparisons
      .getByRole('radio', { name: /Cloud version.*Device A note/ })
      .check();
    await comparisons
      .getByRole('button', { name: 'Confirm selected version' })
      .click();
    await comparisons
      .getByRole('dialog')
      .getByRole('button', { name: 'Continue', exact: true })
      .click();
    await expect(
      comparisons.getByText('No unresolved sync conflicts.'),
    ).toBeVisible();
    await expect(status(b)).toHaveText('Sync up to date');
    await run(a).click();
    await expect(status(a)).toHaveText('Sync up to date');
    for (const page of [a, b]) {
      const snapshot = await rpc(page, { type: 'snapshot' });
      expect(snapshot.projects[0]?.record.note).toBe('Device A note');
      expect(
        (await rpc(page, { type: 'gist-sync-summary' })).conflictCount,
      ).toBe(0);
    }
    await expect(
      popup.getByRole('link', { name: 'Sync conflicts (1)' }),
    ).toHaveCount(0);
  } finally {
    await destination.close();
  }
});
