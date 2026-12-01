import { describe, expect, it } from 'vitest';
import type { StarProject } from '../src/application/types';
import {
  projectScopeLabel,
  recentStarredProjects,
} from '../src/ui/recent-projects';

function project(
  id: string,
  starState: StarProject['starState'],
  starredAt: string | null,
): StarProject {
  return {
    id,
    scope: { kind: 'unclaimed', id: 'smoke' },
    repository: {
      platform: 'github',
      url: `https://github.com/smoke/${id}`,
      owner: 'smoke',
      name: id,
      stableId: null,
      platformDescription: null,
      topics: null,
      updatedAt: null,
    },
    starState,
    starredAt,
    record: {
      note: '',
      explanation: '',
      tags: [],
      revision: 0,
      updatedAt: '2026-01-01T00:00:00Z',
    },
  };
}

describe('compact project lists', () => {
  it('includes API-confirmed dated Stars and excludes unknown or cancelled ones', () => {
    const projects = [
      project('api', 'api-confirmed', '2026-02-01T00:00:00Z'),
      project('page', 'page-confirmed', '2025-02-01T00:00:00Z'),
      project('unconfirmed', 'unconfirmed', '2027-02-01T00:00:00Z'),
      project('cancelled', 'not-starred', '2028-02-01T00:00:00Z'),
      project('missing-time', 'api-confirmed', null),
      project('invalid-time', 'page-confirmed', 'not-a-date'),
    ];

    expect(recentStarredProjects(projects).map(({ id }) => id)).toEqual([
      'api',
      'page',
    ]);
  });

  it('identifies connected account scopes in recent project labels', () => {
    const labels = {
      pendingAccount: 'Pending',
      platformAccount: 'Account',
      unclaimed: 'Unclaimed',
    };

    expect(
      projectScopeLabel(
        { kind: 'platform-account', accountId: 'account-1', login: 'alice' },
        labels,
      ),
    ).toBe('Account · alice');
    expect(
      projectScopeLabel({ kind: 'pending-account', login: 'alice' }, labels),
    ).toBe('Pending · alice');
    expect(
      projectScopeLabel({ kind: 'unclaimed', id: 'scope-1' }, labels),
    ).toBe('Unclaimed');
  });
});
