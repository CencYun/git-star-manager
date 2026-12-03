import { z } from 'zod';
import type {
  BackupDocument,
  BackupMergeStrategy,
  BackupScopeSelection,
} from './types';
import {
  ApplicationError,
  isValidPlatformLogin,
  normalizeRepositoryUrl,
  recordFieldsSchema,
} from './validation';

const stableId = z.string().regex(/^[1-9]\d{0,29}$/);
const isoDate = z
  .string()
  .max(40)
  .refine((value) => Number.isFinite(Date.parse(value)));
const login = z.string().min(1).max(100);
const platform = z.enum(['github', 'gitee']);
const backupScopeSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('pending-account'),
    login,
    platformUserId: stableId.nullable(),
  }),
  z.strictObject({
    kind: z.literal('unclaimed'),
    id: z.string().min(1).max(256),
  }),
  z.strictObject({
    kind: z.literal('platform-account'),
    login,
    platformUserId: stableId,
  }),
]);

export const backupProjectSchema = z.strictObject({
  scope: backupScopeSchema,
  repository: z.strictObject({
    platform,
    url: z.string().min(1).max(2048),
    owner: z.string().min(1).max(256),
    name: z.string().min(1).max(256),
    stableId: stableId.nullable(),
    platformDescription: z.string().max(4000).nullable(),
    topics: z.array(z.string().max(100)).max(100).nullable(),
    updatedAt: isoDate.nullable(),
    previousUrls: z.array(z.string().min(1).max(2048)).max(50).optional(),
  }),
  starState: z.enum([
    'page-confirmed',
    'api-confirmed',
    'not-starred',
    'unconfirmed',
  ]),
  starredAt: isoDate.nullable(),
  availability: z.enum(['available', 'unknown', 'inaccessible']),
  lastCheckedAt: isoDate.nullable(),
  record: z.strictObject({ ...recordFieldsSchema.shape, updatedAt: isoDate }),
});

export const MAX_BACKUP_PROJECTS = 10_000;
export const backupDocumentSchema = z.strictObject({
  format: z.literal('star-manager-backup'),
  version: z.literal(1),
  exportedAt: isoDate,
  projects: z.array(backupProjectSchema).max(MAX_BACKUP_PROJECTS),
});

export const backupScopeSelectionSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    platform,
    kind: z.literal('pending-account'),
    login,
    platformUserId: stableId.optional(),
  }),
  z.strictObject({
    platform,
    kind: z.literal('unclaimed'),
    id: z.string().min(1).max(256),
  }),
  z.strictObject({
    platform,
    kind: z.literal('platform-account'),
    accountId: z.string().uuid(),
  }),
]);

export const backupMergeStrategySchema = z.enum([
  'keep-local',
  'use-import',
  'merge-fields',
]);
export const MAX_BACKUP_BYTES = 20 * 1024 * 1024;
export const MAX_BACKUP_SCOPES = 10_000;
export function parseBackup(value: unknown): BackupDocument {
  const parsed = backupDocumentSchema.safeParse(value);
  if (!parsed.success) throw new ApplicationError('invalid');
  let json: string;
  try {
    json = JSON.stringify(parsed.data);
  } catch {
    throw new ApplicationError('invalid');
  }
  if (new TextEncoder().encode(json).byteLength > MAX_BACKUP_BYTES)
    throw new ApplicationError('invalid');

  const normalizedProjects = parsed.data.projects.map((project) => {
    const { repository, scope } = project;
    if (
      (scope.kind !== 'unclaimed' &&
        !isValidPlatformLogin(repository.platform, scope.login)) ||
      (scope.kind === 'unclaimed' && !scope.id.trim()) ||
      (scope.kind === 'pending-account' &&
        scope.platformUserId !== null &&
        !stableId.safeParse(scope.platformUserId).success)
    )
      throw new ApplicationError('invalid');

    const normalized = normalizeRepositoryUrl(repository.url);
    if (
      normalized.platform !== repository.platform ||
      normalized.owner !== repository.owner ||
      normalized.name !== repository.name
    )
      throw new ApplicationError('invalid');
    const normalizedScope =
      scope.kind === 'unclaimed'
        ? scope
        : {
            ...scope,
            login:
              repository.platform === 'github'
                ? scope.login.toLowerCase()
                : scope.login,
          };
    const previousUrls = repository.previousUrls?.map((url) => {
      const previous = normalizeRepositoryUrl(url);
      if (previous.platform !== repository.platform)
        throw new ApplicationError('invalid');
      return previous.url;
    });
    return {
      ...project,
      scope: normalizedScope,
      repository: {
        ...repository,
        ...normalized,
        ...(previousUrls ? { previousUrls: [...new Set(previousUrls)] } : {}),
      },
    };
  });

  return {
    ...parsed.data,
    projects: normalizedProjects.map((project) => ({
      ...project,
      record: { ...project.record, tags: [...new Set(project.record.tags)] },
    })),
  };
}

export function validateBackupStrategy(value: unknown): BackupMergeStrategy {
  const parsed = backupMergeStrategySchema.safeParse(value);
  if (!parsed.success) throw new ApplicationError('invalid');
  return parsed.data;
}

export function validateBackupScopes(value: unknown): BackupScopeSelection[] {
  const parsed = z
    .array(backupScopeSelectionSchema)
    .min(1)
    .max(MAX_BACKUP_SCOPES)
    .safeParse(value);
  if (!parsed.success) throw new ApplicationError('invalid');
  return parsed.data.map((scope) => {
    if (scope.kind === 'pending-account') {
      if (!isValidPlatformLogin(scope.platform, scope.login))
        throw new ApplicationError('invalid');
      return scope.platform === 'github'
        ? { ...scope, login: scope.login.toLowerCase() }
        : scope;
    }
    if (scope.kind === 'unclaimed' && !scope.id.trim())
      throw new ApplicationError('invalid');
    return scope;
  });
}

export function backupScopeSelectionKey(scope: BackupScopeSelection): string {
  switch (scope.kind) {
    case 'platform-account':
      return `${scope.platform}:account:${scope.accountId}`;
    case 'unclaimed':
      return `${scope.platform}:unclaimed:${scope.id}`;
    case 'pending-account':
      if (scope.platformUserId)
        return `${scope.platform}:user:${scope.platformUserId}`;
      return `${scope.platform}:login:${scope.platform === 'github' ? scope.login.toLowerCase() : scope.login}`;
  }
}

export function validateUniqueBackupScopes(
  scopes: BackupScopeSelection[],
): void {
  if (new Set(scopes.map(backupScopeSelectionKey)).size !== scopes.length)
    throw new ApplicationError('invalid');
}
