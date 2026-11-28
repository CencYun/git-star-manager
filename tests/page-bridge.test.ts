// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { inspectGithubPage } from '../src/page/adapter';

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
      url: 'https://github.com/octo/widgets',
      stableId: '321',
      viewerLogin: 'octo-user',
    });
  });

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
