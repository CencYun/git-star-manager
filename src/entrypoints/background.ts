import {
  backupMergeStrategySchema,
  MAX_BACKUP_SCOPES,
  backupScopeSelectionSchema,
} from '../application/backup';
import {
  createGistBackupService,
  type GistBackupStorage,
} from '../platform/gist-backup';
import { z } from 'zod';
import { aiImageBlob } from '../application/ai-image';
import { aiEndpoint } from '../application/ai-chat-types';
import { createApplication } from '../application/application';
import {
  gistSyncChoiceSchema,
  gistSyncIdSchema,
} from '../application/gist-sync-versions';
import { localSearchQuerySchema } from '../application/local-search';
import {
  PlatformAdapterError,
  type CredentialStore,
} from '../application/platform-sync';
import {
  ApplicationError,
  normalizeRepositoryUrl,
  observationSchema,
  preferencesSchema,
  recordFieldsSchema,
} from '../application/validation';
import type { Platform } from '../application/types';
import { createPlatformAdapters } from '../platform/adapters';
import {
  createAiImagesProvider,
  createAiTextProvider,
  type AiFetch,
} from '../platform/ai-providers';
import { isStarListUrl, platformForPage } from '../page/adapter';
import {
  CHANNEL,
  CHANGED,
  PAGE_ACCESS,
  PAGE_CONTEXT,
  platformApiOrigins,
} from '../runtime/messages';
import type { RpcResult } from '../runtime/messages';
import { handleAiMessage, isAiMessage } from '../runtime/ai-messages';

// Restrict token storage before its first use, without delaying event listeners.
const credentialsReady = chrome.storage.local.setAccessLevel({
  accessLevel: 'TRUSTED_CONTEXTS',
});
void credentialsReady.catch(() => undefined);
const credentials: CredentialStore = {
  async get(accountId) {
    await credentialsReady;
    const key = 'platform-token:' + accountId;
    const stored = (await chrome.storage.local.get(key))[key];
    return typeof stored === 'string' ? stored : null;
  },
  async set(accountId, token) {
    await credentialsReady;
    await chrome.storage.local.set({ ['platform-token:' + accountId]: token });
  },
  async remove(accountId) {
    await credentialsReady;
    await chrome.storage.local.remove('platform-token:' + accountId);
  },
};
const gistStorageKey = 'gist-backup';
const gistUnlockKey = 'gist-sync-unlock';
const platformOrigins = new Set([
  'https://github.com',
  'https://api.github.com',
  'https://gist.githubusercontent.com',
  'https://gitee.com',
]);
const gistUnlockSchema = z.strictObject({
  gistId: gistSyncIdSchema,
  password: z.string().min(1).max(1024),
});
const gistStorage: GistBackupStorage = {
  async get() {
    await credentialsReady;
    return (await chrome.storage.local.get(gistStorageKey))[gistStorageKey];
  },
  async set(value) {
    await credentialsReady;
    await chrome.storage.local.set({ [gistStorageKey]: value });
  },
};
const gistBackups = createGistBackupService(async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (
    url.origin !== 'https://api.github.com' &&
    url.origin !== 'https://gist.githubusercontent.com'
  )
    throw new ApplicationError('forbidden');
  if (!(await chrome.permissions.contains({ origins: [url.origin + '/*'] })))
    throw new ApplicationError('permission');
  return fetch(url, init);
}, gistStorage);
const aiFetch: AiFetch = async (endpoint, init) => {
  const { permission } = aiEndpoint(endpoint);
  if (!(await chrome.permissions.contains({ origins: [permission] })))
    throw new ApplicationError('permission');
  init.signal?.throwIfAborted();
  return fetch(endpoint, init);
};
const requestImage = createAiImagesProvider(aiFetch);
const application = createApplication('star-manager', {
  ai: {
    async otherSavedTokens() {
      await credentialsReady;
      const values: Record<string, unknown> =
        await chrome.storage.local.get(null);
      const tokens = Object.entries(values).flatMap(([key, value]) =>
        key.startsWith('platform-token:') && typeof value === 'string'
          ? [value]
          : [],
      );
      const gist = values[gistStorageKey];
      if (
        gist &&
        typeof gist === 'object' &&
        'token' in gist &&
        typeof gist.token === 'string'
      )
        tokens.push(gist.token);
      return tokens;
    },
    canAccess: (permission) =>
      chrome.permissions.contains({ origins: [permission] }),
    async removeAccess(permission) {
      if (!platformOrigins.has(new URL(permission).origin)) {
        await chrome.permissions.remove({ origins: [permission] });
      }
    },
    requestText: createAiTextProvider(aiFetch),
    async decodeImage(image) {
      (await createImageBitmap(aiImageBlob(image))).close();
    },
    async requestImage(...args) {
      // Images can take longer than the worker's idle window to send headers.
      const keepAlive = setInterval(
        () => void chrome.runtime.getPlatformInfo().catch(() => undefined),
        20_000,
      );
      try {
        return await requestImage(...args);
      } finally {
        clearInterval(keepAlive);
      }
    },
  },
  adapters: createPlatformAdapters(async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (!(await chrome.permissions.contains({ origins: [url.origin + '/*'] })))
      throw new PlatformAdapterError('permission');
    return fetch(input, init);
  }),
  credentials,
  onSyncProgress: notifyChanges,
  gistBackup: gistBackups,
  gistSyncUnlock: {
    async get() {
      const value = gistUnlockSchema.safeParse(
        (await chrome.storage.session.get(gistUnlockKey))[gistUnlockKey],
      );
      return value.success ? value.data : null;
    },
    async set(value) {
      if (value) await chrome.storage.session.set({ [gistUnlockKey]: value });
      else await chrome.storage.session.remove(gistUnlockKey);
    },
  },
  onGistSyncProgress() {
    notifyChanges();
    void reconcileGistSyncAlarm().catch(() => undefined);
  },
});
const revision = z.number().int().nonnegative();
const projectId = z.string().uuid();
const accountId = z.string().uuid();
const platform = z.enum(['github', 'gitee']);
const gistId = gistSyncIdSchema;
const messageSchema = z.discriminatedUnion('type', [
  z.strictObject({
    channel: z.literal(CHANNEL),
    type: z.literal('backup-export'),
    scopes: z.array(backupScopeSelectionSchema).max(MAX_BACKUP_SCOPES),
  }),
  z.strictObject({
    channel: z.literal(CHANNEL),
    type: z.literal('backup-preview'),
    document: z.unknown(),
    strategy: backupMergeStrategySchema,
  }),
  z.strictObject({
    channel: z.literal(CHANNEL),
    type: z.literal('backup-import'),
    document: z.unknown(),
    strategy: backupMergeStrategySchema,
  }),
  z.strictObject({
    channel: z.literal(CHANNEL),
    type: z.literal('gist-sync-status'),
  }),
  z.strictObject({
    channel: z.literal(CHANNEL),
    type: z.literal('gist-sync-summary'),
  }),
  z.strictObject({
    channel: z.literal(CHANNEL),
    type: z.literal('gist-sync-configure'),
    gistId,
    scopes: z.array(backupScopeSelectionSchema).max(MAX_BACKUP_SCOPES),
    enabled: z.boolean(),
  }),
  z.strictObject({
    channel: z.literal(CHANNEL),
    type: z.literal('gist-sync-unlock'),
    ...gistUnlockSchema.shape,
  }),
  z.strictObject({
    channel: z.literal(CHANNEL),
    type: z.literal('gist-sync-lock'),
  }),
  z.strictObject({
    channel: z.literal(CHANNEL),
    type: z.literal('gist-sync-run'),
  }),
  z.strictObject({
    channel: z.literal(CHANNEL),
    type: z.literal('gist-sync-conflicts'),
  }),
  z.strictObject({
    channel: z.literal(CHANNEL),
    type: z.literal('gist-sync-resolve'),
    choice: gistSyncChoiceSchema,
  }),
  z.strictObject({
    channel: z.literal(CHANNEL),
    type: z.literal('gist-backup-status'),
  }),
  z.strictObject({
    channel: z.literal(CHANNEL),
    type: z.literal('gist-backup-authorize'),
    token: z.string().min(1).max(4096),
  }),
  z.strictObject({
    channel: z.literal(CHANNEL),
    type: z.literal('gist-backup-disconnect'),
  }),
  z.strictObject({
    channel: z.literal(CHANNEL),
    type: z.literal('gist-backup-list'),
  }),
  z.strictObject({
    channel: z.literal(CHANNEL),
    type: z.literal('gist-backup-select'),
    gistId: gistId.nullable(),
  }),
  z.strictObject({
    channel: z.literal(CHANNEL),
    type: z.literal('gist-backup-save'),
    scopes: z.array(backupScopeSelectionSchema).max(MAX_BACKUP_SCOPES),
    password: z.string().max(1024),
    encrypted: z.boolean(),
    createSeparate: z.boolean(),
    targetGistId: gistId.nullable(),
  }),
  z.strictObject({
    channel: z.literal(CHANNEL),
    type: z.literal('gist-backup-restore'),
    gistId,
    password: z.string().max(1024),
    allowUnencrypted: z.boolean(),
    strategy: backupMergeStrategySchema,
  }),
  z.strictObject({
    channel: z.literal(CHANNEL),
    type: z.literal('gist-backup-content'),
    gistId,
    password: z.string().min(1).max(1024).optional(),
  }),
  z.strictObject({
    channel: z.literal(CHANNEL),
    type: z.literal('gist-backup-raw-required'),
    gistId,
  }),
  z.strictObject({
    channel: z.literal(CHANNEL),
    type: z.literal('gist-backup-delete'),
    gistId,
  }),
  z.strictObject({ channel: z.literal(CHANNEL), type: z.literal('snapshot') }),
  z.strictObject({
    channel: z.literal(CHANNEL),
    type: z.literal('search'),
    query: localSearchQuerySchema,
  }),
  z.strictObject({
    channel: z.literal(CHANNEL),
    type: z.literal('observe'),
    observation: observationSchema,
  }),
  z.strictObject({
    channel: z.literal(CHANNEL),
    type: z.literal('page-preferences'),
  }),
  z.strictObject({
    channel: z.literal(CHANNEL),
    type: z.literal('page-access'),
  }),
  z.strictObject({
    channel: z.literal(CHANNEL),
    type: z.literal('sync-on-open'),
  }),
  z.strictObject({
    channel: z.literal(CHANNEL),
    type: z.literal('open-manager'),
  }),
  z.strictObject({
    channel: z.literal(CHANNEL),
    type: z.literal('add-project'),
    url: z.string().max(2048),
  }),
  z.strictObject({
    channel: z.literal(CHANNEL),
    type: z.literal('save-record'),
    projectId,
    fields: recordFieldsSchema,
    expectedRevision: revision,
  }),
  z.strictObject({
    channel: z.literal(CHANNEL),
    type: z.literal('clear-record'),
    projectId,
    expectedRevision: revision,
  }),
  z.strictObject({
    channel: z.literal(CHANNEL),
    type: z.literal('set-preferences'),
    preferences: preferencesSchema,
  }),
  z.strictObject({
    channel: z.literal(CHANNEL),
    type: z.literal('set-sync-schedule'),
    schedule: z.strictObject({
      enabled: z.boolean(),
      intervalMinutes: z.number().int().min(1).max(1440).optional(),
    }),
  }),
  z.strictObject({
    channel: z.literal(CHANNEL),
    type: z.literal('connect-account'),
    platform,
    token: z.string().min(1).max(4096),
  }),
  z.strictObject({
    channel: z.literal(CHANNEL),
    type: z.literal('sync-account'),
    accountId,
  }),
  z.strictObject({
    channel: z.literal(CHANNEL),
    type: z.literal('disconnect-account'),
    accountId,
  }),
  z.strictObject({
    channel: z.literal(CHANNEL),
    type: z.literal('delete-account-data'),
    accountId,
  }),
  z.strictObject({
    channel: z.literal(CHANNEL),
    type: z.literal('claim-project'),
    projectId,
    accountId,
    targetProjectId: projectId.optional(),
  }),
]);

function extensionPage(sender: chrome.runtime.MessageSender) {
  if (!sender.url?.startsWith(chrome.runtime.getURL(''))) return false;
  return ['/manager.html', '/popup.html', '/editor.html'].includes(
    new URL(sender.url).pathname,
  );
}

function pagePlatform(sender: chrome.runtime.MessageSender): Platform | null {
  if (!sender.url || sender.frameId !== 0 || sender.tab?.id === undefined)
    return null;
  return platformForPage(sender.url);
}

const origins: Record<Platform, string> = {
  github: 'https://github.com/*',
  gitee: 'https://gitee.com/*',
};

const pageTabs = new Map<number, Platform>();

async function pageEnabled(platform: Platform) {
  const preferences = await application.preferences();
  return (
    preferences.pageEnhancements[platform] &&
    (await chrome.permissions.contains({ origins: [origins[platform]] }))
  );
}

const unclaimedScopes = new Map<number, Promise<string>>();
function unclaimedScope(tabId: number) {
  let pending = unclaimedScopes.get(tabId);
  if (!pending) {
    pending = (async () => {
      const key = 'unclaimed-tab:' + tabId;
      const stored = (await chrome.storage.session.get(key))[key] as unknown;
      if (typeof stored === 'string') return stored;
      const id = crypto.randomUUID();
      await chrome.storage.session.set({ [key]: id });
      return id;
    })();
    unclaimedScopes.set(tabId, pending);
    void pending.catch(() => unclaimedScopes.delete(tabId));
  }
  return pending;
}

chrome.tabs.onRemoved.addListener((tabId) => {
  unclaimedScopes.delete(tabId);
  pageTabs.delete(tabId);
  void chrome.storage.session.remove('unclaimed-tab:' + tabId);
});

function notifyChanges() {
  // No receiver is normal when no extension page is open. Never send personal fields.
  void chrome.runtime.sendMessage({ type: CHANGED }).catch(() => undefined);
  void reconcileSyncAlarm().catch(() => undefined);
}

let accessQueue: Promise<void> = Promise.resolve();
function reconcilePageAccess() {
  const next = accessQueue.then(async () => {
    const preferences = await application.preferences();
    const enabled = {
      github: await pageEnabled('github'),
      gitee: await pageEnabled('gitee'),
    };
    if (
      (preferences.pageEnhancements.github && !enabled.github) ||
      (preferences.pageEnhancements.gitee && !enabled.gitee)
    ) {
      await application.setPreferences({
        ...preferences,
        pageEnhancements: enabled,
      });
      notifyChanges();
    }
    const id = 'gitee-page-enhancement';
    const registered = await chrome.scripting.getRegisteredContentScripts({
      ids: [id],
    });
    if (enabled.gitee && !registered.length)
      await chrome.scripting.registerContentScripts([
        {
          id,
          matches: [origins.gitee],
          js: ['content.js'],
          runAt: 'document_idle',
        },
      ]);
    else if (!enabled.gitee && registered.length)
      await chrome.scripting.unregisterContentScripts({ ids: [id] });

    const tabs = await chrome.tabs.query({});
    const liveIds = new Set(tabs.map((tab) => tab.id));
    const injectable = new Set<number>();
    for (const tabId of pageTabs.keys())
      if (!liveIds.has(tabId)) pageTabs.delete(tabId);
    for (const tab of tabs) {
      if (tab.id === undefined || !tab.url) continue;
      const platform = platformForPage(tab.url);
      if (platform) pageTabs.set(tab.id, platform);
      else pageTabs.delete(tab.id);
      if (platform === 'gitee') injectable.add(tab.id);
    }
    for (const [tabId, platform] of pageTabs) {
      // Messages can still reach an injected script after host access was revoked.
      await chrome.tabs
        .sendMessage(tabId, { type: PAGE_ACCESS, enabled: enabled[platform] })
        .catch(() => undefined);
      await chrome.tabs
        .sendMessage(tabId, { type: CHANGED })
        .catch(() => undefined);
      if (platform === 'gitee' && enabled.gitee && injectable.has(tabId)) {
        const alive = await chrome.tabs
          .sendMessage(tabId, { type: PAGE_CONTEXT })
          .then(
            () => true,
            () => false,
          );
        if (!alive)
          await chrome.scripting
            .executeScript({ target: { tabId }, files: ['content.js'] })
            .catch(() => console.error('Gitee page injection failed'));
      }
    }
  });
  accessQueue = next.catch(() => undefined);
  return next;
}

function refreshPageAccess() {
  void reconcilePageAccess().catch(() =>
    console.error('Page access update failed'),
  );
}
chrome.permissions.onAdded.addListener(refreshPageAccess);
chrome.permissions.onRemoved.addListener(refreshPageAccess);
refreshPageAccess();
const SYNC_ALARM = 'star-manager-sync';
let alarmQueue: Promise<void> = Promise.resolve();
function reconcileSyncAlarm(): Promise<void> {
  const next = alarmQueue.then(async () => {
    const snapshot = await application.snapshot();
    const times: number[] = [];
    if (snapshot.syncSchedule.enabled && snapshot.syncSchedule.nextRunAt)
      times.push(Date.parse(snapshot.syncSchedule.nextRunAt));
    for (const state of Object.values(snapshot.syncs))
      if (state.status === 'syncing')
        times.push(
          state.leaseUntil ? Date.parse(state.leaseUntil) : Date.now(),
        );
    const when = Math.min(...times.filter(Number.isFinite));
    const alarm = await chrome.alarms.get(SYNC_ALARM);
    if (!Number.isFinite(when)) {
      if (alarm) await chrome.alarms.clear(SYNC_ALARM);
    } else if (
      !alarm ||
      alarm.scheduledTime !== when ||
      alarm.periodInMinutes
    ) {
      await chrome.alarms.create(SYNC_ALARM, { when });
    }
  });
  alarmQueue = next.catch(() => undefined);
  return next;
}

async function resumeBackgroundSync(): Promise<void> {
  // A fired one-shot alarm must be replaced before joining ongoing sync work.
  await reconcileSyncAlarm();
  const { syncSchedule } = await application.snapshot();
  if (
    syncSchedule.enabled &&
    syncSchedule.nextRunAt &&
    Date.parse(syncSchedule.nextRunAt) <= Date.now()
  )
    await application.runScheduledSyncs();
  else await application.resumeIncompleteSyncs();
  notifyChanges();
  await reconcileSyncAlarm();
}

const GIST_SYNC_ALARM = 'star-manager-gist-sync';
const GIST_ALARM_FLOOR = 60_000;
let gistAlarmQueue: Promise<void> = Promise.resolve();
let gistDebounceTimer: ReturnType<typeof setTimeout> | undefined;

function wakeGistSync() {
  void application
    .runGistSync()
    .finally(reconcileGistSyncAlarm)
    .catch(() => undefined);
}

function reconcileGistSyncAlarm(): Promise<void> {
  const next = gistAlarmQueue.then(async () => {
    const status = await application.getGistSyncStatus();
    clearTimeout(gistDebounceTimer);
    const alarm = await chrome.alarms.get(GIST_SYNC_ALARM);
    if (status.nextRunAt === null) {
      if (alarm) await chrome.alarms.clear(GIST_SYNC_ALARM);
      return;
    }
    const now = Date.now();
    const running = status.state === 'syncing';
    if (!running && status.nextRunAt < now + GIST_ALARM_FLOOR)
      gistDebounceTimer = setTimeout(
        wakeGistSync,
        Math.max(0, status.nextRunAt - now),
      );
    // Chrome may suspend the worker before its short timer fires. The alarm
    // always backs it up and also recovers a checkpoint interrupted mid-run.
    const when = Math.max(status.nextRunAt, now + GIST_ALARM_FLOOR);
    if (
      !alarm ||
      alarm.scheduledTime < now ||
      alarm.scheduledTime > when + 1000
    )
      await chrome.alarms.create(GIST_SYNC_ALARM, { when });
  });
  gistAlarmQueue = next.catch(() => undefined);
  return next;
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === GIST_SYNC_ALARM) wakeGistSync();
  if (alarm.name === SYNC_ALARM)
    void resumeBackgroundSync().catch(() => undefined);
});
chrome.runtime.onStartup.addListener(() => {
  void resumeBackgroundSync().catch(() => undefined);
});
chrome.runtime.onInstalled.addListener(() => {
  void resumeBackgroundSync().catch(() => undefined);
});
// Alarms can be lost on restart; rebuild from durable schedules and leases.
void reconcileSyncAlarm().catch(() => undefined);
void reconcileGistSyncAlarm().catch(() => undefined);

async function handle(
  raw: unknown,
  sender: chrome.runtime.MessageSender,
): Promise<unknown> {
  if (sender.id !== chrome.runtime.id) throw new ApplicationError('forbidden');
  const aiPage =
    sender.frameId === 0 &&
    sender.url?.startsWith(chrome.runtime.getURL('')) &&
    new URL(sender.url).pathname === '/ai.html';
  if (isAiMessage(raw)) {
    if (!aiPage) throw new ApplicationError('forbidden');
    const value = await handleAiMessage(raw, application.aiChat);
    if (
      typeof raw === 'object' &&
      raw !== null &&
      'type' in raw &&
      raw.type === 'ai-candidate-confirm'
    )
      notifyChanges();
    else if (
      value &&
      typeof value === 'object' &&
      (('kind' in value &&
        value.kind === 'suggest' &&
        value.status === 'applied') ||
        ('applied' in value && value.applied > 0))
    )
      notifyChanges();
    return value;
  }
  const parsed = messageSchema.safeParse(raw);
  if (!parsed.success) throw new ApplicationError('invalid');
  const message = parsed.data;
  if (
    aiPage &&
    message.type !== 'page-preferences' &&
    message.type !== 'sync-account'
  )
    throw new ApplicationError('forbidden');
  const trusted = aiPage || extensionPage(sender);
  const platform = pagePlatform(sender);
  if (platform && sender.tab?.id !== undefined)
    pageTabs.set(sender.tab.id, platform);
  if (
    !trusted &&
    (!platform ||
      !['observe', 'page-preferences', 'page-access', 'open-manager'].includes(
        message.type,
      ))
  )
    throw new ApplicationError('forbidden');
  if (
    (message.type.startsWith('gist-backup-') ||
      (message.type.startsWith('gist-sync-') &&
        message.type !== 'gist-sync-summary')) &&
    (!sender.url || new URL(sender.url).pathname !== '/manager.html')
  )
    throw new ApplicationError('forbidden');
  switch (message.type) {
    case 'backup-export':
      return application.exportBackup(message.scopes);
    case 'backup-preview':
      return application.previewBackup(message.document, message.strategy);
    case 'backup-import': {
      const result = await application.importBackup(
        message.document,
        message.strategy,
      );
      notifyChanges();
      return result;
    }
    case 'gist-sync-status':
      return application.getGistSyncStatus();
    case 'gist-sync-summary': {
      const { conflictCount } = await application.getGistSyncStatus();
      return { conflictCount };
    }
    case 'gist-sync-configure':
      await application.configureGistSync(
        message.gistId,
        message.scopes,
        message.enabled,
      );
      return null;
    case 'gist-sync-unlock':
      await application.unlockGistSync(message.gistId, message.password);
      return null;
    case 'gist-sync-lock':
      await application.lockGistSync();
      return null;
    case 'gist-sync-run':
      void application.runGistSync(true).catch(() => undefined);
      return null;
    case 'gist-sync-conflicts':
      return application.getGistSyncConflicts();
    case 'gist-sync-resolve':
      await application.resolveGistSyncConflict(message.choice);
      return null;
    case 'gist-backup-status':
      return application.getGistBackupStatus();
    case 'gist-backup-authorize':
      return application.authorizeGistBackup(message.token);
    case 'gist-backup-disconnect':
      return application.disconnectGistBackup();
    case 'gist-backup-list':
      return application.listGists();
    case 'gist-backup-select':
      return application.selectGist(message.gistId);
    case 'gist-backup-save':
      return application.saveGistBackup(
        message.scopes,
        message.password,
        message.encrypted,
        message.createSeparate,
        message.targetGistId,
      );
    case 'gist-backup-restore':
      return application.restoreGistBackup(
        message.gistId,
        message.password,
        message.allowUnencrypted,
        message.strategy,
      );
    case 'gist-backup-content':
      return application.downloadGistBackup(message.gistId, message.password);
    case 'gist-backup-raw-required':
      return application.gistBackupNeedsRawContent(message.gistId);
    case 'gist-backup-delete':
      return application.deleteGistBackup(message.gistId);
    case 'snapshot':
      return application.snapshot();
    case 'search':
      return application.search(message.query);
    case 'sync-on-open':
      void application.syncOnOpen().catch(() => undefined);
      return null;
    case 'page-access':
      return { enabled: platform !== null && (await pageEnabled(platform)) };
    case 'page-preferences':
      return application.preferences();
    case 'open-manager':
      await chrome.tabs.create({ url: chrome.runtime.getURL('manager.html') });
      return null;
    case 'observe': {
      // Only the isolated top-frame page Adapter may supply platform observations.
      if (
        !platform ||
        !sender.url ||
        sender.tab?.id === undefined ||
        !(await pageEnabled(platform))
      )
        throw new ApplicationError('forbidden');
      const senderUrl = new URL(sender.url);
      const repository = normalizeRepositoryUrl(message.observation.url);
      if (repository.platform !== platform)
        throw new ApplicationError('forbidden');
      if (!isStarListUrl(sender.url)) {
        const repositoryPath = senderUrl.pathname
          .split('/')
          .slice(0, 3)
          .join('/');
        if (
          repository.url !==
          normalizeRepositoryUrl(senderUrl.origin + repositoryPath).url
        )
          throw new ApplicationError('forbidden');
      }
      const scope =
        message.observation.viewerLogin === null
          ? await unclaimedScope(sender.tab.id)
          : 'unused';
      const project = await application.observe(message.observation, scope);
      notifyChanges();
      return { projectId: project?.id ?? null };
    }
    case 'add-project': {
      const project = await application.addProject(message.url);
      notifyChanges();
      return { projectId: project.id };
    }
    case 'save-record':
      await application.saveRecord(
        message.projectId,
        message.fields,
        message.expectedRevision,
      );
      notifyChanges();
      return null;
    case 'clear-record':
      await application.clearRecord(
        message.projectId,
        message.expectedRevision,
      );
      notifyChanges();
      return null;
    case 'set-preferences':
      if (
        message.preferences.pageEnhancements.gitee &&
        !(await chrome.permissions.contains({ origins: [origins.gitee] }))
      )
        throw new ApplicationError('forbidden');
      await application.setPreferences(message.preferences);
      await reconcilePageAccess();
      notifyChanges();
      return null;
    case 'set-sync-schedule':
      await application.setSyncSchedule(message.schedule);
      await reconcileSyncAlarm();
      notifyChanges();
      return null;
    case 'claim-project': {
      const project = await application.claimProject(
        message.projectId,
        message.accountId,
        message.targetProjectId,
      );
      notifyChanges();
      return { projectId: project.id };
    }
    case 'connect-account': {
      if (
        !(await chrome.permissions.contains({
          origins: [platformApiOrigins[message.platform]],
        }))
      )
        throw new ApplicationError('forbidden');
      const account = await application.connectAccount(
        message.platform,
        message.token,
      );
      notifyChanges();
      return account;
    }
    case 'sync-account': {
      const account = (await application.snapshot()).accounts.find(
        (item) => item.id === message.accountId,
      );
      if (!account) throw new ApplicationError('invalid');
      if (
        !(await chrome.permissions.contains({
          origins: [platformApiOrigins[account.platform]],
        }))
      )
        throw new ApplicationError('forbidden');
      await application.syncAccount(message.accountId);
      notifyChanges();
      return aiPage
        ? ((await application.snapshot()).syncs[message.accountId]?.status ??
            null)
        : null;
    }
    case 'disconnect-account':
      await application.disconnectAccount(message.accountId);
      notifyChanges();
      return null;
    case 'delete-account-data':
      await application.deleteAccountData(message.accountId);
      notifyChanges();
      return null;
  }
}

chrome.runtime.onMessage.addListener(
  (
    raw: unknown,
    sender,
    sendResponse: (response: RpcResult<unknown>) => void,
  ) => {
    if (
      !raw ||
      typeof raw !== 'object' ||
      !('channel' in raw) ||
      raw.channel !== CHANNEL
    )
      return false;
    void handle(raw, sender).then(
      (value) => sendResponse({ ok: true, value }),
      (error: unknown) =>
        sendResponse({
          ok: false,
          code: error instanceof ApplicationError ? error.code : 'storage',
        }),
    );
    return true;
  },
);
