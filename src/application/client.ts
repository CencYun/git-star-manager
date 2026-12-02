import type {
  AppSnapshot,
  PageContext,
  Platform,
  PlatformAccount,
  Preferences,
  RecordFields,
  SyncScheduleInput,
} from './types';

/** Shared observable application interface used by every React surface. */
export interface ApplicationClient {
  getSnapshot(): AppSnapshot | null;
  subscribe(listener: () => void): () => void;
  refresh(): Promise<void>;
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
  openManager(projectId?: string): Promise<void>;
}
