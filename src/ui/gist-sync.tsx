import { useEffect, useState } from 'react';
import type {
  BackupScopeSelection,
  GistSummary,
  GistSyncStatus,
} from '../application/types';
import { backupScopeSelectionKey } from '../application/backup';
import { applicationClient } from '../runtime/client';
import { errorKey, type TranslationKey } from './i18n';
import { Button, Notice } from './primitives';
import { useUI } from './provider';

const statusText = {
  disabled: 'gistSyncDisabled',
  locked: 'gistSyncLocked',
  pending: 'gistSyncPending',
  syncing: 'gistSyncRunning',
  success: 'gistSyncSuccess',
  failed: 'gistSyncFailed',
} as const satisfies Record<GistSyncStatus['state'], TranslationKey>;

export const gistSyncConflictsPage = 'manager.html?view=gist-sync-conflicts';

export function GistSyncSummary() {
  const { t, snapshot } = useUI();
  const [count, setCount] = useState(0);
  useEffect(() => {
    let active = true;
    void applicationClient
      .getGistSyncSummary()
      .then(({ conflictCount }) => {
        if (active) setCount(conflictCount);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [snapshot]);
  return count > 0 ? (
    <a
      className="sm-help"
      href={gistSyncConflictsPage}
      target="_blank"
      rel="noopener noreferrer"
    >
      {t.gistSyncConflicts} ({count})
    </a>
  ) : null;
}

function sameRange(a: BackupScopeSelection[], b: BackupScopeSelection[]) {
  const keys = new Set(a.map(backupScopeSelectionKey));
  return (
    keys.size === b.length &&
    b.every((scope) => keys.has(backupScopeSelectionKey(scope)))
  );
}

export function useGistSyncStatus(targetId: string | null) {
  const { snapshot } = useUI();
  const [status, setStatus] = useState<GistSyncStatus | null>(null);
  useEffect(() => {
    let active = true;
    void applicationClient
      .getGistSyncStatus()
      .then((value) => {
        if (active) setStatus(value);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [targetId, snapshot]);
  return { status, setStatus };
}

export function GistSyncControls({
  target,
  status,
  setStatus,
  scopes,
  password,
  clearPassword,
  disabled,
  allowRaw,
}: {
  target: GistSummary | null;
  status: GistSyncStatus | null;
  setStatus: (value: GistSyncStatus) => void;
  scopes: BackupScopeSelection[];
  password: string;
  clearPassword: () => void;
  disabled: boolean;
  allowRaw: () => Promise<void>;
}) {
  const { preferences, t } = useUI();
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<TranslationKey | null>(null);
  const targetId = target?.id ?? null;
  const current = status?.targetId === targetId ? status : null;
  const locked = current?.state === 'locked';
  const enabled = current?.enabled ?? false;
  const busy = disabled || working;

  async function operate(action: () => Promise<void>) {
    setWorking(true);
    setError(null);
    try {
      await action();
      setStatus(await applicationClient.getGistSyncStatus());
    } catch (cause) {
      setError(errorKey(cause));
    } finally {
      setWorking(false);
    }
  }

  return (
    <section className="sm-backup-preview" aria-labelledby="gist-sync-title">
      <h3 id="gist-sync-title">{t.gistSyncTitle}</h3>
      <p className="sm-help">{t.gistSyncHelp}</p>
      <p role="status" aria-label={t.gistSyncTitle}>
        {t[statusText[current?.state ?? 'disabled']]}
        {current?.pending &&
          (locked || current.state === 'failed') &&
          ` · ${t.gistSyncPending}`}
      </p>
      {current?.lastSuccessAt && (
        <p className="sm-help">
          {t.gistLastSuccess} ·{' '}
          {new Intl.DateTimeFormat(preferences.locale, {
            dateStyle: 'medium',
            timeStyle: 'short',
          }).format(new Date(current.lastSuccessAt))}
        </p>
      )}
      {current?.error && (
        <Notice danger>{t[errorKey(new Error(current.error))]}</Notice>
      )}
      {error && <Notice danger>{t[error]}</Notice>}
      {enabled && <p className="sm-help">{t.gistSyncSessionHelp}</p>}
      {enabled && current && !sameRange(scopes, current.scopes) && (
        <p className="sm-help">{t.gistSyncRangeHelp}</p>
      )}
      <div className="sm-button-row">
        {!enabled && targetId && !target?.public && (
          <Button
            disabled={busy || !scopes.length}
            onClick={() =>
              void operate(() =>
                applicationClient.configureGistSync(targetId, scopes, true),
              )
            }
          >
            {t.gistSyncEnable}
          </Button>
        )}
        {enabled && targetId && current && (
          <>
            <Button
              disabled={busy}
              onClick={() =>
                void operate(() =>
                  applicationClient.configureGistSync(targetId, [], false),
                )
              }
            >
              {t.gistSyncDisable}
            </Button>
            {!sameRange(scopes, current.scopes) && (
              <Button
                disabled={busy || !scopes.length}
                onClick={() =>
                  void operate(() =>
                    applicationClient.configureGistSync(targetId, scopes, true),
                  )
                }
              >
                {t.gistSyncUpdateRange}
              </Button>
            )}
            {locked ? (
              <Button
                disabled={busy || !password}
                onClick={() =>
                  void operate(async () => {
                    await applicationClient.unlockGistSync(targetId, password);
                    clearPassword();
                  })
                }
              >
                {t.gistSyncUnlock}
              </Button>
            ) : (
              <>
                <Button
                  disabled={busy}
                  onClick={() =>
                    void operate(() => applicationClient.lockGistSync())
                  }
                >
                  {t.gistSyncLock}
                </Button>
                <Button
                  disabled={busy || current.state === 'syncing'}
                  onClick={() =>
                    void operate(() => applicationClient.runGistSync())
                  }
                >
                  {t.gistSyncRun}
                </Button>
              </>
            )}
            {(current.error === 'permission' ||
              error === 'permissionRequired') && (
              <Button disabled={busy} onClick={() => void operate(allowRaw)}>
                {t.gistRawPermission}
              </Button>
            )}
          </>
        )}
        {Boolean(current?.conflictCount) && (
          <a
            href={gistSyncConflictsPage}
            target="_blank"
            rel="noopener noreferrer"
          >
            {t.gistSyncConflicts} ({current?.conflictCount})
          </a>
        )}
      </div>
    </section>
  );
}
