import type {
  AppSnapshot,
  PageContext,
  LocalSearchQuery,
  LocalSearchResult,
  Platform,
  PlatformAccount,
  Preferences,
  RecordFields,
  SyncScheduleInput,
} from './types';
import type {
  BackupDocument,
  BackupImportResult,
  BackupMergeStrategy,
  BackupPreview,
  BackupScopeSelection,
  GistBackupRestore,
  GistBackupStatus,
  GistSummary,
  GistSyncStatus,
  GistSyncConflict,
  GistSyncChoice,
} from './types';

import type { AiChat } from './ai-chat-types';

/** Shared observable application interface used by every React surface. */
export interface ApplicationClient {
  aiChat: AiChat & {
    grantAccess(endpoint: string): Promise<void>;
    openProject(id: string): Promise<void>;
  };
  getPreferences(): Preferences | null;
  exportBackup(scopes: BackupScopeSelection[]): Promise<BackupDocument>;
  previewBackup(
    input: unknown,
    strategy: BackupMergeStrategy,
  ): Promise<BackupPreview>;
  importBackup(
    input: unknown,
    strategy: BackupMergeStrategy,
  ): Promise<BackupImportResult>;
  getGistSyncStatus(): Promise<GistSyncStatus>;
  getGistSyncSummary(): Promise<{ conflictCount: number }>;
  configureGistSync(
    gistId: string,
    scopes: BackupScopeSelection[],
    enabled: boolean,
  ): Promise<void>;
  unlockGistSync(gistId: string, password: string): Promise<void>;
  lockGistSync(): Promise<void>;
  runGistSync(): Promise<void>;
  getGistSyncConflicts(): Promise<GistSyncConflict[]>;
  resolveGistSyncConflict(choice: GistSyncChoice): Promise<void>;
  downloadGistBackup(gistId: string, password?: string): Promise<string>;
  getGistBackupStatus(): Promise<GistBackupStatus>;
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
  getGistBackupReadAccess(gistId: string): Promise<{
    rawRequired: boolean;
    rawAllowed: boolean;
  }>;
  requestGistRawPermission(): Promise<void>;
  deleteGistBackup(gistId: string): Promise<GistBackupStatus>;
  getSnapshot(): AppSnapshot | null;
  subscribe(listener: () => void): () => void;
  refresh(): Promise<void>;
  search(query: LocalSearchQuery): Promise<LocalSearchResult>;
  addProject(url: string): Promise<string>;
  saveRecord(
    id: string,
    fields: RecordFields,
    expectedRevision: number,
  ): Promise<void>;
  clearRecord(id: string, expectedRevision: number): Promise<void>;
  setPreferences(preferences: Preferences): Promise<void>;
  setSyncSchedule(input: SyncScheduleInput): Promise<void>;
  syncOnOpen(): Promise<void>;
  setPageEnhancement(platform: Platform, enabled: boolean): Promise<boolean>;
  connectAccount(platform: Platform, token: string): Promise<PlatformAccount>;
  syncAccount(
    accountId: string,
  ): Promise<AppSnapshot['syncs'][string]['status'] | null>;
  disconnectAccount(accountId: string): Promise<void>;
  deleteAccountData(accountId: string): Promise<void>;
  claimProject(
    projectId: string,
    accountId: string,
    targetProjectId?: string,
  ): Promise<string>;
  getCurrentProject(): Promise<PageContext>;
  openManager(projectId?: string, query?: LocalSearchQuery): Promise<void>;
}
