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
} from './types';

/** Shared observable application interface used by every React surface. */
export interface ApplicationClient {
  exportBackup(scopes: BackupScopeSelection[]): Promise<BackupDocument>;
  previewBackup(
    input: unknown,
    strategy: BackupMergeStrategy,
  ): Promise<BackupPreview>;
  importBackup(
    input: unknown,
    strategy: BackupMergeStrategy,
  ): Promise<BackupImportResult>;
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
  syncAccount(accountId: string): Promise<void>;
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
