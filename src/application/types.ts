export type Platform = 'github' | 'gitee';

/** Page identities stay provisional until the API confirms a platform account. */
export type ProjectScope =
  | { kind: 'pending-account'; login: string }
  | { kind: 'unclaimed'; id: string }
  | { kind: 'platform-account'; accountId: string; login: string };

export interface Repository {
  platform: Platform;
  url: string;
  owner: string;
  name: string;
  stableId: string | null;
  platformDescription: string | null;
  topics: string[] | null;
  updatedAt: string | null;
  previousUrls?: string[];
}

export interface RecordFields {
  note: string;
  explanation: string;
  tags: string[];
}

export interface ProjectRecord extends RecordFields {
  revision: number;
  updatedAt: string;
}

export interface StarProject {
  id: string;
  scope: ProjectScope;
  repository: Repository;
  starState: 'page-confirmed' | 'api-confirmed' | 'not-starred' | 'unconfirmed';
  starredAt: string | null;
  availability?: 'available' | 'unknown' | 'inaccessible';
  lastCheckedAt?: string | null;
  record: ProjectRecord;
}

export interface Preferences {
  locale: 'zh-CN' | 'en';
  theme: 'system' | 'light' | 'dark';
  pageEnhancements: Record<Platform, boolean>;
}
export interface PlatformAccount {
  id: string;
  platform: Platform;
  platformUserId: string;
  login: string;
  connected: boolean;
  starSyncAvailable: boolean;
  connectedAt: string;
}

export type AccountSyncError =
  | 'network'
  | 'rate-limited'
  | 'unauthorized'
  | 'permission'
  | 'invalid-response'
  | 'unsupported'
  | 'conflict';

export interface AccountSyncState {
  status:
    'idle' | 'syncing' | 'complete' | 'error' | 'unsupported' | 'disconnected';
  page: number;
  readCount: number;
  lastSuccessfulAt: string | null;
  error: AccountSyncError | null;
  incomplete: boolean;
  leaseUntil?: string | null;
}

export interface SyncSchedule {
  enabled: boolean;
  intervalMinutes: number;
  nextRunAt: string | null;
  lastRunAt: string | null;
}

export interface SyncScheduleInput {
  enabled: boolean;
  intervalMinutes?: number;
}

export interface AppSnapshot {
  projects: StarProject[];
  preferences: Preferences;
  accounts: PlatformAccount[];
  syncs: Record<string, AccountSyncState>;
  syncStatus: 'not-connected' | 'syncing' | 'complete' | 'incomplete' | 'error';
  syncSchedule: SyncSchedule;
}

export type LocalSearchField =
  | 'name'
  | 'owner'
  | 'path'
  | 'platformDescription'
  | 'topics'
  | 'note'
  | 'explanation'
  | 'tags';

export interface LocalSearchQuery {
  text?: string;
  fields?: LocalSearchField[];
  platform?: Platform;
  accountId?: string;
  starState?: 'active' | 'cancelled' | 'unconfirmed' | 'all';
  tags?: string[];
  hasNote?: boolean;
  hasExplanation?: boolean;
  availability?: 'available' | 'unknown' | 'inaccessible';
  sort?: 'starred-desc' | 'modified-desc' | 'updated-desc' | 'name-asc';
}

export type AppliedLocalSearchQuery = LocalSearchQuery &
  Required<
    Pick<LocalSearchQuery, 'text' | 'fields' | 'starState' | 'tags' | 'sort'>
  >;

export interface LocalSearchSource {
  platform: Platform;
  scope: ProjectScope;
  status: AccountSyncState['status'] | 'not-synced';
  lastSuccessfulAt: string | null;
  incomplete: boolean;
}

export interface LocalSearchResult {
  projects: StarProject[];
  projectIds: string[];
  total: number;
  query: AppliedLocalSearchQuery;
  coverage: LocalSearchField[];
  completeness: {
    incomplete: boolean;
    sources: LocalSearchSource[];
  };
}

/** Only confirmed page Star states cross this seam. No HTML or credentials. */
export interface PageObservation {
  url: string;
  stableId: string | null;
  platformDescription: string | null;
  viewerLogin: string | null;
  starred: boolean;
  starredAt?: string | null;
}

export interface PageContext {
  projectId: string | null;
  reason: 'ready' | 'unsupported' | 'not-starred' | 'unrecognized';
}

export interface StarManagementApplication {
  snapshot(): Promise<AppSnapshot>;
  search(query: LocalSearchQuery): Promise<LocalSearchResult>;
  preferences(): Promise<Preferences>;
  observe(
    observation: PageObservation,
    unclaimedScopeId: string,
  ): Promise<StarProject | null>;
  addProject(url: string): Promise<StarProject>;
  saveRecord(
    id: string,
    fields: RecordFields,
    expectedRevision: number,
  ): Promise<StarProject>;
  clearRecord(id: string, expectedRevision: number): Promise<StarProject>;
  setPreferences(preferences: Preferences): Promise<void>;
  setSyncSchedule(input: SyncScheduleInput): Promise<void>;
  syncOnOpen(): Promise<void>;
  resumeIncompleteSyncs(): Promise<void>;
  runScheduledSyncs(): Promise<void>;
  connectAccount(platform: Platform, token: string): Promise<PlatformAccount>;
  syncAccount(accountId: string): Promise<void>;
  disconnectAccount(accountId: string): Promise<void>;
  deleteAccountData(accountId: string): Promise<void>;
  claimProject(
    projectId: string,
    accountId: string,
    targetProjectId?: string,
  ): Promise<StarProject>;
  close(): Promise<void>;
}
