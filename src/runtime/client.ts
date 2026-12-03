import type { ApplicationClient } from '../application/client';
import type {
  BackupDocument,
  BackupImportResult,
  BackupMergeStrategy,
  BackupPreview,
  BackupScopeSelection,
} from '../application/types';
import type {
  AppSnapshot,
  PageContext,
  Platform,
  Preferences,
  StarManagementApplication,
  SyncScheduleInput,
} from '../application/types';
import { CHANGED, PAGE_CONTEXT, request } from './messages';
import { createAiChatClient } from './ai-chat-client';

const apiOrigins: Record<Platform, string> = {
  github: 'https://api.github.com/*',
  gitee: 'https://gitee.com/*',
};

const extension = typeof chrome !== 'undefined' && Boolean(chrome.runtime?.id);
const aiSurface =
  typeof location !== 'undefined' && location.pathname === '/ai.html';
const gistApiOrigin = 'https://api.github.com/*';
const gistRawOrigin = 'https://gist.githubusercontent.com/*';

async function requireGistPermission() {
  if (
    !extension ||
    !(await chrome.permissions.request({ origins: [gistApiOrigin] }))
  )
    throw new Error('permission');
}
let localApplication: Promise<StarManagementApplication> | undefined;
function local() {
  if (!import.meta.env.DEV) return Promise.reject(new Error('extension-only'));
  return (localApplication ??= import('../application/application').then(
    ({ createApplication }) => createApplication('star-manager-development'),
  ));
}
let snapshot: AppSnapshot | null = null;
let preferences: Preferences | null = null;
let queue: Promise<void> = Promise.resolve();
const listeners = new Set<() => void>();

function refresh(): Promise<void> {
  const next = queue.then(async () => {
    if (aiSurface) {
      preferences = extension
        ? await request({ type: 'page-preferences' })
        : await (await local()).preferences();
    } else {
      snapshot = extension
        ? await request({ type: 'snapshot' })
        : await (await local()).snapshot();
      preferences = snapshot.preferences;
    }
    for (const listener of listeners) listener();
  });
  queue = next.catch(() => undefined);
  return next;
}

export const applicationClient: ApplicationClient = {
  aiChat: createAiChatClient(extension),
  getPreferences: () => preferences,
  getSnapshot: () => snapshot,
  subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  refresh,
  async exportBackup(scopes: BackupScopeSelection[]): Promise<BackupDocument> {
    return extension
      ? request({ type: 'backup-export', scopes })
      : (await local()).exportBackup(scopes);
  },
  async previewBackup(
    input: unknown,
    strategy: BackupMergeStrategy,
  ): Promise<BackupPreview> {
    return extension
      ? request({ type: 'backup-preview', document: input, strategy })
      : (await local()).previewBackup(input, strategy);
  },
  async importBackup(
    input: unknown,
    strategy: BackupMergeStrategy,
  ): Promise<BackupImportResult> {
    const result = extension
      ? await request({ type: 'backup-import', document: input, strategy })
      : await (await local()).importBackup(input, strategy);
    await refresh();
    return result;
  },
  async getGistSyncStatus() {
    if (!extension) throw new Error('extension-only');
    return request({ type: 'gist-sync-status' });
  },
  async getGistSyncSummary() {
    return extension
      ? request({ type: 'gist-sync-summary' })
      : { conflictCount: 0 };
  },
  async configureGistSync(gistId, scopes, enabled) {
    if (!extension) throw new Error('extension-only');
    if (enabled) await requireGistPermission();
    await request({ type: 'gist-sync-configure', gistId, scopes, enabled });
  },
  async unlockGistSync(gistId, password) {
    if (!extension) throw new Error('extension-only');
    await request({ type: 'gist-sync-unlock', gistId, password });
  },
  async lockGistSync() {
    if (!extension) throw new Error('extension-only');
    await request({ type: 'gist-sync-lock' });
  },
  async runGistSync() {
    await requireGistPermission();
    await request({ type: 'gist-sync-run' });
  },
  async getGistSyncConflicts() {
    if (!extension) throw new Error('extension-only');
    return request({ type: 'gist-sync-conflicts' });
  },
  async resolveGistSyncConflict(choice) {
    if (!extension) throw new Error('extension-only');
    await request({ type: 'gist-sync-resolve', choice });
  },
  async getGistBackupStatus() {
    if (!extension) throw new Error('extension-only');
    return request({ type: 'gist-backup-status' });
  },
  async authorizeGistBackup(token: string) {
    await requireGistPermission();
    return request({ type: 'gist-backup-authorize', token });
  },
  async disconnectGistBackup() {
    if (!extension) throw new Error('extension-only');
    return request({ type: 'gist-backup-disconnect' });
  },
  async listGists() {
    await requireGistPermission();
    return request({ type: 'gist-backup-list' });
  },
  async selectGist(gistId: string | null) {
    if (gistId !== null) await requireGistPermission();
    return request({ type: 'gist-backup-select', gistId });
  },
  async saveGistBackup(
    scopes: BackupScopeSelection[],
    password: string,
    encrypted: boolean,
    createSeparate: boolean,
    targetId: string | null,
  ) {
    await requireGistPermission();
    return request({
      type: 'gist-backup-save',
      scopes,
      password,
      encrypted,
      createSeparate,
      targetGistId: targetId,
    });
  },
  async restoreGistBackup(
    gistId: string,
    password: string,
    allowUnencrypted: boolean,
    strategy: BackupMergeStrategy,
  ) {
    await requireGistPermission();
    return request({
      type: 'gist-backup-restore',
      gistId,
      password,
      allowUnencrypted,
      strategy,
    });
  },
  async getGistBackupReadAccess(gistId: string) {
    await requireGistPermission();
    const rawRequired = await request({
      type: 'gist-backup-raw-required',
      gistId,
    });
    const rawAllowed = await chrome.permissions.contains({
      origins: [gistRawOrigin],
    });
    return { rawRequired, rawAllowed };
  },
  async requestGistRawPermission() {
    if (
      !extension ||
      !(await chrome.permissions.request({ origins: [gistRawOrigin] }))
    )
      throw new Error('permission');
  },
  async downloadGistBackup(gistId: string, password?: string) {
    await requireGistPermission();
    return request({
      type: 'gist-backup-content',
      gistId,
      ...(password && { password }),
    });
  },
  async deleteGistBackup(gistId: string) {
    await requireGistPermission();
    return request({ type: 'gist-backup-delete', gistId });
  },
  async search(query) {
    return extension
      ? request({ type: 'search', query })
      : (await local()).search(query);
  },
  async addProject(url) {
    const projectId = extension
      ? (await request({ type: 'add-project', url })).projectId
      : (await (await local()).addProject(url)).id;
    await refresh();
    return projectId;
  },
  async saveRecord(projectId, fields, expectedRevision) {
    if (extension)
      await request({
        type: 'save-record',
        projectId,
        fields,
        expectedRevision,
      });
    else await (await local()).saveRecord(projectId, fields, expectedRevision);
    await refresh();
  },
  async clearRecord(projectId, expectedRevision) {
    if (extension)
      await request({ type: 'clear-record', projectId, expectedRevision });
    else await (await local()).clearRecord(projectId, expectedRevision);
    await refresh();
  },
  async setPreferences(preferences) {
    if (extension) await request({ type: 'set-preferences', preferences });
    else await (await local()).setPreferences(preferences);
    await refresh();
  },
  async setSyncSchedule(schedule: SyncScheduleInput) {
    if (extension) await request({ type: 'set-sync-schedule', schedule });
    else await (await local()).setSyncSchedule(schedule);
    await refresh();
  },
  async syncOnOpen() {
    if (extension) await request({ type: 'sync-on-open' });
    else await (await local()).syncOnOpen();
  },
  async setPageEnhancement(platform, enabled) {
    // Keep the permission request in the original click's user gesture, before any await.
    const permission =
      extension && enabled
        ? chrome.permissions.request({ origins: [`https://${platform}.com/*`] })
        : Promise.resolve(true);
    if (!(await permission)) return false;
    await refresh();
    if (!snapshot) throw new Error('storage');
    await this.setPreferences({
      ...snapshot.preferences,
      pageEnhancements: {
        ...snapshot.preferences.pageEnhancements,
        [platform]: enabled,
      },
    });
    return true;
  },
  async connectAccount(platform, token) {
    const permission = extension
      ? chrome.permissions.request({ origins: [apiOrigins[platform]] })
      : Promise.resolve(false);
    if (!(await permission)) throw new Error('permission');
    const account = extension
      ? await request({ type: 'connect-account', platform, token })
      : await (await local()).connectAccount(platform, token);
    await refresh();
    return account;
  },
  async syncAccount(accountId) {
    if (aiSurface && extension)
      return request({ type: 'sync-account', accountId });
    const account = snapshot?.accounts.find((item) => item.id === accountId);
    if (!account) throw new Error('invalid');
    const permission = extension
      ? chrome.permissions.request({ origins: [apiOrigins[account.platform]] })
      : Promise.resolve(false);
    if (!(await permission)) throw new Error('permission');
    if (extension) await request({ type: 'sync-account', accountId });
    else await (await local()).syncAccount(accountId);
    await refresh();
    return snapshot?.syncs[accountId]?.status ?? null;
  },
  async disconnectAccount(accountId) {
    if (extension) await request({ type: 'disconnect-account', accountId });
    else await (await local()).disconnectAccount(accountId);
    await refresh();
  },
  async deleteAccountData(accountId) {
    if (extension) await request({ type: 'delete-account-data', accountId });
    else await (await local()).deleteAccountData(accountId);
    await refresh();
  },
  async claimProject(projectId, accountId, targetProjectId) {
    const result = extension
      ? (
          await request({
            type: 'claim-project',
            projectId,
            accountId,
            targetProjectId,
          })
        ).projectId
      : (
          await (
            await local()
          ).claimProject(projectId, accountId, targetProjectId)
        ).id;
    await refresh();
    return result;
  },
  async getCurrentProject(): Promise<PageContext> {
    if (!extension) return { projectId: null, reason: 'unsupported' };
    const [tab] = await chrome.tabs.query({
      active: true,
      currentWindow: true,
    });
    if (
      tab?.id === undefined ||
      !tab.url ||
      !/^https:\/\/(?:github|gitee)\.com\//.test(tab.url)
    )
      return { projectId: null, reason: 'unsupported' };
    try {
      const context = (await chrome.tabs.sendMessage(tab.id, {
        type: PAGE_CONTEXT,
      })) as PageContext | undefined;
      if (
        !context ||
        !['ready', 'unsupported', 'not-starred', 'unrecognized'].includes(
          context.reason,
        )
      )
        return { projectId: null, reason: 'unrecognized' };
      await refresh();
      return context;
    } catch {
      return { projectId: null, reason: 'unrecognized' };
    }
  },
  async openManager(projectId, query) {
    const params = new URLSearchParams();
    if (projectId) params.set('project', projectId);
    if (query) params.set('search', JSON.stringify(query));
    const path = 'manager.html' + (params.size ? '?' + params.toString() : '');
    if (extension)
      await chrome.tabs.create({ url: chrome.runtime.getURL(path) });
    else window.open(new URL(path, location.href), '_blank', 'noopener');
  },
};

if (extension) {
  chrome.runtime.onMessage.addListener((message: unknown) => {
    if (
      message &&
      typeof message === 'object' &&
      'type' in message &&
      message.type === CHANGED
    )
      void refresh().catch(() => undefined);
  });
} else if (import.meta.env.DEV) {
  // Development uses the same durable application, not seeded or simulated Star data.
  window.addEventListener('focus', () => {
    void refresh().catch(() => undefined);
  });
}
