import { z } from 'zod';
import type {
  AppSnapshot,
  AppliedLocalSearchQuery,
  LocalSearchResult,
  LocalSearchSource,
  ProjectScope,
  StarProject,
} from './types';
import { ApplicationError } from './validation';

export const LOCAL_SEARCH_FIELDS = [
  'name',
  'owner',
  'path',
  'platformDescription',
  'topics',
  'note',
  'explanation',
  'tags',
] as const;

export const localSearchConditionsSchema = z.strictObject({
  text: z.string().max(2000).trim().default(''),
  keywordExpansions: z
    .array(z.string().trim().min(1).max(200))
    .max(8)
    .transform((values) => [...new Set(values)])
    .optional(),
  fields: z
    .array(z.enum(LOCAL_SEARCH_FIELDS))
    .min(1)
    .max(8)
    .default([...LOCAL_SEARCH_FIELDS])
    .transform((values) => [...new Set(values)]),
  platform: z.enum(['github', 'gitee']).optional(),
  starState: z
    .enum(['active', 'cancelled', 'unconfirmed', 'all'])
    .default('active'),
  tags: z
    .array(z.string().trim().toLowerCase().max(80))
    .max(50)
    .default([])
    .transform((values) => [...new Set(values.filter(Boolean))]),
  hasNote: z.boolean().optional(),
  hasExplanation: z.boolean().optional(),
  availability: z.enum(['available', 'unknown', 'inaccessible']).optional(),
  sort: z
    .enum(['starred-desc', 'modified-desc', 'updated-desc', 'name-asc'])
    .default('modified-desc'),
});

export const searchAccountIdsSchema = z.array(z.uuid()).min(1).max(100);
export const localSearchQuerySchema = localSearchConditionsSchema
  .extend({
    accountId: z.uuid().optional(),
    accountIds: searchAccountIdsSchema.optional(),
  })
  .refine(({ accountId, accountIds }) => !(accountId && accountIds));

function scopeKey(platform: string, scope: ProjectScope) {
  return JSON.stringify([
    platform,
    scope.kind,
    scope.kind === 'platform-account'
      ? scope.accountId
      : scope.kind === 'pending-account'
        ? scope.login
        : scope.id,
  ]);
}

function compareText(left: string, right: string) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function timestamp(
  project: StarProject,
  sort: AppliedLocalSearchQuery['sort'],
) {
  const value =
    sort === 'starred-desc'
      ? project.starredAt
      : sort === 'updated-desc'
        ? project.repository.updatedAt
        : project.record.revision > 0
          ? project.record.updatedAt
          : null;
  return value === null ? -Infinity : Date.parse(value);
}

/** Evaluate only the committed snapshot; no derived index can lag behind a write. */
export function searchSnapshot(
  snapshot: AppSnapshot,
  query: AppliedLocalSearchQuery,
): LocalSearchResult {
  const accountIds = query.accountId ? [query.accountId] : query.accountIds;
  const selectedAccounts = accountIds && new Set(accountIds);
  const accounts = snapshot.accounts.filter(
    (account) => !selectedAccounts || selectedAccounts.has(account.id),
  );
  const inScope = accounts.filter(
    (account) => !query.platform || account.platform === query.platform,
  );
  if (
    selectedAccounts &&
    (accounts.length !== selectedAccounts.size || !inScope.length)
  )
    throw new ApplicationError('invalid');

  const sources = new Map<string, LocalSearchSource>();
  for (const account of inScope) {
    const state = snapshot.syncs[account.id];
    const scope: ProjectScope = {
      kind: 'platform-account',
      accountId: account.id,
      login: account.login,
    };
    sources.set(scopeKey(account.platform, scope), {
      platform: account.platform,
      scope,
      status: state?.status ?? 'not-synced',
      lastSuccessfulAt: state?.lastSuccessfulAt ?? null,
      incomplete:
        !account.connected ||
        !account.starSyncAvailable ||
        !state ||
        state.incomplete ||
        state.status !== 'complete' ||
        state.lastSuccessfulAt === null,
    });
  }
  const alternatives = [query.text, ...(query.keywordExpansions ?? [])]
    .filter(Boolean)
    .map((text) => text.toLowerCase().split(/\s+/));
  const projects = snapshot.projects.filter((project) => {
    const { repository, scope, record } = project;
    if (
      (query.platform && repository.platform !== query.platform) ||
      (selectedAccounts &&
        (scope.kind !== 'platform-account' ||
          !selectedAccounts.has(scope.accountId)))
    )
      return false;
    const key = scopeKey(repository.platform, scope);
    if (!sources.has(key))
      sources.set(key, {
        platform: repository.platform,
        scope,
        status: 'not-synced',
        lastSuccessfulAt: null,
        incomplete: true,
      });
    if (
      query.starState !== 'all' &&
      (query.starState === 'active'
        ? project.starState !== 'api-confirmed' &&
          project.starState !== 'page-confirmed'
        : query.starState === 'cancelled'
          ? project.starState !== 'not-starred'
          : project.starState !== 'unconfirmed')
    )
      return false;
    if (
      query.availability &&
      (project.availability ?? 'unknown') !== query.availability
    )
      return false;
    if (
      query.hasNote !== undefined &&
      Boolean(record.note.trim()) !== query.hasNote
    )
      return false;
    if (
      query.hasExplanation !== undefined &&
      Boolean(record.explanation.trim()) !== query.hasExplanation
    )
      return false;
    if (!query.tags.every((tag) => record.tags.includes(tag))) return false;
    if (!alternatives.length) return true;
    const values = query.fields
      .flatMap((field): string[] => {
        switch (field) {
          case 'name':
            return [repository.name];
          case 'owner':
            return [repository.owner];
          case 'path':
            return [`${repository.owner}/${repository.name}`];
          case 'platformDescription':
            return repository.platformDescription === null
              ? []
              : [repository.platformDescription];
          case 'topics':
            return repository.topics ?? [];
          case 'note':
            return [record.note];
          case 'explanation':
            return [record.explanation];
          case 'tags':
            return record.tags;
        }
      })
      .map((value) => value.toLowerCase());
    return alternatives.some((terms) =>
      terms.every((term) => values.some((value) => value.includes(term))),
    );
  });
  projects.sort((left, right) => {
    if (query.sort !== 'name-asc') {
      const a = timestamp(left, query.sort);
      const b = timestamp(right, query.sort);
      if (a !== b) return a > b ? -1 : 1;
    }
    return (
      compareText(
        left.repository.name.toLowerCase(),
        right.repository.name.toLowerCase(),
      ) ||
      compareText(
        left.repository.owner.toLowerCase(),
        right.repository.owner.toLowerCase(),
      ) ||
      compareText(left.repository.platform, right.repository.platform) ||
      compareText(left.id, right.id)
    );
  });
  const selectedSources = [...sources.values()];
  return {
    projects,
    projectIds: projects.map((project) => project.id),
    total: projects.length,
    query,
    coverage: [...LOCAL_SEARCH_FIELDS],
    completeness: {
      incomplete:
        !selectedSources.length ||
        selectedSources.some((source) => source.incomplete),
      sources: selectedSources,
    },
  };
}
