export type GithubPageState =
  | {
      kind: 'starred';
      url: string;
      owner: string;
      name: string;
      stableId: string | null;
      platformDescription: string | null;
      viewerLogin: string | null;
    }
  | { kind: 'not-starred' }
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
    const style = current.ownerDocument.defaultView?.getComputedStyle(current);
    if (style && (style.display === 'none' || style.visibility === 'hidden'))
      return false;
  }
  return true;
}

function starState(
  document: Document,
  parts: [string, string],
): 'starred' | 'not-starred' | 'unknown' {
  let starred = false;
  let notStarred = false;
  const repositoryLabel = `${parts[0]}/${parts[1]}`.toLowerCase();
  for (const button of document.querySelectorAll<HTMLButtonElement>(
    '[data-testid="repo-header-actions"] button[data-testid="star-button"]',
  )) {
    if (button.disabled || !visible(button)) continue;
    const label = button.getAttribute('aria-label')?.trim().toLowerCase();
    starred ||= label === `unstar ${repositoryLabel}`;
    notStarred ||= label === `star ${repositoryLabel}`;
  }
  for (const form of document.querySelectorAll<HTMLFormElement>(
    'form[action]',
  )) {
    let action: URL;
    try {
      action = new URL(form.action, document.location.href);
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
    if (!button || !visible(button)) continue;
    const label =
      `${button.getAttribute('aria-label') ?? ''} ${button.textContent ?? ''} ${(button as HTMLInputElement).value ?? ''}`
        .trim()
        .toLowerCase();
    const isUnstar =
      /\bunstar(?:red)?\b/.test(label) && actionSuffix === 'unstar';
    const isStar =
      /(?:^|\s)star(?:\s|$)/.test(label) && actionSuffix === 'star';
    starred ||= isUnstar;
    notStarred ||= isStar;
  }
  if (starred === notStarred) return 'unknown';
  return starred ? 'starred' : 'not-starred';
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
  if (!parts) return { kind: 'unrecognized' };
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
  const status = starState(document, parts);
  if (status === 'unknown') return { kind: 'unrecognized' };
  if (status === 'not-starred') return { kind: 'not-starred' };

  const loginContent =
    document
      .querySelector<HTMLMetaElement>('meta[name="user-login"]')
      ?.content.trim() ?? '';
  return {
    kind: 'starred',
    url: `https://github.com/${parts[0]}/${parts[1]}`,
    owner: parts[0],
    name: parts[1],
    stableId,
    platformDescription: readDescription(document),
    viewerLogin: LOGIN.test(loginContent) ? loginContent : null,
  };
}

export function isGithubRepositoryPath(href: string): boolean {
  try {
    const url = new URL(href);
    return (
      url.protocol === 'https:' &&
      url.hostname === 'github.com' &&
      pathParts(url) !== null
    );
  } catch {
    return false;
  }
}
