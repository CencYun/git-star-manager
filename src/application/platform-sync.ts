import type { GistBackupOperations, Platform, Repository } from './types';

export interface PlatformIdentity {
  platformUserId: string;
  login: string;
}

export interface PlatformRepository extends Omit<Repository, 'platform'> {
  starredAt: string | null;
}

export interface StarredPage {
  repositories: PlatformRepository[];
  nextCursor: string | null;
}

export interface PlatformAdapter {
  readonly supportsStarredRepositories: boolean;
  authenticate(token: string): Promise<PlatformIdentity>;
  starredPage(
    token: string,
    cursor: string,
    signal: AbortSignal,
  ): Promise<StarredPage>;
  checkRepository?(
    token: string,
    repository: Repository,
    signal: AbortSignal,
  ): Promise<RepositoryCheckResult>;
}

export type RepositoryCheckResult =
  | { status: 'starred' | 'not-starred'; repository: PlatformRepository }
  | { status: 'inaccessible'; repository: null };

export interface CredentialStore {
  get(accountId: string): Promise<string | null>;
  set(accountId: string, token: string): Promise<void>;
  remove(accountId: string): Promise<void>;
}

export interface Clock {
  now(): Date;
}

export interface GistSyncUnlockStore {
  get(): Promise<{ gistId: string; password: string } | null>;
  set(value: { gistId: string; password: string } | null): Promise<void>;
}

export interface ApplicationDependencies {
  adapters?: Record<Platform, PlatformAdapter>;
  credentials?: CredentialStore;
  clock?: Clock;
  onSyncProgress?: () => void;
  gistBackup?: GistBackupOperations;
  gistSyncUnlock?: GistSyncUnlockStore;
  onGistSyncProgress?: () => void;
}

export class PlatformAdapterError extends Error {
  constructor(
    public readonly code:
      | 'network'
      | 'rate-limited'
      | 'unauthorized'
      | 'permission'
      | 'invalid-response'
      | 'unsupported'
      | 'cancelled',
  ) {
    super(code);
  }
}
