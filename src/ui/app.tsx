import { ArrowUpRight, FolderOpen, Plus, RefreshCw, Star } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useRef,
  useMemo,
  useState,
  type FormEvent,
} from 'react';
import type {
  AppSnapshot,
  BackupMergeStrategy,
  BackupPreview,
  BackupScopeSelection,
  LocalSearchQuery,
  PageContext,
  Platform,
  StarProject,
} from '../application/types';
import { MAX_BACKUP_BYTES } from '../application/backup';
import { applicationClient } from '../runtime/client';
import { errorKey, type TranslationKey } from './i18n';
import {
  LocalSearchControls,
  LocalSearchResults,
  parseLocalSearchQuery,
  useLocalSearch,
} from './local-search';
import { Button, Header, Loading, Notice, PrivacyFooter } from './primitives';
import { ProjectEditor, type EditorHandle } from './project-editor';
import { useConfirmation } from './confirmation';
import { useUI } from './provider';
import { projectScopeLabel, recentStarredProjects } from './recent-projects';

function AddProject({ onAdd }: { onAdd: (id: string) => void }) {
  const { t } = useUI();
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<TranslationKey | null>(null);
  async function add(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const projectId = await applicationClient.addProject(url);
      setUrl('');
      onAdd(projectId);
    } catch (cause) {
      setError(errorKey(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="sm-add-project">
      <h3>
        <Plus aria-hidden="true" size={16} />
        {t.addTitle}
      </h3>
      <p className="sm-help">{t.addDescription}</p>
      <form
        noValidate
        onSubmit={(event) => void add(event)}
        className="sm-add-form"
      >
        <label htmlFor="repository-url">{t.repositoryUrl}</label>
        <input
          id="repository-url"
          type="url"
          required
          placeholder={t.urlPlaceholder}
          value={url}
          disabled={busy}
          onChange={(event) => setUrl(event.target.value)}
        />
        <Button type="submit" disabled={busy || !url.trim()}>
          <Plus aria-hidden="true" size={15} />
          {busy ? t.adding : t.add}
        </Button>
      </form>
      {error && <Notice danger>{t[error]}</Notice>}
    </section>
  );
}

function PageEnhancementControls() {
  const { preferences, t } = useUI();
  const [busy, setBusy] = useState<Platform | null>(null);
  const [error, setError] = useState<TranslationKey | null>(null);

  async function change(platform: Platform, enabled: boolean) {
    setBusy(platform);
    setError(null);
    try {
      if (!(await applicationClient.setPageEnhancement(platform, enabled)))
        setError('pagePermissionDenied');
    } catch (cause) {
      setError(errorKey(cause));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section
      className="sm-page-enhancements"
      aria-labelledby="page-enhancements-title"
    >
      <h2 id="page-enhancements-title">{t.pageEnhancements}</h2>
      <p className="sm-help">{t.pageEnhancementsHelp}</p>
      <div className="sm-button-row">
        {(['github', 'gitee'] as const).map((platform) => {
          const enabled = preferences.pageEnhancements[platform];
          const action = enabled ? t.disablePageNotes : t.enablePageNotes;
          return (
            <div className="sm-page-enhancement" key={platform}>
              <span>
                {t[platform]} ·{' '}
                {enabled ? t.pageNotesEnabled : t.pageNotesDisabled}
              </span>
              <Button
                disabled={busy !== null}
                aria-label={`${t[platform]} — ${action}`}
                onClick={() => void change(platform, !enabled)}
              >
                {busy === platform ? t.changingPageNotes : action}
              </Button>
            </div>
          );
        })}
      </div>
      {error && <Notice danger>{t[error]}</Notice>}
    </section>
  );
}

function useSyncClock(syncs: AppSnapshot['syncs'] | undefined) {
  const [expired, setExpired] = useState(0);
  useEffect(() => {
    const now = Date.now();
    const leases = Object.values(syncs ?? {})
      .filter((state) => state.status === 'syncing')
      .map((state) => Date.parse(state.leaseUntil ?? ''))
      .filter((until) => until > now);
    if (!leases.length) return;
    // Repaint a stalled worker's lease expiry, never drive background sync here.
    const timer = window.setTimeout(
      () => setExpired((value) => value + 1),
      Math.min(Math.min(...leases) - now + 1, 2_147_483_647),
    );
    return () => window.clearTimeout(timer);
  }, [syncs, expired]);
  return Date.now();
}

function SyncScheduleControls() {
  const { snapshot, t, preferences } = useUI();
  const schedule = snapshot?.syncSchedule;
  const [enabled, setEnabled] = useState(schedule?.enabled ?? false);
  const [interval, setInterval] = useState(
    String(schedule?.intervalMinutes ?? 30),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<TranslationKey | null>(null);
  useEffect(() => {
    setEnabled(schedule?.enabled ?? false);
    setInterval(String(schedule?.intervalMinutes ?? 30));
  }, [schedule?.enabled, schedule?.intervalMinutes]);

  async function save(event: FormEvent) {
    event.preventDefault();
    const minutes = enabled
      ? Number(interval)
      : (schedule?.intervalMinutes ?? 30);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) {
      setError('scheduleInvalid');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await applicationClient.setSyncSchedule({
        enabled,
        intervalMinutes: minutes,
      });
    } catch (cause) {
      setError(errorKey(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="sm-accounts" aria-labelledby="schedule-title">
      <h2 id="schedule-title">{t.scheduleTitle}</h2>
      <p className="sm-help">{t.scheduleHelp}</p>
      <form
        className="sm-claim-controls"
        onSubmit={(event) => void save(event)}
      >
        <label>
          {t.scheduleEnabled}
          <select
            value={String(enabled)}
            disabled={busy}
            onChange={(event) => setEnabled(event.target.value === 'true')}
          >
            <option value="false">{t.scheduleOff}</option>
            <option value="true">{t.scheduleOn}</option>
          </select>
        </label>
        <label>
          {t.scheduleInterval}
          <input
            type="number"
            min={1}
            max={1440}
            step={1}
            required
            value={interval}
            disabled={busy || !enabled}
            onChange={(event) => setInterval(event.target.value)}
          />
        </label>
        <Button type="submit" disabled={busy}>
          {busy ? t.saving : t.scheduleSave}
        </Button>
      </form>
      <p className="sm-help" role="status" aria-label={t.scheduleStatus}>
        {!schedule?.enabled ? (
          t.scheduleDisabled
        ) : schedule.nextRunAt &&
          Number.isFinite(Date.parse(schedule.nextRunAt)) ? (
          <>
            {t.scheduleNext}:{' '}
            <time dateTime={schedule.nextRunAt}>
              {new Intl.DateTimeFormat(preferences.locale, {
                dateStyle: 'medium',
                timeStyle: 'short',
              }).format(new Date(schedule.nextRunAt))}
            </time>
          </>
        ) : (
          t.scheduleWaiting
        )}
      </p>
      {error && <Notice danger>{t[error]}</Notice>}
    </section>
  );
}

function AccountSyncControls() {
  const { snapshot, t, preferences } = useUI();
  const { confirm, confirmation } = useConfirmation();
  const [tokens, setTokens] = useState<Record<Platform, string>>({
    github: '',
    gitee: '',
  });
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<TranslationKey | null>(null);
  const now = useSyncClock(snapshot?.syncs);

  async function connect(platform: Platform) {
    const token = tokens[platform].trim();
    if (!token) return;
    setBusy('connect:' + platform);
    setError(null);
    try {
      await applicationClient.connectAccount(platform, token);
      setTokens((current) => ({ ...current, [platform]: '' }));
    } catch (cause) {
      setError(errorKey(cause));
    } finally {
      setBusy(null);
    }
  }

  async function operate(
    operation: 'sync' | 'disconnect' | 'delete',
    accountId: string,
  ) {
    if (operation === 'delete' && !(await confirm(t.deleteAccountDataConfirm)))
      return;
    setBusy(operation + ':' + accountId);
    setError(null);
    try {
      if (operation === 'sync') await applicationClient.syncAccount(accountId);
      if (operation === 'disconnect')
        await applicationClient.disconnectAccount(accountId);
      if (operation === 'delete')
        await applicationClient.deleteAccountData(accountId);
    } catch (cause) {
      setError(errorKey(cause));
    } finally {
      setBusy(null);
    }
  }

  function syncLabel(accountId: string) {
    const state = snapshot?.syncs[accountId];
    switch (state?.status) {
      case 'syncing':
        return Date.parse(state.leaseUntil ?? '') > now
          ? t.syncing
          : t.syncRecoverable;
      case 'complete':
        return t.accountSyncComplete;
      case 'error':
        return t.accountSyncError;
      case 'unsupported':
        return t.accountSyncUnsupported;
      case 'disconnected':
        return t.disconnected;
      default:
        return t.accountSyncIdle;
    }
  }

  function syncErrorLabel(code: string) {
    const labels: Record<string, string> = {
      network: t.syncErrorNetwork,
      'rate-limited': t.syncErrorRateLimited,
      unauthorized: t.syncErrorUnauthorized,
      permission: t.syncErrorPermission,
      'invalid-response': t.syncErrorInvalidResponse,
      conflict: t.syncErrorConflict,
      unsupported: t.syncErrorUnsupported,
    };
    return labels[code] ?? t.unknownError;
  }

  function syncTime(value: string) {
    const date = new Date(value);
    return Number.isNaN(date.valueOf())
      ? value
      : new Intl.DateTimeFormat(preferences.locale, {
          dateStyle: 'medium',
          timeStyle: 'short',
        }).format(date);
  }

  return (
    <section className="sm-accounts" aria-labelledby="accounts-title">
      <h2 id="accounts-title">{t.accountsTitle}</h2>
      <p className="sm-help">{t.accountsHelp}</p>
      <div className="sm-account-connect">
        {(['github', 'gitee'] as const).map((platform) => (
          <form
            className="sm-account-form"
            key={platform}
            onSubmit={(event) => {
              event.preventDefault();
              void connect(platform);
            }}
          >
            <label htmlFor={`token-${platform}`}>
              {t[platform]} {t.tokenPlaceholder}
            </label>
            <input
              id={`token-${platform}`}
              type="password"
              autoComplete="off"
              placeholder={t.tokenPlaceholder}
              value={tokens[platform]}
              disabled={busy !== null}
              onChange={(event) =>
                setTokens((current) => ({
                  ...current,
                  [platform]: event.target.value,
                }))
              }
            />
            <p className="sm-help">
              {platform === 'github' ? t.githubTokenHelp : t.giteeTokenHelp}
            </p>
            <Button
              type="submit"
              disabled={busy !== null || !tokens[platform].trim()}
            >
              {busy === 'connect:' + platform ? t.connecting : t.connect}
            </Button>
          </form>
        ))}
      </div>
      <div className="sm-account-list">
        {snapshot?.accounts.map((account) => {
          const state = snapshot.syncs[account.id];
          const operation = busy?.split(':')[0];
          return (
            <div className="sm-account-row" key={account.id}>
              <div>
                <strong>
                  {t[account.platform]} · {account.login}
                </strong>
                <p className="sm-help">
                  {account.connected ? t.connected : t.disconnected} ·{' '}
                  {syncLabel(account.id)}
                </p>
                <p className="sm-help">
                  {state?.readCount ?? 0} {t.accountReadCount}
                  {(state?.status === 'syncing' || state?.incomplete) &&
                    ` · ${t.accountSyncPage} ${state.page} · ${t.accountSyncIncomplete}`}
                </p>
                {state?.lastSuccessfulAt && (
                  <p className="sm-help">
                    {t.accountLastSuccessful}:{' '}
                    <time dateTime={state.lastSuccessfulAt}>
                      {syncTime(state.lastSuccessfulAt)}
                    </time>
                  </p>
                )}
                {state?.status === 'error' && state.error && (
                  <p className="sm-account-error" role="status">
                    {syncErrorLabel(state.error)}
                  </p>
                )}
              </div>
              <div className="sm-button-row">
                <Button
                  disabled={
                    !account.connected ||
                    !account.starSyncAvailable ||
                    busy !== null
                  }
                  onClick={() => void operate('sync', account.id)}
                >
                  {operation === 'sync' && busy?.endsWith(account.id)
                    ? t.syncing
                    : account.starSyncAvailable
                      ? t.syncNow
                      : t.accountSyncUnsupported}
                </Button>
                <Button
                  disabled={busy !== null || !account.connected}
                  onClick={() => void operate('disconnect', account.id)}
                >
                  {t.disconnect}
                </Button>
                <Button
                  variant="danger"
                  disabled={busy !== null}
                  onClick={() => void operate('delete', account.id)}
                >
                  {t.deleteAccountData}
                </Button>
              </div>
            </div>
          );
        })}
      </div>
      {error && <Notice danger>{t[error]}</Notice>}
      {confirmation}
    </section>
  );
}

function BackupControls({ snapshot }: { snapshot: AppSnapshot }) {
  const { t } = useUI();
  const { confirm, confirmation } = useConfirmation();
  const [selectedScopes, setSelectedScopes] = useState<string[] | null>(null);
  const [document, setDocument] = useState<unknown>(null);
  const [strategy, setStrategy] = useState<BackupMergeStrategy>('merge-fields');
  const [preview, setPreview] = useState<BackupPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const scopes = useMemo(() => {
    const entries = new Map<
      string,
      { selection: BackupScopeSelection; label: string }
    >();
    for (const project of snapshot.projects) {
      const platform = project.repository.platform;
      const selection: BackupScopeSelection =
        project.scope.kind === 'platform-account'
          ? {
              platform,
              kind: 'platform-account',
              accountId: project.scope.accountId,
            }
          : project.scope.kind === 'pending-account'
            ? {
                platform,
                kind: 'pending-account',
                login: project.scope.login,
                ...(project.scope.platformUserId
                  ? { platformUserId: project.scope.platformUserId }
                  : {}),
              }
            : { platform, kind: 'unclaimed', id: project.scope.id };
      const key = JSON.stringify(selection);
      entries.set(key, {
        selection,
        label: `${t[platform]} · ${projectScopeLabel(project.scope, t)}`,
      });
    }
    return [...entries.entries()].map(([key, value]) => ({ key, ...value }));
  }, [snapshot.projects, t]);

  async function exportSelected() {
    const selection = scopes
      .filter(
        (scope) =>
          selectedScopes === null || selectedScopes.includes(scope.key),
      )
      .map((scope) => scope.selection);
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const backup = await applicationClient.exportBackup(selection);
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(backup)], { type: 'application/json' }),
      );
      const link = window.document.createElement('a');
      link.href = url;
      link.download = `star-manager-backup-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
      setStatus(t.backupExportDone);
    } catch (cause) {
      setError(
        cause instanceof Error && cause.message === 'invalid'
          ? t.backupInvalid
          : t[errorKey(cause)],
      );
    } finally {
      setBusy(false);
    }
  }

  async function readBackup(file: File) {
    setBusy(true);
    setError(null);
    setStatus(null);
    setPreview(null);
    try {
      if (file.size > MAX_BACKUP_BYTES) throw new Error('invalid');
      const parsed: unknown = JSON.parse(await file.text());
      const next = await applicationClient.previewBackup(parsed, strategy);
      setDocument(parsed);
      setPreview(next);
    } catch (cause) {
      setDocument(null);
      setError(
        cause instanceof SyntaxError ||
          (cause instanceof Error && cause.message === 'invalid')
          ? t.backupInvalid
          : t[errorKey(cause)],
      );
    } finally {
      setBusy(false);
    }
  }

  async function changeStrategy(next: BackupMergeStrategy) {
    setStrategy(next);
    if (document === null) return;
    setBusy(true);
    setError(null);
    try {
      setPreview(await applicationClient.previewBackup(document, next));
    } catch (cause) {
      setPreview(null);
      setError(
        cause instanceof Error && cause.message === 'invalid'
          ? t.backupInvalid
          : t[errorKey(cause)],
      );
    } finally {
      setBusy(false);
    }
  }

  async function importConfirmed() {
    if (
      document === null ||
      !preview ||
      !(await confirm(t.backupImportConfirm))
    )
      return;
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const result = await applicationClient.importBackup(document, strategy);
      setStatus(
        `${t.backupImportDone}: ${result.added} ${t.backupAdded}, ${result.updated} ${t.backupUpdated}, ${result.ambiguous} ${t.backupAmbiguous}`,
      );
      setDocument(null);
      setPreview(null);
    } catch (cause) {
      setError(
        cause instanceof Error && cause.message === 'invalid'
          ? t.backupInvalid
          : t[errorKey(cause)],
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="sm-accounts sm-backup" aria-labelledby="backup-title">
      <h2 id="backup-title">{t.backupTitle}</h2>
      <p className="sm-help">{t.backupHelp}</p>
      <fieldset
        className="sm-backup-scopes"
        disabled={busy || scopes.length === 0}
      >
        <legend>{t.backupScopes}</legend>
        {scopes.map((scope) => (
          <label key={scope.key}>
            <input
              type="checkbox"
              checked={
                selectedScopes === null || selectedScopes.includes(scope.key)
              }
              onChange={() =>
                setSelectedScopes((current) => {
                  const values = new Set(
                    current ?? scopes.map((item) => item.key),
                  );
                  if (values.has(scope.key)) values.delete(scope.key);
                  else values.add(scope.key);
                  return [...values];
                })
              }
            />
            {scope.label}
          </label>
        ))}
        {!scopes.length && <p className="sm-help">{t.backupNoScopes}</p>}
      </fieldset>
      <div className="sm-button-row">
        <Button
          disabled={busy || scopes.length === 0 || selectedScopes?.length === 0}
          onClick={() => void exportSelected()}
        >
          {t.backupExport}
        </Button>
        <label className="sm-backup-file">
          {t.backupChooseFile}
          <input
            type="file"
            accept="application/json,.json"
            disabled={busy}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (file) void readBackup(file);
            }}
          />
        </label>
      </div>
      {document !== null && (
        <>
          <label className="sm-backup-strategy">
            {t.backupStrategy}
            <select
              value={strategy}
              disabled={busy}
              onChange={(event) =>
                void changeStrategy(event.target.value as BackupMergeStrategy)
              }
            >
              <option value="keep-local">{t.backupKeepLocal}</option>
              <option value="use-import">{t.backupUseImport}</option>
              <option value="merge-fields">{t.backupMergeFields}</option>
            </select>
          </label>
          {preview && (
            <div className="sm-backup-preview" aria-label={t.backupPreview}>
              <p>
                {t.backupVersion}: {preview.version} · {t.backupAdded}:{' '}
                {preview.counts.added} · {t.backupMatched}:{' '}
                {preview.counts.matched} · {t.backupAmbiguous}:{' '}
                {preview.counts.ambiguous}
              </p>
              <ul>
                {preview.items.map((item) => (
                  <li key={item.index}>
                    <strong>
                      {item.repository.owner}/{item.repository.name}
                    </strong>{' '}
                    ·{' '}
                    {item.status === 'new'
                      ? t.backupNew
                      : item.status === 'matched'
                        ? t.backupMatched
                        : t.backupAmbiguous}
                    {item.reason === 'tags-limit' && (
                      <p className="sm-help">{t.backupTagLimit}</p>
                    )}
                    {item.differences.map((difference) => (
                      <p className="sm-help" key={difference.field}>
                        {t[difference.field]} · {t.backupLocal}:{' '}
                        {JSON.stringify(difference.local)} · {t.backupImported}:{' '}
                        {JSON.stringify(difference.imported)} · {t.backupResult}
                        : {JSON.stringify(difference.result)}
                      </p>
                    ))}
                  </li>
                ))}
              </ul>
              <Button
                variant="primary"
                disabled={busy}
                onClick={() => void importConfirmed()}
              >
                {t.backupConfirmImport}
              </Button>
            </div>
          )}
        </>
      )}
      {error && <Notice danger>{error}</Notice>}
      {status && (
        <p className="sm-help" role="status">
          {status}
        </p>
      )}
      {confirmation}
    </section>
  );
}

function RecentProjects({
  title,
  projects,
  empty,
  selectedId,
  starred = false,
  onSelect,
}: {
  title: string;
  projects: StarProject[];
  empty: string;
  selectedId: string | undefined | null;
  starred?: boolean;
  onSelect: (id: string) => void;
}) {
  const { t, preferences } = useUI();
  return (
    <section className="sm-recent-projects" aria-label={title}>
      <h2>{title}</h2>
      {projects.length ? (
        <ul className="sm-project-list">
          {projects.map((item) => {
            const timestamp = starred ? item.starredAt : item.record.updatedAt;
            return (
              <li key={item.id}>
                <button
                  className={`sm-project-choice ${selectedId === item.id ? 'is-selected' : ''}`}
                  aria-current={selectedId === item.id ? 'true' : undefined}
                  onClick={() => onSelect(item.id)}
                >
                  <span className="sm-project-choice-name">
                    {item.repository.owner}/{item.repository.name}
                  </span>
                  <span className="sm-project-choice-scope">
                    <span className="sm-badge">
                      {t[item.repository.platform]}
                    </span>{' '}
                    {projectScopeLabel(item.scope, t)}
                  </span>
                  {timestamp && !Number.isNaN(Date.parse(timestamp)) && (
                    <time className="sm-help" dateTime={timestamp}>
                      {new Intl.DateTimeFormat(preferences.locale, {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      }).format(new Date(timestamp))}
                    </time>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="sm-help">{empty}</p>
      )}
    </section>
  );
}

function readManagerSearch(): {
  query?: LocalSearchQuery;
  error: TranslationKey | null;
} {
  const raw = new URLSearchParams(window.location.search).get('search');
  if (raw === null) return { error: null };
  try {
    return { query: parseLocalSearchQuery(raw), error: null };
  } catch {
    return { error: 'searchInvalid' };
  }
}

export function Manager() {
  const { snapshot, t, error, refresh, refreshing } = useUI();
  const [selection, setSelection] = useState<string | null>(() =>
    new URLSearchParams(window.location.search).get('project'),
  );
  const [status, setStatus] = useState(false);
  const [searchInput] = useState(readManagerSearch);
  const editor = useRef<EditorHandle>(null);
  const projects = snapshot?.projects ?? [];
  const search = useLocalSearch({
    snapshot,
    initialQuery: searchInput.query,
    initialError: searchInput.error,
    beforeQueryChange: async (preview) =>
      !selection ||
      preview.projectIds.includes(selection) ||
      !editor.current ||
      (await editor.current.canLeave()),
    onQueryChange: (query, result) => {
      const url = new URL(window.location.href);
      if (selection && !result.projectIds.includes(selection)) {
        const nextId = result.projectIds[0] ?? null;
        setSelection(nextId);
        if (nextId) url.searchParams.set('project', nextId);
        else url.searchParams.delete('project');
      }
      url.searchParams.set('search', JSON.stringify(query));
      window.history.replaceState(null, '', url);
      setStatus(false);
    },
  });
  const visibleProjects = search.result?.projects ?? [];
  const project =
    projects.find((item) => item.id === selection) ??
    (selection === null ? visibleProjects[0] : undefined);
  const firstProjectId = visibleProjects[0]?.id;
  useEffect(() => {
    if (selection === null && firstProjectId) setSelection(firstProjectId);
  }, [selection, firstProjectId]);
  useEffect(() => {
    void applicationClient.syncOnOpen().catch(() => undefined);
  }, []);
  async function select(id: string) {
    if (
      id === project?.id ||
      !editor.current ||
      (await editor.current.canLeave())
    ) {
      setSelection(id);
      const url = new URL(window.location.href);
      url.searchParams.set('project', id);
      window.history.replaceState(null, '', url);
      setStatus(false);
    }
  }
  async function refreshList() {
    await refresh();
    setStatus(true);
  }

  return (
    <div className="sm-app sm-manager">
      <a className="sm-skip-link" href="#main-content">
        {t.skipToContent}
      </a>
      <Header />
      <main id="main-content" className="sm-manager-main">
        <div className="sm-page-heading">
          <div>
            <div className="sm-eyebrow">{t.localOnly}</div>
            <h1>{t.managerTitle}</h1>
            <p className="sm-muted">{t.managerIntro}</p>
          </div>
          <Button
            disabled={refreshing || !snapshot}
            onClick={() => void refreshList()}
          >
            <RefreshCw
              aria-hidden="true"
              size={15}
              className={refreshing ? 'sm-spin' : ''}
            />
            {t.refresh}
          </Button>
        </div>
        {snapshot && <PageEnhancementControls />}
        {snapshot && <AccountSyncControls />}
        {snapshot && <SyncScheduleControls />}
        {snapshot && <BackupControls snapshot={snapshot} />}
        {error && (
          <Notice danger>
            {t[error]}
            <Button disabled={refreshing} onClick={() => void refresh()}>
              {t.retry}
            </Button>
          </Notice>
        )}
        {status && !error && (
          <p className="sm-help" role="status">
            {t.refreshKept}
          </p>
        )}
        {!snapshot ? (
          !error && <Loading />
        ) : (
          <>
            <LocalSearchControls state={search} snapshot={snapshot} />
            <div className="sm-workspace">
              <aside className="sm-sidebar" aria-label={t.library}>
                <div className="sm-list-heading">
                  <h2>{t.library}</h2>
                  {search.result && !search.loading && !search.error && (
                    <span className="sm-count">
                      {search.result.total} {t.projects}
                    </span>
                  )}
                </div>
                {search.error ? null : search.loading ? (
                  <p className="sm-help sm-sidebar-message" role="status">
                    {t.searching}
                  </p>
                ) : visibleProjects.length ? (
                  <ul className="sm-project-list" aria-busy={search.loading}>
                    {visibleProjects.map((item) => (
                      <li key={item.id}>
                        <button
                          className={`sm-project-choice ${project?.id === item.id ? 'is-selected' : ''}`}
                          aria-current={
                            project?.id === item.id ? 'true' : undefined
                          }
                          onClick={() => void select(item.id)}
                        >
                          <span className="sm-project-choice-name">
                            {item.repository.owner}/{item.repository.name}
                          </span>
                          <span className="sm-project-choice-scope">
                            <span className="sm-badge">
                              {t[item.repository.platform]}
                            </span>{' '}
                            {projectScopeLabel(item.scope, t)}
                          </span>
                          <span className="sm-project-choice-preview">
                            {item.record.note ||
                              item.record.explanation ||
                              (item.starState === 'not-starred'
                                ? t.starCancelled
                                : item.starState === 'unconfirmed'
                                  ? t.unverified
                                  : item.starState === 'api-confirmed'
                                    ? t.apiConfirmed
                                    : t.apiPending)}
                          </span>
                          {item.record.tags.length > 0 && (
                            <span className="sm-list-tags">
                              {item.record.tags.slice(0, 3).map((tag) => (
                                <span className="sm-tag" key={tag}>
                                  {tag}
                                </span>
                              ))}
                              {item.record.tags.length > 3 && (
                                <span>+{item.record.tags.length - 3}</span>
                              )}
                            </span>
                          )}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="sm-sidebar-empty" role="status">
                    <FolderOpen aria-hidden="true" size={26} />
                    <span>
                      {search.error
                        ? t[search.error]
                        : search.result
                          ? t.searchNoMatches
                          : t.emptyAlternative}
                    </span>
                  </div>
                )}
                <AddProject onAdd={select} />
              </aside>
              <section className="sm-detail-panel">
                {project &&
                  search.result &&
                  !visibleProjects.some((item) => item.id === project.id) && (
                    <Notice>{t.hiddenSelectedProject}</Notice>
                  )}
                {project ? (
                  <ProjectEditor
                    key={project.id}
                    ref={editor}
                    project={project}
                    onClaimed={(id) => {
                      setSelection(id);
                      const url = new URL(window.location.href);
                      url.searchParams.set('project', id);
                      window.history.replaceState(null, '', url);
                    }}
                  />
                ) : selection ? (
                  <div className="sm-empty-state">
                    <Notice>{t.missingProject}</Notice>
                  </div>
                ) : (
                  <div className="sm-empty-state">
                    <span className="sm-empty-symbol">
                      <Star aria-hidden="true" size={32} />
                    </span>
                    <h2>{t.emptyTitle}</h2>
                    <p>{t.emptyBody}</p>
                    <p className="sm-workflow">{t.localWorkflow}</p>
                    <p className="sm-help">{t.emptyAlternative}</p>
                  </div>
                )}
              </section>
            </div>
          </>
        )}
      </main>
      <PrivacyFooter />
    </div>
  );
}

export function CompactSurface({ mode }: { mode: 'popup' | 'editor' }) {
  const { snapshot, t, error, refresh, refreshing } = useUI();
  const [context, setContext] = useState<PageContext | null>(null);
  const [contextError, setContextError] = useState<TranslationKey | null>(null);
  const [contextLoading, setContextLoading] = useState(mode === 'popup');
  const [opening, setOpening] = useState(false);
  const [recentSelection, setRecentSelection] = useState<string | null>(null);
  const editor = useRef<EditorHandle>(null);
  const now = useSyncClock(snapshot?.syncs);
  const query = new URLSearchParams(window.location.search);
  const requestedId = query.get('project');
  const requestedOrigin = query.get('parentOrigin');
  const parentOrigin =
    mode === 'editor' &&
    (requestedOrigin === 'https://github.com' ||
      requestedOrigin === 'https://gitee.com')
      ? requestedOrigin
      : undefined;
  const projectId =
    mode === 'editor' ? requestedId : (recentSelection ?? context?.projectId);
  const project = snapshot?.projects.find((item) => item.id === projectId);
  const recentModified = useMemo(
    () =>
      (snapshot?.projects ?? [])
        .filter(
          (item) =>
            item.record.revision > 0 && item.starState !== 'not-starred',
        )
        .sort(
          (a, b) =>
            Date.parse(b.record.updatedAt) - Date.parse(a.record.updatedAt),
        )
        .slice(0, 5),
    [snapshot],
  );
  const recentStarred = useMemo(
    () => recentStarredProjects(snapshot?.projects ?? []),
    [snapshot],
  );

  async function selectRecent(id: string | null) {
    if (id === recentSelection) return;
    if (editor.current && !(await editor.current.canLeave())) return;
    setRecentSelection(id);
  }

  const loadCurrent = useCallback(async () => {
    if (editor.current && !(await editor.current.canLeave())) return;
    setContextLoading(true);
    setContextError(null);
    try {
      const next = await applicationClient.getCurrentProject();
      await refresh();
      setContext(next);
    } catch (cause) {
      setContextError(errorKey(cause));
    } finally {
      setContextLoading(false);
    }
  }, [refresh]);
  const popupSearch = useLocalSearch({
    snapshot,
    enabled: mode === 'popup',
  });
  useEffect(() => {
    if (mode === 'popup') void loadCurrent();
  }, [mode, loadCurrent]);

  const closeEditor = useCallback(async () => {
    if (editor.current && !(await editor.current.canLeave())) return;
    if (parentOrigin && window.parent !== window)
      window.parent.postMessage(
        { channel: 'star-manager:editor', type: 'close' },
        parentOrigin,
      );
  }, [parentOrigin]);
  useEffect(() => {
    if (mode !== 'editor' || !parentOrigin) return;
    function receive(event: MessageEvent<unknown>) {
      if (
        event.source !== window.parent ||
        event.origin !== parentOrigin ||
        typeof event.data !== 'object' ||
        event.data === null
      )
        return;
      const message = event.data as { channel?: unknown; type?: unknown };
      if (
        message.channel === 'star-manager:editor' &&
        message.type === 'request-close'
      )
        void closeEditor();
    }
    function keydown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !document.querySelector('dialog[open]')) {
        event.preventDefault();
        void closeEditor();
      }
    }
    window.addEventListener('message', receive);
    window.addEventListener('keydown', keydown);
    return () => {
      window.removeEventListener('message', receive);
      window.removeEventListener('keydown', keydown);
    };
  }, [mode, parentOrigin, closeEditor]);

  async function openManager(query?: LocalSearchQuery) {
    if (editor.current && !(await editor.current.canLeave())) return;
    setOpening(true);
    setContextError(null);
    try {
      await applicationClient.openManager(
        query ? undefined : project?.id,
        query,
      );
    } catch (cause) {
      setContextError(errorKey(cause));
    } finally {
      setOpening(false);
    }
  }

  async function openFullSearch() {
    const query = popupSearch.result?.query;
    if (!query) return;
    await openManager(query);
  }

  const reason = context?.reason;
  const waiting = !snapshot || contextLoading;
  const syncStatusText = {
    'not-connected': t.syncNotConnected,
    syncing: Object.values(snapshot?.syncs ?? {}).some(
      (state) =>
        state.status === 'syncing' && Date.parse(state.leaseUntil ?? '') > now,
    )
      ? t.syncing
      : t.syncRecoverable,
    complete: t.accountSyncComplete,
    incomplete: t.accountSyncIncomplete,
    error: t.accountSyncError,
  };
  return (
    <div className={`sm-app sm-compact sm-${mode}`}>
      <Header compact onClose={mode === 'editor' ? closeEditor : undefined} />
      <main id="main-content" className="sm-compact-main">
        <div className="sm-compact-heading">
          <h1>{mode === 'popup' ? t.popupTitle : t.editorTitle}</h1>
          <span className="sm-local-dot">{t.localOnly}</span>
        </div>
        {mode === 'popup' && snapshot && (
          <p
            className="sm-help sm-popup-status"
            role="status"
            aria-label={t.syncStatus}
          >
            {syncStatusText[snapshot.syncStatus]}
          </p>
        )}
        {mode === 'popup' && (
          <Button
            className="sm-current-repository"
            aria-pressed={recentSelection === null}
            disabled={contextLoading}
            aria-busy={contextLoading}
            onClick={() => void selectRecent(null)}
          >
            {t.currentRepository}
          </Button>
        )}
        {(error || contextError) && (
          <Notice danger>
            {t[contextError ?? error ?? 'unknownError']}
            <Button
              disabled={refreshing || contextLoading}
              onClick={() => {
                if (mode === 'popup') void loadCurrent();
                else void refresh();
              }}
            >
              {t.retry}
            </Button>
          </Notice>
        )}
        {mode === 'popup' && snapshot && (
          <>
            <LocalSearchControls
              state={popupSearch}
              snapshot={snapshot}
              mode="popup"
              onOpenFullResults={openFullSearch}
            />
            <LocalSearchResults
              state={popupSearch}
              selectedId={projectId ?? null}
              onSelect={selectRecent}
            />
          </>
        )}
        {waiting ? (
          !(error || contextError) && <Loading />
        ) : project ? (
          <ProjectEditor
            key={project.id}
            ref={editor}
            project={project}
            compact
            parentOrigin={parentOrigin}
          />
        ) : (
          <div className="sm-compact-fallback">
            <FolderOpen aria-hidden="true" size={30} />
            <p>
              {mode === 'editor' || reason === 'ready'
                ? t.missingProject
                : reason === 'unsupported'
                  ? t.unsupported
                  : reason === 'not-starred'
                    ? t.notStarred
                    : t.unrecognized}
            </p>
          </div>
        )}
        {mode === 'popup' && project && (
          <p className="sm-help sm-popup-hint">{t.popupHint}</p>
        )}
        <Button
          className="sm-open-manager"
          disabled={opening}
          onClick={() => void openManager()}
        >
          {t.openManager}
          <ArrowUpRight aria-hidden="true" size={16} />
        </Button>
        {mode === 'popup' && snapshot && (
          <>
            <RecentProjects
              title={t.recentlyModified}
              projects={recentModified}
              empty={t.noRecentRecords}
              selectedId={projectId}
              onSelect={(id) => void selectRecent(id)}
            />
            <RecentProjects
              title={t.recentlyStarred}
              projects={recentStarred}
              empty={t.noKnownStars}
              selectedId={projectId}
              starred
              onSelect={(id) => void selectRecent(id)}
            />
          </>
        )}
      </main>
      <PrivacyFooter />
    </div>
  );
}
