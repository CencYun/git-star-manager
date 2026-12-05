import tokens from '../ui/styles/tokens.css?inline';
import {
  CHANGED,
  PAGE_ACCESS,
  PAGE_CONTEXT,
  request,
} from '../runtime/messages';
import type {
  PageContext,
  PageObservation,
  Preferences,
} from '../application/types';
import {
  inspectPlatformPage,
  platformForPage,
  type PageEntry,
} from '../page/adapter';
import { messages } from '../ui/i18n';

const CHANNEL = 'star-manager:editor';
const INSTALLATION = '__starManagerPageBridge';
const globals = globalThis as typeof globalThis & { [INSTALLATION]?: boolean };
const ENTRY_STYLE = `${tokens}\n:host{all:initial}*{box-sizing:border-box}button{font:14px var(--sm-font,system-ui,sans-serif);border:1px solid var(--sm-border);border-radius:var(--sm-radius);background:var(--sm-surface);color:var(--sm-text);padding:7px 12px;cursor:pointer}button:focus-visible{outline:2px solid var(--sm-focus);outline-offset:3px}`;

function extensionUrl(path: string): string | null {
  try {
    return chrome.runtime.id ? chrome.runtime.getURL(path) : null;
  } catch {
    return null;
  }
}

function install() {
  if (globals[INSTALLATION] || window.top !== window) return;
  const pagePlatform = platformForPage(location.href);
  if (!pagePlatform) return;
  const platform = pagePlatform;
  globals[INSTALLATION] = true;

  type EntryUi = {
    mount: HTMLElement;
    host: HTMLElement;
    button: HTMLButtonElement;
    id: string | null;
    key: string;
  };
  type Observed = { signature: string; projectId: string | null };
  let preferences: Preferences | null = null;
  let enabled = false;
  let disposed = false;
  let generation = 0;
  let scheduled: number | undefined;
  let refreshing: Promise<void> | null = null;
  let refreshAgain = false;
  let pumping: Promise<void> | null = null;
  let host: HTMLDivElement | null = null;
  let shadow: ShadowRoot | null = null;
  let dialog: HTMLDivElement | null = null;
  let iframe: HTMLIFrameElement | null = null;
  let restoreFocus: HTMLElement | null = null;
  let t = messages('zh-CN');
  const owned = new WeakSet<Node>();
  const entries = new Map<HTMLElement | null, EntryUi>();
  const observed = new Map<string, Observed>();
  let liveRows = new WeakMap<HTMLElement, Observed>();
  let desired = new Map<string, PageObservation>();
  let pageEntries: PageEntry[] = [];
  const colorScheme = matchMedia('(prefers-color-scheme: dark)');

  function identity(observation: PageObservation) {
    const url =
      platform === 'github' ? observation.url.toLowerCase() : observation.url;
    const login =
      platform === 'github'
        ? observation.viewerLogin?.toLowerCase()
        : observation.viewerLogin;
    return `${url}\u0000${observation.stableId ?? ''}\u0000${login ?? ''}`;
  }

  function theme() {
    return preferences?.theme === 'system'
      ? colorScheme.matches
        ? 'dark'
        : 'light'
      : (preferences?.theme ?? 'light');
  }

  function applyPreferences() {
    if (host) host.dataset.theme = theme();
    for (const entry of entries.values()) {
      entry.host.dataset.theme = theme();
      entry.button.textContent = entry.id ? t.note : t.pageFallback;
      entry.button.setAttribute(
        'aria-label',
        entry.id ? t.editNote : t.pageFallback,
      );
    }
    dialog?.setAttribute('aria-label', t.editorTitle);
    if (iframe) iframe.title = t.editorTitle;
  }

  function closeDialog() {
    dialog?.remove();
    dialog = null;
    iframe = null;
    if (restoreFocus?.isConnected) restoreFocus.focus();
    restoreFocus = null;
  }

  function removeUi() {
    closeDialog();
    for (const entry of entries.values()) entry.mount.remove();
    entries.clear();
    host?.remove();
    host = null;
    shadow = null;
  }

  function deactivate() {
    enabled = false;
    generation++;
    observer.disconnect();
    clearTimeout(scheduled);
    scheduled = undefined;
    desired.clear();
    observed.clear();
    liveRows = new WeakMap();
    pageEntries = [];
    removeUi();
  }

  function ensureHost() {
    if (host?.isConnected && shadow) return shadow;
    host = document.createElement('div');
    host.dataset.starManagerHost = '';
    owned.add(host);
    shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = `${ENTRY_STYLE}\n.floating{position:fixed;z-index:2147483646;right:20px;bottom:20px}.veil{position:fixed;inset:0;z-index:2147483647;display:grid;place-items:center;background:var(--sm-overlay)}.dialog{position:relative;width:min(720px,94vw);height:min(780px,92vh);border-radius:var(--sm-radius-lg);background:var(--sm-surface);box-shadow:var(--sm-shadow);overflow:hidden}.dialog iframe{width:100%;height:100%;border:0}`;
    shadow.append(style);
    host.dataset.theme = theme();
    document.documentElement.append(host);
    return shadow;
  }

  function editorOrigin() {
    const href = extensionUrl('');
    if (!href) return null;
    const url = new URL(href);
    return `${url.protocol}//${url.host}`;
  }

  function requestClose() {
    const origin = editorOrigin();
    if (origin)
      iframe?.contentWindow?.postMessage(
        { channel: CHANNEL, type: 'request-close' },
        origin,
      );
  }

  function openEditor(id: string, key: string, trigger: HTMLElement) {
    if (!enabled || dialog) return;
    if (
      !inspectPlatformPage(document, location.href).entries.some(
        (entry) =>
          entry.observation.starred && identity(entry.observation) === key,
      )
    ) {
      evaluate();
      return;
    }
    const url = extensionUrl(
      `editor.html?project=${encodeURIComponent(id)}&parentOrigin=${encodeURIComponent(location.origin)}`,
    );
    if (!url) {
      dispose();
      return;
    }
    const root = ensureHost();
    restoreFocus = trigger;
    dialog = document.createElement('div');
    dialog.className = 'veil';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-label', t.editorTitle);
    const frame = document.createElement('div');
    frame.className = 'dialog';
    iframe = document.createElement('iframe');
    iframe.title = t.editorTitle;
    iframe.src = url;
    frame.append(iframe);
    dialog.append(frame);
    root.append(dialog);
    iframe.focus();
  }

  function renderEntry(
    target: HTMLElement | null,
    id: string | null,
    key = '',
    afterTarget = false,
  ) {
    const current = entries.get(target);
    if (
      current?.id === id &&
      current.key === key &&
      current.mount.isConnected &&
      (!afterTarget || target?.nextElementSibling === current.mount)
    )
      return;
    current?.mount.remove();
    const listItem = afterTarget && target?.tagName === 'LI';
    const entryHost = document.createElement('span');
    const mount = listItem ? document.createElement('li') : entryHost;
    if (listItem) mount.append(entryHost);
    mount.dataset.starManagerEntry = '';
    entryHost.dataset.theme = theme();
    owned.add(mount);
    const root = entryHost.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    const placement = afterTarget
      ? `vertical-align:middle;${listItem ? '' : 'margin-inline-start:6px'}`
      : 'margin:6px';
    style.textContent = `${ENTRY_STYLE}
      :host{display:inline-flex;align-items:center;${placement}}
      button{white-space:nowrap;${afterTarget ? 'padding:4px 9px;line-height:18px' : ''}}`;
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = id ? t.note : t.pageFallback;
    button.setAttribute('aria-label', id ? t.editNote : t.pageFallback);
    button.addEventListener('click', () => {
      if (!enabled) return;
      if (id) openEditor(id, key, button);
      else void request({ type: 'open-manager' }).catch(() => deactivate());
    });
    root.append(style, button);
    if (target && afterTarget) target.after(mount);
    else if (target) target.append(mount);
    else {
      mount.className = 'floating';
      ensureHost().append(mount);
    }
    entries.set(target, { mount, host: entryHost, button, id, key });
  }

  function schedule() {
    if (!enabled || disposed || scheduled !== undefined) return;
    scheduled = window.setTimeout(() => {
      scheduled = undefined;
      evaluate();
    }, 100);
  }

  function pump(): Promise<void> {
    if (pumping) return pumping;
    const started = generation;
    pumping = (async () => {
      while (enabled && !disposed) {
        const next = desired.entries().next().value;
        if (!next) return;
        const [key, observation] = next;
        const signature = JSON.stringify(observation);
        if (observed.get(key)?.signature === signature) {
          desired.delete(key);
          continue;
        }
        const version = generation;
        try {
          const result = await request({ type: 'observe', observation });
          if (!enabled || version !== generation) return;
          observed.delete(key);
          const cached = { signature, projectId: result.projectId };
          observed.set(key, cached);
          for (const entry of pageEntries) {
            if (
              identity(entry.observation) === key &&
              JSON.stringify(entry.observation) === signature
            )
              liveRows.set(entry.target, cached);
          }
          if (JSON.stringify(desired.get(key)) === signature)
            desired.delete(key);
          if (observed.size > 512) {
            const oldest = observed.keys().next().value;
            if (oldest !== undefined) observed.delete(oldest);
          }
          schedule();
        } catch {
          // Failed access or an invalidated runtime must not leave actionable stale UI.
          if (version === generation) deactivate();
          return;
        }
      }
    })().finally(() => {
      pumping = null;
      if (enabled && started !== generation) schedule();
    });
    return pumping;
  }

  function evaluate() {
    if (!enabled || !preferences || disposed) return;
    const page = inspectPlatformPage(document, location.href);
    pageEntries = page.entries;
    const current = new Map<string, Observed>();
    for (const entry of pageEntries) {
      const key = identity(entry.observation);
      const cached = observed.get(key) ?? liveRows.get(entry.target);
      if (cached && cached.signature === JSON.stringify(entry.observation))
        current.set(key, cached);
    }
    desired = new Map();
    for (const entry of pageEntries) {
      const key = identity(entry.observation);
      if (!current.has(key)) desired.set(key, entry.observation);
    }
    const visibleTargets = new Set<HTMLElement | null>();
    for (const entry of page.entries) {
      const observation = entry.observation;
      if (!observation.starred) continue;
      const key = identity(observation);
      const cached = current.get(key);
      if (
        !cached ||
        cached.signature !== JSON.stringify(observation) ||
        !cached.projectId
      )
        continue;
      visibleTargets.add(entry.target);
      renderEntry(
        entry.target,
        cached.projectId,
        key,
        page.kind === 'repository',
      );
    }
    if (
      page.kind === 'unrecognized' &&
      document.querySelector(
        'meta[name="octolytics-dimension-repository_nwo"], body.git-project .star-container',
      )
    ) {
      visibleTargets.add(null);
      renderEntry(null, null);
    }
    for (const [target, entry] of entries) {
      if (!visibleTargets.has(target) || (target && !target.isConnected)) {
        entry.mount.remove();
        entries.delete(target);
      }
    }
    void pump();
  }

  async function context(): Promise<PageContext> {
    if (!enabled || !preferences)
      return { projectId: null, reason: 'unsupported' };
    const page = inspectPlatformPage(document, location.href);
    if (page.kind !== 'repository')
      return {
        projectId: null,
        reason: page.kind === 'unsupported' ? 'unsupported' : 'unrecognized',
      };
    const entry: PageEntry | undefined = page.entries[0];
    if (!entry) return { projectId: null, reason: 'unrecognized' };
    evaluate();
    await pump();
    if (!enabled) return { projectId: null, reason: 'unsupported' };
    const currentPage = inspectPlatformPage(document, location.href);
    const current =
      currentPage.kind === 'repository' ? currentPage.entries[0] : undefined;
    if (
      !current ||
      JSON.stringify(current.observation) !== JSON.stringify(entry.observation)
    )
      return { projectId: null, reason: 'unrecognized' };
    if (!current.observation.starred)
      return { projectId: null, reason: 'not-starred' };
    const cached = observed.get(identity(current.observation));
    return cached?.projectId
      ? { projectId: cached.projectId, reason: 'ready' }
      : { projectId: null, reason: 'unrecognized' };
  }

  function refresh(): Promise<void> {
    if (disposed) return Promise.resolve();
    if (refreshing) {
      refreshAgain = true;
      return refreshing;
    }
    const version = generation;
    refreshing = (async () => {
      let deadline: number | undefined;
      try {
        // ES2022 does not expose Promise.withResolvers.
        const timeout = new Promise<never>((_, reject) => {
          deadline = window.setTimeout(
            () => reject(new Error('unavailable')),
            5000,
          );
        });
        const [access, nextPreferences] = await Promise.race([
          Promise.all([
            request({ type: 'page-access' }),
            request({ type: 'page-preferences' }),
          ]),
          timeout,
        ]);
        if (disposed) return;
        if (version !== generation) {
          refreshAgain = true;
          return;
        }
        preferences = nextPreferences;
        t = messages(preferences.locale);
        if (!access.enabled || !preferences.pageEnhancements[platform]) {
          deactivate();
          return;
        }
        enabled = true;
        observer.observe(document.documentElement, {
          subtree: true,
          childList: true,
          characterData: true,
          attributes: true,
          attributeFilter: [
            'aria-label',
            'aria-disabled',
            'aria-hidden',
            'aria-busy',
            'disabled',
            'hidden',
            'class',
            'action',
            'style',
            'content',
            'href',
            'data-remote',
          ],
        });
        applyPreferences();
        evaluate();
      } catch {
        if (!extensionUrl('')) dispose();
        else deactivate();
      } finally {
        clearTimeout(deadline);
      }
    })().finally(() => {
      refreshing = null;
      if (refreshAgain && !disposed) {
        refreshAgain = false;
        void refresh();
      }
    });
    return refreshing;
  }

  const observer = new MutationObserver((mutations) => {
    if (
      mutations.some(
        (mutation) =>
          !owned.has(mutation.target) &&
          (mutation.type !== 'childList' ||
            [...mutation.addedNodes, ...mutation.removedNodes].some(
              (node) => !owned.has(node),
            )),
      )
    )
      schedule();
  });
  const onRefresh = () => {
    void refresh();
  };
  const onMessage = (event: MessageEvent<unknown>) => {
    if (
      !iframe?.contentWindow ||
      event.source !== iframe.contentWindow ||
      event.origin !== editorOrigin() ||
      !event.data ||
      typeof event.data !== 'object' ||
      !('channel' in event.data) ||
      event.data.channel !== CHANNEL ||
      !('type' in event.data)
    )
      return;
    if (event.data.type === 'close') closeDialog();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && dialog) {
      event.preventDefault();
      requestClose();
    }
  };
  const runtimeListener = (
    message: unknown,
    _sender: chrome.runtime.MessageSender,
    sendResponse: (response?: unknown) => void,
  ) => {
    if (!message || typeof message !== 'object' || !('type' in message))
      return false;
    if (
      message.type === PAGE_ACCESS &&
      'enabled' in message &&
      typeof message.enabled === 'boolean'
    ) {
      if (!message.enabled) deactivate();
      else void refresh();
    } else if (message.type === CHANGED) void refresh();
    else if (message.type === PAGE_CONTEXT) {
      void context()
        .then(sendResponse)
        .catch(() =>
          sendResponse({
            projectId: null,
            reason: 'unrecognized',
          } satisfies PageContext),
        );
      return true;
    }
    return false;
  };
  const navigationEvents = ['popstate', 'hashchange', 'turbo:load', 'pjax:end'];
  function dispose() {
    if (disposed) return;
    deactivate();
    disposed = true;
    delete globals[INSTALLATION];
    clearInterval(heartbeat);
    for (const event of navigationEvents)
      window.removeEventListener(event, schedule);
    window.removeEventListener('focus', onRefresh);
    document.removeEventListener('visibilitychange', onRefresh);
    window.removeEventListener('message', onMessage);
    document.removeEventListener('keydown', onKeyDown);
    colorScheme.removeEventListener('change', applyPreferences);
    try {
      chrome.runtime.onMessage.removeListener(runtimeListener);
    } catch {
      /* Invalidated context. */
    }
  }
  for (const event of navigationEvents)
    window.addEventListener(event, schedule);
  window.addEventListener('focus', onRefresh);
  document.addEventListener('visibilitychange', onRefresh);
  window.addEventListener('message', onMessage);
  document.addEventListener('keydown', onKeyDown);
  colorScheme.addEventListener('change', applyPreferences);
  const heartbeat = setInterval(onRefresh, 15000);
  try {
    chrome.runtime.onMessage.addListener(runtimeListener);
  } catch {
    dispose();
    return;
  }
  void refresh();
}

install();
