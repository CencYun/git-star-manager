// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  inspectGithubPage,
  inspectPlatformPage,
  isStarListUrl,
  platformForPage,
} from '../src/page/adapter';

function showRepository(
  path = '/octo/widgets',
  action = '/octo/widgets/unstar',
  label = 'Unstar this repository',
) {
  document.head.innerHTML = `
    <link rel="canonical" href="https://github.com${path}">
    <meta name="octolytics-dimension-repository_nwo" content="${path.slice(1)}">
    <meta name="octolytics-dimension-repository_id" content="321">
    <meta name="description" content="A bounded platform description">
    <meta name="user-login" content="octo-user">
  `;
  document.body.innerHTML = `<main><form action="https://github.com${action}" method="post"><button type="button" aria-label="${label}">${label}</button></form></main>`;
}

function showRepositoryHeader() {
  showRepository();
  document.querySelector('link[rel="canonical"]')?.remove();
  document.body.innerHTML = `
    <main><ul data-testid="repo-header-actions"><li><div>
      <button type="button" data-testid="star-button" aria-label="Unstar octo/widgets">Starred23.4k (23.4k)</button>
    </div></li></ul></main>
  `;
  const button = document.querySelector('button');
  if (!button) throw new Error('Missing repository Star control');
  return button;
}

describe('GitHub page recognition', () => {
  beforeEach(() => {
    document.head.innerHTML = '';
    document.body.innerHTML = '';
  });

  it('recognizes a canonically corroborated repository with visible confirmed Star status', () => {
    showRepository();
    expect(
      inspectGithubPage(document, 'https://github.com/octo/widgets'),
    ).toEqual({
      kind: 'starred',
      target: document.querySelector('form'),
      url: 'https://github.com/octo/widgets',
      owner: 'octo',
      name: 'widgets',
      stableId: '321',
      platformDescription: 'A bounded platform description',
      viewerLogin: 'octo-user',
    });
  });

  it('recognizes the current form-free GitHub repository-header Star control', () => {
    showRepositoryHeader();
    expect(
      inspectGithubPage(document, 'https://github.com/octo/widgets'),
    ).toMatchObject({
      kind: 'starred',
      target: document.querySelector(
        '[data-testid="repo-header-actions"] > li',
      ),
      url: 'https://github.com/octo/widgets',
      stableId: '321',
      viewerLogin: 'octo-user',
    });
  });

  it.each(['tree/main', 'blob/main/README.md', 'issues', 'pull/1'])(
    'keeps repository metadata silent on the %s subpage',
    (path) => {
      showRepositoryHeader();
      expect(
        inspectPlatformPage(
          document,
          `https://github.com/octo/widgets/${path}`,
        ),
      ).toEqual({
        kind: 'unsupported',
        entries: [],
      });
    },
  );

  it('waits for an enabled platform state rather than treating a React Star click as success', () => {
    const button = showRepositoryHeader();
    button.setAttribute('aria-label', 'Star octo/widgets');
    button.textContent = 'Star';
    button.click();
    expect(
      inspectGithubPage(document, 'https://github.com/octo/widgets').kind,
    ).toBe('not-starred');
    button.disabled = true;
    button.setAttribute('aria-label', 'Unstar octo/widgets');
    button.textContent = 'Starred';
    expect(
      inspectGithubPage(document, 'https://github.com/octo/widgets').kind,
    ).toBe('unrecognized');
    button.disabled = false;
    expect(
      inspectGithubPage(document, 'https://github.com/octo/widgets').kind,
    ).toBe('starred');
    button.setAttribute('aria-label', 'Star octo/widgets');
    button.textContent = 'Star';
    expect(
      inspectGithubPage(document, 'https://github.com/octo/widgets').kind,
    ).toBe('not-starred');
  });

  it('rejects modern Star controls that are hidden, name another repository or sit outside the repository header', () => {
    let button = showRepositoryHeader();
    button.closest('ul')?.setAttribute('hidden', '');
    expect(
      inspectGithubPage(document, 'https://github.com/octo/widgets').kind,
    ).toBe('unrecognized');
    button = showRepositoryHeader();
    button.setAttribute('aria-label', 'Unstar other/widgets');
    expect(
      inspectGithubPage(document, 'https://github.com/octo/widgets').kind,
    ).toBe('unrecognized');
    button = showRepositoryHeader();
    document.body.append(button);
    expect(
      inspectGithubPage(document, 'https://github.com/octo/widgets').kind,
    ).toBe('unrecognized');
  });

  it('rejects contradictory legacy and modern Star states', () => {
    showRepositoryHeader();
    const legacy = document.createElement('form');
    legacy.action = 'https://github.com/octo/widgets/star';
    legacy.innerHTML = '<button type="submit">Star</button>';
    document.body.append(legacy);
    expect(
      inspectGithubPage(document, 'https://github.com/octo/widgets').kind,
    ).toBe('unrecognized');
  });

  it('recognizes the native visible Star action as not starred and leaves it untouched', () => {
    showRepository('/octo/widgets', '/octo/widgets/star', 'Star');
    const control = document.querySelector('button');
    const before = control?.outerHTML;
    expect(
      inspectGithubPage(document, 'https://github.com/octo/widgets').kind,
    ).toBe('not-starred');
    expect(control?.outerHTML).toBe(before);
  });

  it('rejects canonical identity mismatch and unknown platform state', () => {
    showRepository('/other/widgets');
    expect(
      inspectGithubPage(document, 'https://github.com/octo/widgets').kind,
    ).toBe('unrecognized');
    showRepository('/octo/widgets', '/octo/widgets/other', 'More');
    expect(
      inspectGithubPage(document, 'https://github.com/octo/widgets').kind,
    ).toBe('unrecognized');
  });

  it('follows repository identity changes and never guesses a viewer login', () => {
    showRepository();
    expect(
      inspectGithubPage(document, 'https://github.com/octo/widgets').kind,
    ).toBe('starred');
    showRepository(
      '/new-owner/renamed',
      '/new-owner/renamed/unstar',
      'Unstar this repository',
    );
    document.querySelector('meta[name="user-login"]')?.remove();
    expect(
      inspectGithubPage(document, 'https://github.com/new-owner/renamed'),
    ).toMatchObject({
      kind: 'starred',
      url: 'https://github.com/new-owner/renamed',
      viewerLogin: null,
    });
  });

  it('recognizes repository metadata without a canonical link and rejects hidden or unrelated controls', () => {
    showRepository();
    document.querySelector('link[rel="canonical"]')?.remove();
    expect(
      inspectGithubPage(document, 'https://github.com/octo/widgets').kind,
    ).toBe('starred');
    document.querySelector('form')?.setAttribute('hidden', '');
    expect(
      inspectGithubPage(document, 'https://github.com/octo/widgets').kind,
    ).toBe('unrecognized');
    showRepository(
      '/octo/widgets',
      '/other/widgets/unstar',
      'Unstar this repository',
    );
    expect(
      inspectGithubPage(document, 'https://github.com/octo/widgets').kind,
    ).toBe('unrecognized');
  });

  it('changes recognition only when the platform updates its visible Star action', () => {
    showRepository('/octo/widgets', '/octo/widgets/star', 'Star');
    document.querySelector('button')?.click();
    expect(
      inspectGithubPage(document, 'https://github.com/octo/widgets').kind,
    ).toBe('not-starred');
    showRepository();
    expect(
      inspectGithubPage(document, 'https://github.com/octo/widgets').kind,
    ).toBe('starred');
    showRepository('/octo/widgets', '/octo/widgets/star', 'Star');
    expect(
      inspectGithubPage(document, 'https://github.com/octo/widgets').kind,
    ).toBe('not-starred');
  });

  it('bounds description metadata and ignores owner identity as viewer identity', () => {
    showRepository();
    document.querySelector('meta[name="user-login"]')?.remove();
    const ownerMeta = document.createElement('meta');
    ownerMeta.name = 'octolytics-dimension-user_login';
    ownerMeta.content = 'repository-owner';
    document.head.append(ownerMeta);
    const description = document.querySelector<HTMLMetaElement>(
      'meta[name="description"]',
    );
    if (description) description.content = 'x'.repeat(5000);
    expect(
      inspectGithubPage(document, 'https://github.com/octo/widgets'),
    ).toMatchObject({
      kind: 'starred',
      viewerLogin: null,
      platformDescription: 'x'.repeat(4000),
    });
  });

  it('does not accept a non-HTTPS or non-GitHub page', () => {
    showRepository();
    expect(
      inspectGithubPage(document, 'http://github.com/octo/widgets').kind,
    ).toBe('unsupported');
    expect(
      inspectGithubPage(document, 'https://example.com/octo/widgets').kind,
    ).toBe('unsupported');
  });
});

function giteeRepository(starred = true) {
  document.head.innerHTML = `<link rel="canonical" href="https://gitee.com/octo/widgets"><meta property="og:url" content="https://gitee.com/octo/widgets"><meta property="og:description" content="Gitee description">`;
  document.body.innerHTML = `<main><span class="ui basic buttons star-container ${starred ? 'stared' : ''}"><a class="ui button star" data-remote="true" data-method="post" href="/octo/widgets/star">Star</a><a class="ui button action-social-count" href="/octo/widgets/stargazers">12</a></span></main>`;
}

function githubRow(owner: string, starred = true) {
  return `<div class="col-12"><h3><a href="/${owner}/widgets">${owner}/widgets</a></h3><p itemprop="description">${owner} description</p><div class="js-starring-container"><form action="/${owner}/widgets/${starred ? 'unstar' : 'star'}" method="post"><button>${starred ? 'Unstar' : 'Star'}</button></form></div><relative-time datetime="2026-10-01T00:00:00Z">Updated yesterday</relative-time></div>`;
}

function giteeRow(owner: string, starred = true) {
  return `<div class="star-watch-container list-warpper"><h4><span class="star-button ${starred ? 'star' : ''}"><a class="ui basic button" data-remote="true" data-method="post" href="/${owner}/widgets/star"><i class="icon-star"></i><span class="num">12</span></a></span><span class="pro-name"><a class="repository" href="/${owner}/widgets">widgets</a></span></h4><p class="description">${owner} description</p><span class="create-time">最近更新: <time datetime="2026-10-01T00:00:00Z">yesterday</time></span></div>`;
}

describe('dual-platform page authorization', () => {
  it.each([
    'https://github.com/stars/octo',
    'https://github.com/octo?tab=stars',
    'https://github.com/stars/octo?q=language%3Atypescript',
    'https://gitee.com/octo/starred?sort=stars.created_at+desc',
    'https://gitee.com/octo/stared_projects?page=2',
  ])('authorizes only a recognized list route: %s', (url) => {
    expect(isStarListUrl(url)).toBe(true);
  });

  it.each([
    'https://github.com/octo/widgets',
    'https://github.com/octo/stars/',
    'https://github.com/octo?tab=repositories',
    'https://github.com/octo?tab=stars&tab=repositories',
    'https://github.com/stars/octo/collection',
    'https://github.com/octo/widgets/stars',
    'https://gitee.com/octo/stars',
    'https://gitee.com/octo?tab=stars',
    'https://gitee.com/octo/widgets/starred',
    'https://gitee.com//octo/starred',
    'https://evil.example/octo/starred',
    'http://github.com/stars/octo',
    'https://github.com:444/stars/octo',
    'https://user@github.com/stars/octo',
    'not a URL',
  ])('rejects other pages as list authorization: %s', (url) => {
    expect(isStarListUrl(url)).toBe(false);
  });

  it('keeps official platform origins separate', () => {
    expect(platformForPage('https://github.com/octo/widgets')).toBe('github');
    expect(platformForPage('https://gitee.com/octo/widgets')).toBe('gitee');
    expect(
      platformForPage('https://github.com.evil.example/octo/widgets'),
    ).toBeNull();
  });
});

describe('repository names that resemble list routes', () => {
  it('recognizes a confirmed GitHub repository named stars', () => {
    showRepository('/octo/stars', '/octo/stars/unstar');
    expect(
      inspectPlatformPage(document, 'https://github.com/octo/stars'),
    ).toMatchObject({
      kind: 'repository',
      entries: [
        {
          observation: { url: 'https://github.com/octo/stars', starred: true },
        },
      ],
    });
  });

  it('recognizes repositories named stars inside a genuine GitHub Star list', () => {
    document.head.innerHTML =
      '<meta name="user-login" content="actual-viewer">';
    document.body.innerHTML = githubRow('octo').replaceAll('widgets', 'stars');
    expect(
      inspectPlatformPage(document, 'https://github.com/stars/actual-viewer')
        .entries[0]?.observation,
    ).toMatchObject({ url: 'https://github.com/octo/stars', starred: true });
  });

  it('prefers corroborated Gitee repository identity over an ambiguous list-shaped path', () => {
    giteeRepository();
    document.head.innerHTML = document.head.innerHTML.replaceAll(
      'widgets',
      'starred',
    );
    document.body.innerHTML = document.body.innerHTML.replaceAll(
      'widgets',
      'starred',
    );
    expect(
      inspectPlatformPage(document, 'https://gitee.com/octo/starred'),
    ).toMatchObject({
      kind: 'repository',
      entries: [
        {
          observation: { url: 'https://gitee.com/octo/starred', starred: true },
        },
      ],
    });
  });
});

describe('Gitee repository native state', () => {
  beforeEach(() => giteeRepository());
  const inspect = () =>
    inspectPlatformPage(document, 'https://gitee.com/octo/widgets');

  it('recognizes an already starred repository without inventing a login or Star time', () => {
    document.head.insertAdjacentHTML(
      'beforeend',
      '<meta name="user-login" content="same-name">',
    );
    document.body.insertAdjacentHTML(
      'beforeend',
      '<script>gon.current_user = {login: "same-name"}</script>',
    );
    expect(inspect().entries[0]?.observation).toEqual({
      url: 'https://gitee.com/octo/widgets',
      stableId: null,
      platformDescription: 'Gitee description',
      viewerLogin: null,
      starred: true,
      starredAt: null,
    });
  });

  it('observes new Stars and confirmed unstar only after native success updates', () => {
    giteeRepository(false);
    const native = document.querySelector('.star-container');
    const action = document.querySelector<HTMLAnchorElement>('a.star');
    const click = vi.fn((event: Event) => event.preventDefault());
    action?.addEventListener('click', click);
    action?.click();
    expect(click).toHaveBeenCalledOnce();
    expect(inspect().entries[0]?.observation.starred).toBe(false);
    native?.classList.add('stared', 'loading');
    expect(inspect().entries).toEqual([]);
    native?.classList.remove('loading');
    expect(inspect().entries[0]?.observation.starred).toBe(true);
    native?.classList.remove('stared');
    expect(inspect().entries[0]?.observation.starred).toBe(false);
    native?.remove();
    expect(inspect().entries).toEqual([]);
  });

  it.each(['hidden', 'disabled', 'aria-disabled', 'aria-busy'])(
    'ignores unavailable controls: %s',
    (attribute) => {
      document
        .querySelector('a.star')
        ?.setAttribute(attribute, attribute.startsWith('aria-') ? 'true' : '');
      expect(inspect().entries).toEqual([]);
    },
  );

  it('rejects hidden ancestors, contradictory controls, action and canonical mismatches', () => {
    document.querySelector('main')?.setAttribute('style', 'display:none');
    expect(inspect().entries).toEqual([]);
    giteeRepository();
    const container = document.querySelector('.star-container');
    const opposite = container?.cloneNode(true) as HTMLElement;
    opposite.classList.remove('stared');
    document.body.append(opposite);
    expect(inspect().entries).toEqual([]);
    giteeRepository();
    document
      .querySelector('a.star')
      ?.setAttribute('href', '/other/widgets/star');
    expect(inspect().entries).toEqual([]);
    giteeRepository();
    document
      .querySelector('link')
      ?.setAttribute('href', 'https://gitee.com/other/widgets');
    expect(inspect().entries).toEqual([]);
    giteeRepository();
    document
      .querySelector('a.action-social-count')
      ?.setAttribute('href', '/other/widgets/stargazers');
    expect(inspect().entries).toEqual([]);
  });

  it('does not interpret the real logged-out login link as unstarred or a confirmed Star', () => {
    document.querySelector('a.star')?.setAttribute('href', '/login');
    document.querySelector('a.star')?.removeAttribute('data-remote');
    expect(inspect().entries).toEqual([]);
    document.body.innerHTML = '<a href="/octo/widgets">widgets</a>';
    expect(inspect().entries).toEqual([]);
  });
});

describe.each(['github', 'gitee'] as const)(
  '%s native Star lists',
  (platform) => {
    const listUrl =
      platform === 'github'
        ? 'https://github.com/list-owner?tab=stars'
        : 'https://gitee.com/list-owner/starred';
    const row = platform === 'github' ? githubRow : giteeRow;
    const inspect = () => inspectPlatformPage(document, listUrl);
    function showRows(markup: string) {
      document.head.innerHTML =
        '<meta name="user-login" content="actual-viewer">';
      document.body.innerHTML =
        platform === 'github'
          ? markup
          : `<div class="git-user-projects-ulist">${markup}</div>`;
    }

    it('isolates row identities, state and metadata without treating list owner as viewer', () => {
      showRows(row('first') + row('second', false));
      const entries = inspect().entries;
      expect(entries.map((entry) => entry.observation)).toEqual([
        {
          url: `https://${platform}.com/first/widgets`,
          stableId: null,
          viewerLogin: platform === 'github' ? 'actual-viewer' : null,
          platformDescription: 'first description',
          starred: true,
          starredAt: null,
        },
        {
          url: `https://${platform}.com/second/widgets`,
          stableId: null,
          viewerLogin: platform === 'github' ? 'actual-viewer' : null,
          platformDescription: 'second description',
          starred: false,
          starredAt: null,
        },
      ]);
      expect(entries[0]?.target).not.toBe(entries[1]?.target);
      document.querySelector('meta')?.remove();
      expect(
        inspect().entries.every(
          (entry) => entry.observation.viewerLogin === null,
        ),
      ).toBe(true);
    });

    if (platform === 'gitee') {
      it('keeps differently cased repository URLs and their Star states distinct', () => {
        showRows(giteeRow('Owner') + giteeRow('owner', false));
        expect(
          inspect().entries.map(({ observation }) => [
            observation.url,
            observation.starred,
          ]),
        ).toEqual([
          ['https://gitee.com/Owner/widgets', true],
          ['https://gitee.com/owner/widgets', false],
        ]);
        showRows(giteeRow('Owner'));
        document
          .querySelector('.star-button a')
          ?.setAttribute('href', '/owner/widgets/star');
        expect(inspect().entries).toEqual([]);
      });
    }

    it('follows dynamic replacement and disappearance without producing false observations', () => {
      showRows(row('first'));
      expect(inspect().entries[0]?.observation.starred).toBe(true);
      showRows(row('first', false));
      expect(inspect().entries[0]?.observation.starred).toBe(false);
      document
        .querySelector('button, .star-button a')
        ?.setAttribute('aria-busy', 'true');
      expect(inspect().entries).toEqual([]);
      showRows('');
      expect(inspect()).toEqual({ kind: 'list', entries: [] });
      showRows(row('replacement'));
      expect(inspect().entries[0]?.observation.url).toContain(
        '/replacement/widgets',
      );
    });

    it('rejects row/control identity mismatch and contradictory duplicate states', () => {
      showRows(row('first'));
      const control = document.querySelector('form, .star-button a');
      control?.setAttribute(
        platform === 'github' ? 'action' : 'href',
        '/other/widgets/star',
      );
      expect(inspect().entries).toEqual([]);
      showRows(row('first') + row('first', false));
      expect(inspect().entries).toEqual([]);
      showRows(row('first') + row('first'));
      expect(inspect().entries).toHaveLength(2);
    });

    it('does not infer explicit Star time from Updated times, sorting or invented attributes', () => {
      showRows(row('first'));
      document
        .querySelector('time, relative-time')
        ?.setAttribute('data-starred-at', '2026-10-01T00:00:00Z');
      const sorted = new URL(listUrl);
      sorted.searchParams.set('sort', 'stars.created_at desc');
      expect(
        inspectPlatformPage(document, sorted.href).entries[0]?.observation
          .starredAt,
      ).toBeNull();
    });
  },
);

describe('content bridge lifecycle', () => {
  type Listener = (
    message: unknown,
    sender: chrome.runtime.MessageSender,
    sendResponse: (value?: unknown) => void,
  ) => boolean | void;
  const listeners = new Set<Listener>();
  let access = true;
  let locale: 'en' | 'zh-CN' = 'en';
  let theme: 'light' | 'dark' = 'light';
  let unavailable = false;
  let observeGate: Promise<void> | null = null;
  let observedStates: boolean[] = [];
  const runtime = {
    id: 'page-bridge-test',
    getURL: (path: string) => `chrome-extension://page-bridge-test/${path}`,
    sendMessage: vi.fn(
      async (message: { type: string; observation?: { starred: boolean } }) => {
        if (unavailable || !runtime.id)
          throw new Error('Extension context invalidated');
        if (message.type === 'page-access')
          return { ok: true, value: { enabled: access } };
        if (message.type === 'page-preferences')
          return {
            ok: true,
            value: {
              locale,
              theme,
              pageEnhancements: { github: access, gitee: access },
            },
          };
        if (message.type === 'observe' && message.observation) {
          observedStates.push(message.observation.starred);
          if (observeGate) await observeGate;
          return {
            ok: true,
            value: {
              projectId: message.observation.starred ? 'project-id' : null,
            },
          };
        }
        return { ok: true, value: null };
      },
    ),
    onMessage: {
      addListener: (listener: Listener) => {
        listeners.add(listener);
      },
      removeListener: (listener: Listener) => {
        listeners.delete(listener);
      },
    },
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetModules();
    runtime.id = 'page-bridge-test';
    runtime.sendMessage.mockClear();
    listeners.clear();
    access = true;
    locale = 'en';
    theme = 'light';
    unavailable = false;
    observeGate = null;
    observedStates = [];
    vi.stubGlobal('chrome', { runtime });
    vi.stubGlobal('location', {
      href: 'https://github.com/list-owner?tab=stars',
      origin: 'https://github.com',
    });
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    document.head.innerHTML =
      '<meta name="user-login" content="actual-viewer">';
    document.body.innerHTML = githubRow('first');
  });

  afterEach(async () => {
    runtime.id = '';
    window.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(0);
    vi.clearAllTimers();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  async function start() {
    // Installation runs at import time and must see this test's isolated globals.
    await import('../src/entrypoints/content');
    await vi.advanceTimersByTimeAsync(150);
  }

  function rowButtons() {
    return [
      ...document.querySelectorAll<HTMLElement>('[data-star-manager-entry]'),
    ]
      .map((entry) => entry.shadowRoot?.querySelector('button'))
      .filter((button): button is HTMLButtonElement => Boolean(button));
  }

  function broadcast(message: unknown) {
    for (const listener of listeners) listener(message, {}, () => undefined);
  }

  it('waits for access and prevents duplicate installations, duplicate observations and duplicate row buttons', async () => {
    access = false;
    await start();
    expect(rowButtons()).toHaveLength(0);
    expect(observedStates).toEqual([]);
    access = true;
    broadcast({ type: 'star-manager:page-access', enabled: true });
    await vi.advanceTimersByTimeAsync(150);
    expect(rowButtons()).toHaveLength(1);
    document.body.innerHTML = githubRow('first') + githubRow('first');
    await vi.advanceTimersByTimeAsync(250);
    expect(rowButtons()).toHaveLength(2);
    expect(observedStates).toEqual([true]);
    vi.resetModules();
    // Exercise executing the bundled entrypoint twice in one isolated world.
    await import('../src/entrypoints/content');
    expect(listeners.size).toBe(1);
  });

  it('does not write false for disappearing or loading rows, but submits an explicit native unstar once', async () => {
    await start();
    document.body.innerHTML = '';
    await vi.advanceTimersByTimeAsync(150);
    expect(observedStates).toEqual([true]);
    document.body.innerHTML = githubRow('first');
    document.querySelector('button')?.setAttribute('disabled', '');
    await vi.advanceTimersByTimeAsync(150);
    expect(rowButtons()).toHaveLength(0);
    expect(observedStates).toEqual([true]);
    document.body.innerHTML = githubRow('first', false);
    await vi.advanceTimersByTimeAsync(250);
    expect(observedStates).toEqual([true, false]);
    document.body.innerHTML = githubRow('first', false);
    await vi.advanceTimersByTimeAsync(150);
    expect(observedStates).toEqual([true, false]);
    document.body.innerHTML = githubRow('first');
    await vi.advanceTimersByTimeAsync(250);
    expect(observedStates).toEqual([true, false, true]);
    expect(rowButtons()).toHaveLength(1);
  });

  it('orders in-flight cancellation and re-Star without rendering stale responses', async () => {
    let release: (() => void) | undefined;
    observeGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await start();
    document.body.innerHTML = githubRow('first', false);
    await vi.advanceTimersByTimeAsync(150);
    expect(rowButtons()).toHaveLength(0);
    const previousGate = observeGate;
    observeGate = null;
    release?.();
    await previousGate;
    await vi.advanceTimersByTimeAsync(150);
    expect(observedStates).toEqual([true, false]);
    expect(rowButtons()).toHaveLength(0);
    document.body.innerHTML = githubRow('first');
    await vi.advanceTimersByTimeAsync(250);
    expect(observedStates).toEqual([true, false, true]);
    expect(rowButtons()).toHaveLength(1);
  });

  it('restarts safely when an older unstar response arrives after disable and re-enable', async () => {
    await start();
    let release: (() => void) | undefined;
    observeGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    document.body.innerHTML = githubRow('first', false);
    await vi.advanceTimersByTimeAsync(150);
    expect(observedStates).toEqual([true, false]);
    access = false;
    broadcast({ type: 'star-manager:page-access', enabled: false });
    document.body.innerHTML = githubRow('first');
    access = true;
    broadcast({ type: 'star-manager:page-access', enabled: true });
    await vi.advanceTimersByTimeAsync(150);
    expect(rowButtons()).toHaveLength(0);
    observeGate = null;
    release?.();
    await vi.advanceTimersByTimeAsync(350);
    expect(observedStates).toEqual([true, false, true]);
    expect(rowButtons()).toHaveLength(1);
  });

  it('removes entries and editor when disabled, then re-enables once and refreshes all labels and themes', async () => {
    document.body.innerHTML = githubRow('first') + githubRow('second');
    await start();
    rowButtons()[0]?.click();
    const host = document.querySelector<HTMLElement>(
      '[data-star-manager-host]',
    );
    const frame = host?.shadowRoot?.querySelector('iframe');
    expect(frame?.src).toContain('parentOrigin=https%3A%2F%2Fgithub.com');
    access = false;
    broadcast({ type: 'star-manager:page-access', enabled: false });
    expect(document.querySelector('[data-star-manager-host]')).toBeNull();
    expect(rowButtons()).toHaveLength(0);
    const count = observedStates.length;
    document.body.innerHTML = githubRow('third');
    await vi.advanceTimersByTimeAsync(150);
    expect(observedStates).toHaveLength(count);
    access = true;
    broadcast({ type: 'star-manager:page-access', enabled: true });
    await vi.advanceTimersByTimeAsync(250);
    expect(rowButtons()).toHaveLength(1);
    locale = 'zh-CN';
    theme = 'dark';
    broadcast({ type: 'star-manager:changed' });
    await vi.advanceTimersByTimeAsync(150);
    expect(rowButtons()[0]?.textContent).toBe('备注');
    expect(
      document.querySelector<HTMLElement>('[data-star-manager-entry]')?.dataset
        .theme,
    ).toBe('dark');
  });

  it('never returns a list item as PAGE_CONTEXT, and responds safely while disabled', async () => {
    await start();
    let response: unknown;
    const listener = [...listeners][0];
    listener?.({ type: 'star-manager:page-context' }, {}, (value) => {
      response = value;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(response).toEqual({ projectId: null, reason: 'unrecognized' });
    broadcast({ type: 'star-manager:page-access', enabled: false });
    listener?.({ type: 'star-manager:page-context' }, {}, (value) => {
      response = value;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(response).toEqual({ projectId: null, reason: 'unsupported' });
  });

  it('cleans stale UI when heartbeat messaging fails and releases listeners on runtime invalidation', async () => {
    await start();
    unavailable = true;
    await vi.advanceTimersByTimeAsync(15000);
    expect(rowButtons()).toHaveLength(0);
    expect(document.querySelector('[data-star-manager-host]')).toBeNull();
    runtime.id = '';
    window.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(0);
    expect(listeners.size).toBe(0);
  });
});
