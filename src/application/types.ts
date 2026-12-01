export type Platform = 'github' | 'gitee';

/** Page identities are pending observations, never connected platform accounts. */
export type ProjectScope =
  | { kind: 'pending-account'; login: string }
  | { kind: 'unclaimed'; id: string };

export interface Repository {
  platform: Platform;
  url: string;
  owner: string;
  name: string;
  stableId: string | null;
  platformDescription: string | null;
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
  starState: 'page-confirmed' | 'not-starred' | 'unconfirmed';
  starredAt: string | null;
  record: ProjectRecord;
}

export interface Preferences {
  locale: 'zh-CN' | 'en';
  theme: 'system' | 'light' | 'dark';
  pageEnhancements: Record<Platform, boolean>;
}

export interface AppSnapshot {
  projects: StarProject[];
  preferences: Preferences;
  syncStatus: 'not-connected';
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
  close(): Promise<void>;
}
