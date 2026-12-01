import type { ProjectScope, StarProject } from '../application/types';

export function recentStarredProjects(projects: StarProject[]): StarProject[] {
  return projects
    .filter(
      (project) =>
        (project.starState === 'page-confirmed' ||
          project.starState === 'api-confirmed') &&
        project.starredAt !== null &&
        !Number.isNaN(Date.parse(project.starredAt)),
    )
    .sort(
      (a, b) => Date.parse(b.starredAt ?? '') - Date.parse(a.starredAt ?? ''),
    )
    .slice(0, 5);
}

export function projectScopeLabel(
  scope: ProjectScope,
  labels: {
    pendingAccount: string;
    platformAccount: string;
    unclaimed: string;
  },
): string {
  switch (scope.kind) {
    case 'pending-account':
      return `${labels.pendingAccount} · ${scope.login}`;
    case 'platform-account':
      return `${labels.platformAccount} · ${scope.login}`;
    case 'unclaimed':
      return labels.unclaimed;
  }
}
