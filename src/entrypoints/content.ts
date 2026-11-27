import tokens from '../ui/styles/tokens.css?inline';
import { CHANGED, PAGE_CONTEXT, request } from '../runtime/messages';
import type {
  PageContext,
  PageObservation,
  Preferences,
} from '../application/types';
import { inspectGithubPage, isGithubRepositoryPath } from '../page/adapter';
import { messages } from '../ui/i18n';

const CHANNEL = 'star-manager:editor';

function extensionUrl(path: string): string | null {
  try {
    return chrome.runtime.getURL(path);
  } catch {
    return null;
  }
}

function install() {
  const host = document.createElement('div');
  host.dataset.starManagerHost = '';
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = `${tokens}\n:host{all:initial}*{box-sizing:border-box}.entry{position:fixed;z-index:2147483646;right:20px;bottom:20px;font:14px var(--sm-font,system-ui,sans-serif);color:var(--sm-text)}.entry button{display:block;border:1px solid var(--sm-border);border-radius:var(--sm-radius);background:var(--sm-surface);color:var(--sm-text);padding:9px 14px;box-shadow:var(--sm-shadow);cursor:pointer}.entry button:focus-visible,.close:focus-visible{outline:2px solid var(--sm-focus);outline-offset:3px}.entry .hint{font-size:12px;padding:6px 10px;color:var(--sm-text-muted)}.veil{position:fixed;inset:0;z-index:2147483647;display:grid;place-items:center;background:var(--sm-overlay)}.dialog{position:relative;width:min(720px,94vw);height:min(780px,92vh);border-radius:var(--sm-radius-lg);background:var(--sm-surface);box-shadow:var(--sm-shadow);overflow:hidden}.dialog iframe{width:100%;height:100%;border:0}.close{position:absolute;z-index:1;right:8px;top:8px;width:32px;height:32px;border-radius:50%;border:1px solid var(--sm-border);background:var(--sm-surface);color:var(--sm-text);font-size:20px;cursor:pointer}`;
  shadow.append(style);
  document.documentElement.append(host);

  let entry: HTMLDivElement | null = null;
  let dialog: HTMLDivElement | null = null;
  let iframe: HTMLIFrameElement | null = null;
  let restoreFocus: HTMLElement | null = null;
  let preferences: Preferences | null = null;
  let t = messages('zh-CN');
  const observedProjects = new Map<string, string>();
  const pendingObservations = new Map<string, Promise<{ projectId: string }>>();

  function applyTheme() {
    const theme = preferences?.theme ?? 'system';
    host.dataset.theme =
      theme === 'system'
        ? matchMedia('(prefers-color-scheme: dark)').matches
          ? 'dark'
          : 'light'
        : theme;
  }

  async function refreshPreferences() {
    try {
      preferences = await request({ type: 'page-preferences' });
      t = messages(preferences.locale);
      applyTheme();
      if (entry?.dataset.kind === 'note') {
        const button = shadow.querySelector<HTMLButtonElement>('.entry button');
        if (button) {
          button.textContent = t.note;
          button.setAttribute('aria-label', t.editNote);
        }
      } else if (entry?.dataset.kind === 'hint') {
        const button = shadow.querySelector<HTMLButtonElement>('.entry button');
        if (button) button.textContent = t.pageFallback;
      }
      dialog?.setAttribute('aria-label', t.editorTitle);
      if (iframe) iframe.title = t.editorTitle;
      shadow.querySelector('.close')?.setAttribute('aria-label', t.closeEditor);
    } catch {
      /* extension may be reloading */
    }
  }

  function closeDialog() {
    dialog?.remove();
    dialog = null;
    iframe = null;
    restoreFocus?.focus();
    restoreFocus = null;
  }

  function requestClose() {
    iframe?.contentWindow?.postMessage(
      { channel: CHANNEL, type: 'request-close' },
      '*',
    );
  }

  function openEditor(id: string, trigger: HTMLElement) {
    if (dialog) return;
    const editorUrl = extensionUrl(
      `editor.html?project=${encodeURIComponent(id)}`,
    );
    if (!editorUrl) return;
    restoreFocus = trigger;
    dialog = document.createElement('div');
    dialog.className = 'veil';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-label', t.editorTitle);
    const frame = document.createElement('div');
    frame.className = 'dialog';
    const close = document.createElement('button');
    close.className = 'close';
    close.type = 'button';
    close.setAttribute('aria-label', t.closeEditor);
    close.textContent = '×';
    close.addEventListener('click', requestClose);
    iframe = document.createElement('iframe');
    iframe.title = t.editorTitle;
    iframe.src = editorUrl;
    frame.append(close, iframe);
    dialog.append(frame);
    shadow.append(dialog);
    close.focus();
  }

  async function openManager() {
    try {
      await request({ type: 'open-manager' });
    } catch {
      /* extension may be reloading */
    }
  }

  function renderHint() {
    if (entry?.dataset.kind === 'hint') return;
    entry?.remove();
    entry = document.createElement('div');
    entry.className = 'entry';
    entry.dataset.kind = 'hint';
    const button = document.createElement('button');
    button.className = 'hint';
    button.type = 'button';
    button.textContent = t.pageFallback;
    button.addEventListener('click', () => {
      void openManager();
    });
    entry.append(button);
    shadow.append(entry);
  }

  function renderNote(id: string) {
    if (entry?.dataset.kind === 'note' && entry.dataset.projectId === id)
      return;
    entry?.remove();
    entry = document.createElement('div');
    entry.className = 'entry';
    entry.dataset.kind = 'note';
    entry.dataset.projectId = id;
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = t.note;
    button.setAttribute('aria-label', t.editNote);
    button.addEventListener('click', () => openEditor(id, button));
    entry.append(button);
    shadow.append(entry);
  }

  async function evaluate(): Promise<PageContext> {
    const currentUrl = location.href;
    const page = inspectGithubPage(document, currentUrl);
    if (page.kind !== 'starred') {
      if (
        page.kind === 'unrecognized' &&
        isGithubRepositoryPath(currentUrl) &&
        document.querySelector(
          'meta[name="octolytics-dimension-repository_nwo"]',
        )
      )
        renderHint();
      else {
        entry?.remove();
        entry = null;
      }
      return {
        projectId: null,
        reason:
          page.kind === 'unsupported'
            ? 'unsupported'
            : page.kind === 'not-starred'
              ? 'not-starred'
              : 'unrecognized',
      };
    }
    const key = `${page.url}\u0000${page.stableId ?? ''}\u0000${page.viewerLogin ?? ''}`;
    const knownProjectId = observedProjects.get(key);
    if (knownProjectId) {
      renderNote(knownProjectId);
      return { projectId: knownProjectId, reason: 'ready' };
    }
    entry?.remove();
    entry = null;
    try {
      const observation: PageObservation = {
        url: page.url,
        stableId: page.stableId,
        platformDescription: page.platformDescription,
        viewerLogin: page.viewerLogin,
        starred: true,
      };
      let pending = pendingObservations.get(key);
      if (!pending) {
        pending = request({ type: 'observe', observation });
        pendingObservations.set(key, pending);
      }
      const result = await pending;
      const current = inspectGithubPage(document, location.href);
      const currentKey =
        current.kind === 'starred'
          ? `${current.url}\u0000${current.stableId ?? ''}\u0000${current.viewerLogin ?? ''}`
          : '';
      if (location.href !== currentUrl || currentKey !== key)
        return { projectId: null, reason: 'unrecognized' };
      observedProjects.set(key, result.projectId);
      renderNote(result.projectId);
      return { projectId: result.projectId, reason: 'ready' };
    } catch {
      return { projectId: null, reason: 'unrecognized' };
    } finally {
      pendingObservations.delete(key);
    }
  }

  const onLocationChange = () => {
    void evaluate();
  };
  const onParentMessage = (event: MessageEvent<unknown>) => {
    const extensionOrigin = extensionUrl('');
    if (
      !iframe?.contentWindow ||
      event.source !== iframe.contentWindow ||
      !extensionOrigin ||
      event.origin !== new URL(extensionOrigin).origin ||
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
  const mutationObserver = new MutationObserver(onLocationChange);
  mutationObserver.observe(document.documentElement, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: [
      'aria-label',
      'disabled',
      'hidden',
      'class',
      'action',
      'style',
      'content',
      'href',
    ],
  });
  window.addEventListener('popstate', onLocationChange);
  window.addEventListener('hashchange', onLocationChange);
  window.addEventListener('turbo:load', onLocationChange);
  window.addEventListener('message', onParentMessage);
  document.addEventListener('keydown', onKeyDown);

  const changedListener = (message: unknown) => {
    if (
      !message ||
      typeof message !== 'object' ||
      !('type' in message) ||
      message.type !== CHANGED
    )
      return;
    void refreshPreferences();
  };
  try {
    chrome.runtime.onMessage.addListener(changedListener);
  } catch {
    /* extension context may already be invalid */
  }
  const runtimeListener = (
    message: unknown,
    _sender: chrome.runtime.MessageSender,
    sendResponse: (response?: unknown) => void,
  ) => {
    if (
      !message ||
      typeof message !== 'object' ||
      !('type' in message) ||
      message.type !== PAGE_CONTEXT
    )
      return false;
    void evaluate()
      .then(sendResponse)
      .catch(() =>
        sendResponse({
          projectId: null,
          reason: 'unrecognized',
        } satisfies PageContext),
      );
    return true;
  };
  try {
    chrome.runtime.onMessage.addListener(runtimeListener);
  } catch {
    /* extension context may already be invalid */
  }
  void refreshPreferences();
  const colorScheme = matchMedia('(prefers-color-scheme: dark)');
  colorScheme.addEventListener('change', applyTheme);
  void evaluate();
}

install();
