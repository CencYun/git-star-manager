import type {
  AppSnapshot,
  PageObservation,
  Preferences,
  RecordFields,
} from '../application/types';

export const CHANNEL = 'star-manager';
export const PAGE_CONTEXT = 'star-manager:page-context';
export const PAGE_ACCESS = 'star-manager:page-access';
export const CHANGED = 'star-manager:changed';

export type AppRequest =
  | { type: 'snapshot' }
  | { type: 'observe'; observation: PageObservation }
  | { type: 'page-preferences' }
  | { type: 'page-access' }
  | { type: 'open-manager' }
  | { type: 'add-project'; url: string }
  | {
      type: 'save-record';
      projectId: string;
      fields: RecordFields;
      expectedRevision: number;
    }
  | { type: 'clear-record'; projectId: string; expectedRevision: number }
  | { type: 'set-preferences'; preferences: Preferences };

export type RpcResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: 'invalid' | 'conflict' | 'storage' | 'forbidden' };

export interface ResponseValues {
  snapshot: AppSnapshot;
  observe: { projectId: string | null };
  'page-preferences': Preferences;
  'page-access': { enabled: boolean };
  'open-manager': null;
  'add-project': { projectId: string };
  'save-record': null;
  'clear-record': null;
  'set-preferences': null;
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
