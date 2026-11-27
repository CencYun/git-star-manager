import { z } from 'zod';
import { createApplication } from '../application/application';
import {
  ApplicationError,
  normalizeRepositoryUrl,
  observationSchema,
  preferencesSchema,
  recordFieldsSchema,
} from '../application/validation';
import { CHANNEL, CHANGED } from '../runtime/messages';
import type { RpcResult } from '../runtime/messages';

const application = createApplication();
const revision = z.number().int().nonnegative();
const projectId = z.string().uuid();
const messageSchema = z.discriminatedUnion('type', [
  z.strictObject({ channel: z.literal(CHANNEL), type: z.literal('snapshot') }),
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
]);

function extensionPage(sender: chrome.runtime.MessageSender) {
  if (!sender.url?.startsWith(chrome.runtime.getURL(''))) return false;
  return ['/manager.html', '/popup.html', '/editor.html'].includes(
    new URL(sender.url).pathname,
  );
}

function githubPage(sender: chrome.runtime.MessageSender) {
  if (!sender.url || sender.frameId !== 0 || sender.tab?.id === undefined)
    return false;
  const url = new URL(sender.url);
  return url.protocol === 'https:' && url.hostname === 'github.com';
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
  void chrome.storage.session.remove('unclaimed-tab:' + tabId);
});

function notifyChanges(preferencesChanged = false) {
  // No receiver is normal when no extension page is open. Never send personal fields.
  void chrome.runtime.sendMessage({ type: CHANGED }).catch(() => undefined);
  if (preferencesChanged) {
    void chrome.tabs.query({ url: 'https://github.com/*' }).then((tabs) => {
      for (const tab of tabs)
        if (tab.id !== undefined)
          void chrome.tabs
            .sendMessage(tab.id, { type: CHANGED })
            .catch(() => undefined);
    });
  }
}

async function handle(
  raw: unknown,
  sender: chrome.runtime.MessageSender,
): Promise<unknown> {
  if (sender.id !== chrome.runtime.id) throw new ApplicationError('forbidden');
  const parsed = messageSchema.safeParse(raw);
  if (!parsed.success) throw new ApplicationError('invalid');
  const message = parsed.data;
  const trusted = extensionPage(sender);
  const page = githubPage(sender);
  if (
    !trusted &&
    (!page ||
      !['observe', 'page-preferences', 'open-manager'].includes(message.type))
  )
    throw new ApplicationError('forbidden');
  switch (message.type) {
    case 'snapshot':
      return application.snapshot();
    case 'page-preferences':
      return (await application.snapshot()).preferences;
    case 'open-manager':
      await chrome.tabs.create({ url: chrome.runtime.getURL('manager.html') });
      return null;
    case 'observe': {
      // Only the isolated top-frame page Adapter may supply platform observations.
      if (!page || !sender.url || sender.tab?.id === undefined)
        throw new ApplicationError('forbidden');
      const senderUrl = new URL(sender.url);
      const repositoryPath = senderUrl.pathname
        .split('/')
        .slice(0, 3)
        .join('/');
      const expected = normalizeRepositoryUrl(
        senderUrl.origin + repositoryPath,
      ).url;
      if (normalizeRepositoryUrl(message.observation.url).url !== expected)
        throw new ApplicationError('forbidden');
      const scope =
        message.observation.viewerLogin === null
          ? await unclaimedScope(sender.tab.id)
          : 'unused';
      const project = await application.observe(message.observation, scope);
      notifyChanges();
      return { projectId: project.id };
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
      await application.setPreferences(message.preferences);
      notifyChanges(true);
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
