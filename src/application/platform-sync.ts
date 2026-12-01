import type { Platform, Repository } from './types';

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
}

export interface CredentialStore {
  get(accountId: string): Promise<string | null>;
  set(accountId: string, token: string): Promise<void>;
  remove(accountId: string): Promise<void>;
}

export interface ApplicationDependencies {
  adapters?: Record<Platform, PlatformAdapter>;
  credentials?: CredentialStore;
  onSyncProgress?: () => void;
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
