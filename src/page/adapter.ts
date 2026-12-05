import type { PageObservation, Platform } from '../application/types';

export type GithubPageState =
  | {
      kind: 'starred' | 'not-starred';
      target: HTMLElement;
      url: string;
      owner: string;
      name: string;
      stableId: string | null;
      platformDescription: string | null;
      viewerLogin: string | null;
    }
  | { kind: 'unrecognized' }
  | { kind: 'unsupported' };

const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const REPOSITORY_NAME = /^[A-Za-z0-9._-]{1,100}$/;
const REPOSITORY_ID_META = [
  'octolytics-dimension-repository_id',
  'github:repository_id',
];
const DESCRIPTION_META = ['description', 'og:description'];

function pathParts(url: URL): [string, string] | null {
  const parts = url.pathname.split('/').filter(Boolean);
  const [owner, name] = parts;
  if (
    parts.length !== 2 ||
    !owner ||
    !name ||
    !LOGIN.test(owner) ||
    !REPOSITORY_NAME.test(name) ||
    name === '.' ||
    name === '..'
  )
    return null;
  return [owner, name];
}

function canonicalRepository(document: Document): [string, string] | null {
  const link = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!link?.href) return null;
  try {
    const canonical = new URL(link.href);
    if (
      canonical.protocol !== 'https:' ||
      canonical.hostname !== 'github.com' ||
      canonical.port
    )
      return null;
    return pathParts(canonical);
  } catch {
    return null;
  }
}

function readDescription(document: Document): string | null {
  for (const name of DESCRIPTION_META) {
    const value = document
      .querySelector<HTMLMetaElement>(
        `meta[name="${name}"], meta[property="${name}"]`,
      )
      ?.content.trim();
    if (value) return value.slice(0, 4000);
  }
  return null;
}

function visible(element: HTMLElement): boolean {
  for (
    let current: HTMLElement | null = element;
    current;
    current = current.parentElement
  ) {
    if (current.hidden || current.getAttribute('aria-hidden') === 'true')
      return false;
  }
  if (typeof element.checkVisibility === 'function')
    return element.checkVisibility({
      checkOpacity: true,
      checkVisibilityCSS: true,
    });
  for (
    let current: HTMLElement | null = element;
    current;
    current = current.parentElement
  ) {
    const style = current.ownerDocument.defaultView?.getComputedStyle(current);
    if (
      style &&
      (style.display === 'none' ||
        style.visibility === 'hidden' ||
        style.visibility === 'collapse' ||
        style.opacity === '0')
    )
      return false;
  }
  return true;
}

type StarControl = { target: HTMLElement; starred: boolean };

function githubStarControl(
  document: Document | HTMLElement,
  parts: [string, string],
  list = false,
): StarControl | null {
  let starred: HTMLElement | undefined;
  let notStarred: HTMLElement | undefined;
  const repositoryLabel = `${parts[0]}/${parts[1]}`.toLowerCase();
  for (const button of document.querySelectorAll<HTMLButtonElement>(
    list
      ? 'button[data-testid="star-button"]'
      : '[data-testid="repo-header-actions"] button[data-testid="star-button"]',
  )) {
    if (!enabled(button)) continue;
    const label = button.getAttribute('aria-label')?.trim().toLowerCase();
    const target =
      button.closest<HTMLElement>('[data-testid="repo-header-actions"] > *') ??
      button;
    if (label === `unstar ${repositoryLabel}`) starred ??= target;
    if (label === `star ${repositoryLabel}`) notStarred ??= target;
  }
  for (const form of document.querySelectorAll<HTMLFormElement>(
    'form[action]',
  )) {
    if (!visible(form)) continue;
    let action: URL;
    try {
      action = new URL(form.getAttribute('action') ?? '', 'https://github.com');
    } catch {
      continue;
    }
    const expectedPrefix = `/${parts[0]}/${parts[1]}/`;
    if (
      action.origin !== 'https://github.com' ||
      !action.pathname.toLowerCase().startsWith(expectedPrefix.toLowerCase())
    )
      continue;
    const actionSuffix = action.pathname
      .slice(expectedPrefix.length)
      .replace(/\/$/, '')
      .toLowerCase();
    if (actionSuffix !== 'star' && actionSuffix !== 'unstar') continue;
    const button = form.querySelector<HTMLElement>(
      'button, input[type="submit"]',
    );
    if (!button || !enabled(button)) continue;
    const label =
      `${button.getAttribute('aria-label') ?? ''} ${button.textContent ?? ''} ${(button as HTMLInputElement).value ?? ''}`
        .trim()
        .toLowerCase();
    const isUnstar =
      /\bunstar(?:red)?\b/.test(label) && actionSuffix === 'unstar';
    const isStar =
      /(?:^|\s)star(?:\s|$)/.test(label) && actionSuffix === 'star';
    const target =
      form.closest<HTMLElement>('.pagehead-actions > li') ??
      form.closest<HTMLElement>('.js-starring-container') ??
      form;
    if (isUnstar) starred ??= target;
    if (isStar) notStarred ??= target;
  }
  if (starred && !notStarred) return { target: starred, starred: true };
  if (notStarred && !starred) return { target: notStarred, starred: false };
  return null;
}

/** Reads bounded repository metadata and the platform's visible native Star action, never clicks. */
export function inspectGithubPage(
  document: Document,
  href: string,
): GithubPageState {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return { kind: 'unsupported' };
  }
  if (
    url.protocol !== 'https:' ||
    url.hostname !== 'github.com' ||
    url.port ||
    url.username ||
    url.password
  )
    return { kind: 'unsupported' };
  const parts = pathParts(url);
  if (!parts) return { kind: 'unsupported' };
  const repositoryNwo = document
    .querySelector<HTMLMetaElement>(
      'meta[name="octolytics-dimension-repository_nwo"]',
    )
    ?.content.trim();
  const canonical = canonicalRepository(document);
  const expectedNwo = `${parts[0]}/${parts[1]}`.toLowerCase();
  if (repositoryNwo && repositoryNwo.toLowerCase() !== expectedNwo)
    return { kind: 'unrecognized' };
  if (document.querySelector('link[rel="canonical"]') && !canonical)
    return { kind: 'unrecognized' };
  if (
    canonical &&
    `${canonical[0]}/${canonical[1]}`.toLowerCase() !== expectedNwo
  )
    return { kind: 'unrecognized' };
  if (!repositoryNwo && !canonical) return { kind: 'unrecognized' };

  const idMeta = REPOSITORY_ID_META.map((name) =>
    document
      .querySelector<HTMLMetaElement>(`meta[name="${name}"]`)
      ?.content.trim(),
  ).find(Boolean);
  const stableId = idMeta && /^[1-9]\d{0,29}$/.test(idMeta) ? idMeta : null;
  const control = githubStarControl(document, parts);
  if (!control) return { kind: 'unrecognized' };

  const loginContent =
    document
      .querySelector<HTMLMetaElement>('meta[name="user-login"]')
      ?.content.trim() ?? '';
  return {
    kind: control.starred ? 'starred' : 'not-starred',
    target: control.target,
    url: `https://github.com/${parts[0]}/${parts[1]}`,
    owner: parts[0],
    name: parts[1],
    stableId,
    platformDescription: readDescription(document),
    viewerLogin: LOGIN.test(loginContent) ? loginContent : null,
  };
}

export function platformForPage(href: string): Platform | null {
  try {
    const url = new URL(href);
    if (url.protocol !== 'https:' || url.port || url.username || url.password)
      return null;
    if (url.hostname === 'github.com') return 'github';
    if (url.hostname === 'gitee.com') return 'gitee';
  } catch {
    // Untrusted page URLs are not platform identities.
  }
  return null;
}

const GITEE_LOGIN = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/;

/** Only real Star-list routes, not arbitrary profile tabs or collection paths. */
export function isStarListUrl(href: string): boolean {
  const platform = platformForPage(href);
  if (!platform) return false;
  const url = new URL(href);
  const parts = url.pathname.replace(/\/$/, '').split('/').slice(1);
  if (platform === 'gitee')
    return (
      parts.length === 2 &&
      GITEE_LOGIN.test(parts[0] ?? '') &&
      // Gitee's actual pagination links use stared_projects.
      (parts[1] === 'starred' || parts[1] === 'stared_projects')
    );
  return (
    (parts.length === 2 &&
      parts[0] === 'stars' &&
      LOGIN.test(parts[1] ?? '')) ||
    (parts.length === 1 &&
      LOGIN.test(parts[0] ?? '') &&
      url.searchParams.getAll('tab').length === 1 &&
      url.searchParams.get('tab') === 'stars')
  );
}

export function isGithubRepositoryPath(href: string): boolean {
  return (
    platformForPage(href) === 'github' &&
    !isStarListUrl(href) &&
    pathParts(new URL(href)) !== null
  );
}

function enabled(element: HTMLElement): boolean {
  return (
    visible(element) &&
    !element.closest(
      '[disabled], [aria-disabled="true"], [aria-busy="true"], .loading, .disabled',
    )
  );
}

export interface PageEntry {
  /** Native Star control group on a repository page, or the native Star list row. */
  target: HTMLElement;
  observation: PageObservation;
}

export interface PlatformPage {
  kind: 'repository' | 'list' | 'unrecognized' | 'unsupported';
  entries: PageEntry[];
}

function repositoryUrl(value: string, platform: Platform): URL | null {
  try {
    const url = new URL(value, `https://${platform}.com`);
    if (platformForPage(url.href) !== platform || url.search || url.hash)
      return null;
    const parts = url.pathname.split('/').filter(Boolean);
    const login = platform === 'github' ? LOGIN : GITEE_LOGIN;
    if (
      parts.length !== 2 ||
      !login.test(parts[0] ?? '') ||
      !REPOSITORY_NAME.test(parts[1] ?? '') ||
      parts[1] === '.' ||
      parts[1] === '..' ||
      /\/\//.test(url.pathname)
    )
      return null;
    url.pathname = `/${parts[0]}/${parts[1]}`;
    return url;
  } catch {
    return null;
  }
}

function viewerLogin(document: Document, platform: Platform): string | null {
  // Gitee's observed current-user identity is inline gon JS, not a safe DOM marker.
  if (platform === 'gitee') return null;
  const login = document
    .querySelector<HTMLMetaElement>('meta[name="user-login"]')
    ?.content.trim();
  return login && LOGIN.test(login) ? login : null;
}

function giteeStarControl(
  root: ParentNode,
  url: URL,
  list: boolean,
): StarControl | null {
  const states = new Map<boolean, StarControl>();
  for (const container of root.querySelectorAll<HTMLElement>(
    list ? '.star-button' : '.star-container',
  )) {
    if (!enabled(container)) continue;
    const controls = [
      ...container.querySelectorAll<HTMLAnchorElement>(
        list ? 'a.ui.button[data-remote="true"]' : 'a.ui.button.star',
      ),
    ].filter(enabled);
    if (controls.length !== 1) continue;
    const control = controls[0];
    if (!control) continue;
    let action: URL;
    try {
      action = new URL(control.getAttribute('href') ?? '', url.origin);
    } catch {
      continue;
    }
    if (
      action.origin !== url.origin ||
      action.pathname !== `${url.pathname}/star` ||
      action.search ||
      action.hash
    )
      continue;
    if (!list) {
      const count = container.querySelector<HTMLAnchorElement>(
        'a.action-social-count',
      );
      if (!count) continue;
      try {
        if (
          new URL(count.getAttribute('href') ?? '', url.origin).href !==
          `${url.href}/stargazers`
        )
          continue;
      } catch {
        continue;
      }
    }
    // Native Gitee code changes these classes only after successful Star responses.
    const starred = container.classList.contains(list ? 'star' : 'stared');
    if (!states.has(starred))
      states.set(starred, { target: container, starred });
  }
  return states.size === 1 ? (states.values().next().value ?? null) : null;
}

function giteeRepository(document: Document, url: URL): PageEntry | null {
  const identityNodes = document.querySelectorAll<
    HTMLLinkElement | HTMLMetaElement
  >('link[rel="canonical"], meta[property="og:url"]');
  if (!identityNodes.length) return null;
  for (const node of identityNodes) {
    const identity = repositoryUrl(
      node.getAttribute('href') ?? node.getAttribute('content') ?? '',
      'gitee',
    );
    if (!identity || identity.href !== url.href) return null;
  }
  const control = giteeStarControl(document, url, false);
  if (!control) return null;
  return {
    target: control.target,
    observation: {
      url: url.href,
      stableId: null,
      platformDescription: readDescription(document),
      viewerLogin: null,
      starred: control.starred,
      starredAt: null,
    },
  };
}

/** A list owner's identity never establishes the current viewer or their Star state. */
export function inspectPlatformPage(
  document: Document,
  href: string,
): PlatformPage {
  const platform = platformForPage(href);
  if (!platform) return { kind: 'unsupported', entries: [] };
  const pageUrl = new URL(href);
  pageUrl.search = '';
  pageUrl.hash = '';
  const url = repositoryUrl(pageUrl.href, platform);
  const giteeEntry =
    platform === 'gitee' && url ? giteeRepository(document, url) : null;
  if (giteeEntry) return { kind: 'repository', entries: [giteeEntry] };
  if (isStarListUrl(href)) {
    const entries: PageEntry[] = [];
    const rowSelector =
      platform === 'gitee'
        ? '.git-user-projects-ulist .star-watch-container.list-warpper'
        : '.col-12, .Box-row, li, [data-testid="repository-list-item"]';
    const rows = document.querySelectorAll<HTMLElement>(rowSelector);
    for (const row of rows) {
      if (!visible(row)) continue;
      const links = row.querySelectorAll<HTMLAnchorElement>(
        platform === 'gitee'
          ? '.pro-name a.repository[href]'
          : 'h3 a[href], h2 a[href]',
      );
      const urls = new Map<string, URL>();
      for (const link of links) {
        if (link.closest(rowSelector) !== row) continue;
        const url = repositoryUrl(link.getAttribute('href') ?? '', platform);
        if (url)
          urls.set(
            platform === 'github' ? url.href.toLowerCase() : url.href,
            url,
          );
      }
      if (urls.size !== 1) continue;
      const url = [...urls.values()][0];
      if (!url) continue;
      const parts = url.pathname.slice(1).split('/') as [string, string];
      const control =
        platform === 'github'
          ? githubStarControl(row, parts, true)
          : giteeStarControl(row, url, true);
      if (!control) continue;
      entries.push({
        target: row,
        observation: {
          url: url.href,
          stableId: null,
          platformDescription:
            row
              .querySelector('.description, [itemprop="description"]')
              ?.textContent?.trim()
              .slice(0, 4000) || null,
          viewerLogin: viewerLogin(document, platform),
          starred: control.starred,
          // Repository Updated time is not the viewer's Star time.
          starredAt: null,
        },
      });
    }
    const states = new Map<string, boolean | null>();
    for (const entry of entries) {
      const key =
        platform === 'github'
          ? entry.observation.url.toLowerCase()
          : entry.observation.url;
      if (states.has(key) && states.get(key) !== entry.observation.starred)
        states.set(key, null);
      else if (!states.has(key)) states.set(key, entry.observation.starred);
    }
    return {
      kind: 'list',
      entries: entries.filter(
        (entry) =>
          states.get(
            platform === 'github'
              ? entry.observation.url.toLowerCase()
              : entry.observation.url,
          ) !== null,
      ),
    };
  }
  if (!url) return { kind: 'unsupported', entries: [] };
  if (platform === 'gitee') return { kind: 'unrecognized', entries: [] };
  const page = inspectGithubPage(document, href);
  if (page.kind !== 'starred' && page.kind !== 'not-starred')
    return { kind: 'unrecognized', entries: [] };
  return {
    kind: 'repository',
    entries: [
      {
        target: page.target,
        observation: {
          url: page.url,
          stableId: page.stableId,
          platformDescription: page.platformDescription,
          viewerLogin: page.viewerLogin,
          starred: page.kind === 'starred',
          starredAt: null,
        },
      },
    ],
  };
}
