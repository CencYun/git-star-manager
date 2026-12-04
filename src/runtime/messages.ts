import type { ApplicationError } from '../application/validation';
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
  GistSyncChoice,
  GistSyncConflict,
} from '../application/types';
import type {
  AccountSyncState,
  AppSnapshot,
  LocalSearchQuery,
  LocalSearchResult,
  PageObservation,
  Platform,
  PlatformAccount,
  Preferences,
  RecordFields,
  SyncScheduleInput,
} from '../application/types';

import type { AiRequest, AiResponseValues } from './ai-messages';

export const CHANNEL = 'star-manager';
export const PAGE_CONTEXT = 'star-manager:page-context';
export const PAGE_ACCESS = 'star-manager:page-access';
export const CHANGED = 'star-manager:changed';
export const platformApiOrigins: Record<Platform, string> = {
  github: 'https://api.github.com/*',
  gitee: 'https://gitee.com/*',
};

export type AppRequest =
  | AiRequest
  | { type: 'snapshot' }
  | { type: 'backup-export'; scopes: BackupScopeSelection[] }
  | { type: 'backup-preview'; document: unknown; strategy: BackupMergeStrategy }
  | { type: 'backup-import'; document: unknown; strategy: BackupMergeStrategy }
  | { type: 'gist-sync-status' }
  | { type: 'gist-sync-summary' }
  | {
      type: 'gist-sync-configure';
      gistId: string;
      scopes: BackupScopeSelection[];
      enabled: boolean;
    }
  | { type: 'gist-sync-unlock'; gistId: string; password: string }
  | { type: 'gist-sync-lock' }
  | { type: 'gist-sync-run' }
  | { type: 'gist-sync-conflicts' }
  | { type: 'gist-sync-resolve'; choice: GistSyncChoice }
  | { type: 'gist-backup-status' }
  | { type: 'gist-backup-authorize'; token: string }
  | { type: 'gist-backup-disconnect' }
  | { type: 'gist-backup-list' }
  | { type: 'gist-backup-select'; gistId: string | null }
  | {
      type: 'gist-backup-save';
      scopes: BackupScopeSelection[];
      password: string;
      encrypted: boolean;
      createSeparate: boolean;
      targetGistId: string | null;
    }
  | {
      type: 'gist-backup-restore';
      gistId: string;
      password: string;
      allowUnencrypted: boolean;
      strategy: BackupMergeStrategy;
    }
  | { type: 'gist-backup-content'; gistId: string; password?: string }
  | { type: 'gist-backup-raw-required'; gistId: string }
  | { type: 'gist-backup-delete'; gistId: string }
  | { type: 'search'; query: LocalSearchQuery }
  | { type: 'observe'; observation: PageObservation }
  | { type: 'page-preferences' }
  | { type: 'page-access' }
  | { type: 'sync-on-open' }
  | { type: 'open-manager' }
  | { type: 'add-project'; url: string }
  | {
      type: 'save-record';
      projectId: string;
      fields: RecordFields;
      expectedRevision: number;
    }
  | { type: 'clear-record'; projectId: string; expectedRevision: number }
  | { type: 'set-preferences'; preferences: Preferences }
  | { type: 'set-sync-schedule'; schedule: SyncScheduleInput }
  | { type: 'connect-account'; platform: Platform; token: string }
  | { type: 'sync-account'; accountId: string }
  | { type: 'disconnect-account'; accountId: string }
  | { type: 'delete-account-data'; accountId: string }
  | {
      type: 'claim-project';
      projectId: string;
      accountId: string;
      targetProjectId?: string;
    };

export type RpcResult<T> =
  | { ok: true; value: T }
  | {
      ok: false;
      code: ApplicationError['code'];
    };

export interface ResponseValues extends AiResponseValues {
  'backup-export': BackupDocument;
  'backup-preview': BackupPreview;
  'backup-import': BackupImportResult;
  'gist-sync-status': GistSyncStatus;
  'gist-sync-summary': { conflictCount: number };
  'gist-sync-configure': null;
  'gist-sync-unlock': null;
  'gist-sync-lock': null;
  'gist-sync-run': null;
  'gist-sync-conflicts': GistSyncConflict[];
  'gist-sync-resolve': null;
  'gist-backup-status': GistBackupStatus;
  'gist-backup-authorize': GistBackupStatus;
  'gist-backup-disconnect': GistBackupStatus;
  'gist-backup-list': GistSummary[];
  'gist-backup-select': GistBackupStatus;
  'gist-backup-save': GistBackupStatus;
  'gist-backup-restore': GistBackupRestore;
  'gist-backup-content': string;
  'gist-backup-raw-required': boolean;
  'gist-backup-delete': GistBackupStatus;
  snapshot: AppSnapshot;
  search: LocalSearchResult;
  observe: { projectId: string | null };
  'page-preferences': Preferences;
  'page-access': { enabled: boolean };
  'open-manager': null;
  'add-project': { projectId: string };
  'save-record': null;
  'clear-record': null;
  'set-preferences': null;
  'set-sync-schedule': null;
  'sync-on-open': null;
  'connect-account': PlatformAccount;
  'sync-account': AccountSyncState['status'] | null;
  'disconnect-account': null;
  'delete-account-data': null;
  'claim-project': { projectId: string };
}

export async function request<T extends AppRequest>(
  message: T,
): Promise<ResponseValues[T['type']]> {
  const inFlightAi =
    message.type === 'ai-send' || message.type === 'ai-visual-request';
  const disconnected = () =>
    new Error(inFlightAi ? 'ai-interrupted' : 'storage');
  const response: RpcResult<ResponseValues[T['type']]> | undefined =
    await chrome.runtime
      .sendMessage({ channel: CHANNEL, ...message })
      .catch((error: unknown) => {
        if (inFlightAi) throw disconnected();
        throw error;
      });
  if (!response) throw disconnected();
  if (!response.ok) throw new Error(response.code);
  return response.value;
}
