export type Platform = 'github' | 'gitee';

/** Page identities stay provisional until the API confirms a platform account. */
export type ProjectScope =
  | {
      kind: 'pending-account';
      login: string;
      platformUserId?: string;
    }
  | { kind: 'unclaimed'; id: string }
  | { kind: 'platform-account'; accountId: string; login: string };

export type BackupScopeSelection =
  | {
      platform: Platform;
      kind: 'pending-account';
      login: string;
      platformUserId?: string;
    }
  | { platform: Platform; kind: 'unclaimed'; id: string }
  | { platform: Platform; kind: 'platform-account'; accountId: string };

export type BackupProjectScope =
  | { kind: 'pending-account'; login: string; platformUserId: string | null }
  | { kind: 'unclaimed'; id: string }
  | { kind: 'platform-account'; login: string; platformUserId: string };

export interface BackupProject {
  scope: BackupProjectScope;
  repository: Repository;
  starState: StarProject['starState'];
  starredAt: string | null;
  availability: NonNullable<StarProject['availability']>;
  lastCheckedAt: string | null;
  record: RecordFields & { updatedAt: string };
}

export interface BackupDocument {
  format: 'star-manager-backup';
  version: 1;
  exportedAt: string;
  projects: BackupProject[];
}

export type BackupMergeStrategy = 'keep-local' | 'use-import' | 'merge-fields';

export interface BackupFieldDiff {
  field: 'note' | 'explanation' | 'tags';
  local: string | string[];
  imported: string | string[];
  result: string | string[];
}

export interface BackupPreviewItem {
  index: number;
  status: 'new' | 'matched' | 'ambiguous';
  reason?: 'identity' | 'tags-limit';
  repository: Pick<Repository, 'platform' | 'url' | 'owner' | 'name'>;
  local: RecordFields | null;
  imported: RecordFields;
  result: RecordFields | null;
  differences: BackupFieldDiff[];
}

export interface BackupPreview {
  format: 'star-manager-backup';
  version: 1;
  strategy: BackupMergeStrategy;
  counts: { added: number; matched: number; ambiguous: number };
  items: BackupPreviewItem[];
}

export interface BackupImportResult {
  added: number;
  updated: number;
  unchanged: number;
  ambiguous: number;
}

export interface GistBackupIdentity {
  id: number;
  login: string;
}

export interface GistSummary {
  id: string;
  url: string;
  owner: string;
  description: string | null;
  public: boolean;
  updatedAt: string;
}

export interface GistBackupStatus {
  identity: GistBackupIdentity | null;
  target: GistSummary | null;
  scopes: BackupScopeSelection[];
  encrypted: boolean;
  lastSuccessAt: string | null;
}

export interface GistBackupRestore {
  document: BackupDocument;
  preview: BackupPreview;
  syncConflictCount?: number;
}

export interface GistSyncFile {
  name: string;
  content: string;
}

export interface GistBackupOperations {
  getStatus(): Promise<GistBackupStatus>;
  authorize(token: string): Promise<GistBackupStatus>;
  disconnect(): Promise<GistBackupStatus>;
  list(): Promise<GistSummary[]>;
  select(id: string | null): Promise<GistBackupStatus>;
  upload(
    content: string,
    scopes: BackupScopeSelection[],
    encrypted: boolean,
    createSeparate: boolean,
    targetId: string | null,
  ): Promise<GistBackupStatus>;
  read(gistId: string): Promise<{ content: string; public: boolean }>;
  needsRawContent(gistId: string): Promise<boolean>;
  delete(id: string): Promise<GistBackupStatus>;
  readSync(
    gistId: string,
    signal?: AbortSignal,
  ): Promise<{
    public: boolean;
    base: string;
    pinnedBaseline?: string;
    versions: GistSyncFile[];
  }>;
  writeSync(
    gistId: string,
    file: GistSyncFile,
    superseded: string[],
    baseline: GistSyncFile | null,
    signal: AbortSignal,
  ): Promise<void>;
}

export type GistSyncField = keyof RecordFields | 'present';

export interface GistSyncStatus {
  targetId: string | null;
  scopes: BackupScopeSelection[];
  enabled: boolean;
  state: 'disabled' | 'locked' | 'pending' | 'syncing' | 'success' | 'failed';
  pending: boolean;
  nextRunAt: number | null;
  lastSuccessAt: string | null;
  error: import('./validation').ApplicationError['code'] | null;
  conflictCount: number;
}

export interface GistSyncChoice {
  id: string;
  version: string;
}

export interface GistSyncConflict {
  id: string;
  repositoryUrl: string;
  scope: BackupProjectScope;
  field: GistSyncField;
  localVersion: string | null;
  versions: {
    id: string;
    value: string | string[] | boolean;
    deleted: boolean;
  }[];
}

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
  keywordExpansions?: string[];
  fields?: LocalSearchField[];
  platform?: Platform;
  accountId?: string;
  accountIds?: string[];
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
  aiChat: import('./ai-chat-types').AiChat;
  getGistBackupStatus(): Promise<GistBackupStatus>;
  getGistSyncStatus(): Promise<GistSyncStatus>;
  configureGistSync(
    gistId: string,
    scopes: BackupScopeSelection[],
    enabled: boolean,
  ): Promise<void>;
  unlockGistSync(gistId: string, password: string): Promise<void>;
  lockGistSync(): Promise<void>;
  runGistSync(force?: boolean): Promise<void>;
  getGistSyncConflicts(): Promise<GistSyncConflict[]>;
  resolveGistSyncConflict(choice: GistSyncChoice): Promise<void>;
  authorizeGistBackup(token: string): Promise<GistBackupStatus>;
  disconnectGistBackup(): Promise<GistBackupStatus>;
  listGists(): Promise<GistSummary[]>;
  selectGist(id: string | null): Promise<GistBackupStatus>;
  saveGistBackup(
    scopes: BackupScopeSelection[],
    password: string,
    encrypted: boolean,
    createSeparate: boolean,
    targetId: string | null,
  ): Promise<GistBackupStatus>;
  restoreGistBackup(
    gistId: string,
    password: string,
    allowUnencrypted: boolean,
    strategy: BackupMergeStrategy,
  ): Promise<GistBackupRestore>;
  downloadGistBackup(gistId: string, password?: string): Promise<string>;
  gistBackupNeedsRawContent(gistId: string): Promise<boolean>;
  deleteGistBackup(gistId: string): Promise<GistBackupStatus>;
  exportBackup(scopes: BackupScopeSelection[]): Promise<BackupDocument>;
  previewBackup(
    input: unknown,
    strategy: BackupMergeStrategy,
  ): Promise<BackupPreview>;
  importBackup(
    input: unknown,
    strategy: BackupMergeStrategy,
  ): Promise<BackupImportResult>;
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
