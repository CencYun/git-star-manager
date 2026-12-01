import type {
  AppSnapshot,
  PageContext,
  Platform,
  Preferences,
  RecordFields,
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
  setPageEnhancement(platform: Platform, enabled: boolean): Promise<boolean>;
  getCurrentProject(): Promise<PageContext>;
  openManager(projectId?: string): Promise<void>;
}
