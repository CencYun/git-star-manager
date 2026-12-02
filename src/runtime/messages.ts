import type {
  BackupDocument,
  BackupImportResult,
  BackupMergeStrategy,
  BackupPreview,
  BackupScopeSelection,
} from '../application/types';
import type {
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

export const CHANNEL = 'star-manager';
export const PAGE_CONTEXT = 'star-manager:page-context';
export const PAGE_ACCESS = 'star-manager:page-access';
export const CHANGED = 'star-manager:changed';

export type AppRequest =
  | { type: 'snapshot' }
  | { type: 'backup-export'; scopes: BackupScopeSelection[] }
  | { type: 'backup-preview'; document: unknown; strategy: BackupMergeStrategy }
  | { type: 'backup-import'; document: unknown; strategy: BackupMergeStrategy }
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
      code:
        | 'invalid'
        | 'conflict'
        | 'storage'
        | 'forbidden'
        | 'network'
        | 'rate-limited'
        | 'unauthorized'
        | 'permission'
        | 'invalid-response'
        | 'unsupported'
        | 'unconfirmed';
    };

export interface ResponseValues {
  'backup-export': BackupDocument;
  'backup-preview': BackupPreview;
  'backup-import': BackupImportResult;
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
  'sync-account': null;
  'disconnect-account': null;
  'delete-account-data': null;
  'claim-project': { projectId: string };
}

export async function request<T extends AppRequest>(
  message: T,
): Promise<ResponseValues[T['type']]> {
  const response: RpcResult<ResponseValues[T['type']]> | undefined =
    await chrome.runtime.sendMessage({ channel: CHANNEL, ...message });
  if (!response) throw new Error('storage');
  if (!response.ok) throw new Error(response.code);
  return response.value;
}
