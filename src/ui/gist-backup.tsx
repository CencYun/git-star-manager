import { useEffect, useMemo, useState, type FormEvent } from 'react';
import type {
  BackupDocument,
  BackupMergeStrategy,
  BackupScopeSelection,
  GistBackupStatus,
  GistSummary,
  PlatformAccount,
} from '../application/types';
import { backupScopeSelectionKey } from '../application/backup';
import { applicationClient } from '../runtime/client';
import { errorKey, type TranslationKey } from './i18n';
import { useConfirmation } from './confirmation';
import { Button, Notice } from './primitives';
import { useUI } from './provider';
import { BackupPreviewDetails } from './backup-preview';
import { GistSyncControls, useGistSyncStatus } from './gist-sync';

type ScopeOption = {
  key: string;
  selection: BackupScopeSelection;
  label: string;
};

function scopeLabel(
  selection: BackupScopeSelection,
  labels: ReadonlyMap<string, string>,
  t: ReturnType<typeof useUI>['t'],
) {
  const label = labels.get(backupScopeSelectionKey(selection));
  if (label) return label;
  if (selection.kind === 'pending-account')
    return `${t[selection.platform]} · ${selection.login}`;
  if (selection.kind === 'unclaimed')
    return `${t[selection.platform]} · ${t.unclaimed}`;
  return `${t[selection.platform]} · ${t.platformAccount}`;
}

function restoredScopeLabels(
  document: BackupDocument,
  t: ReturnType<typeof useUI>['t'],
) {
  return [
    ...new Set(
      document.projects.map((project) => {
        const scope = project.scope;
        const identity =
          scope.kind === 'pending-account'
            ? `${scope.login} · ${t.pendingAccount}`
            : scope.kind === 'unclaimed'
              ? t.unclaimed
              : scope.login;
        return `${t[project.repository.platform]} · ${identity}`;
      }),
    ),
  ];
}

function restoredScopeOptions(
  document: BackupDocument,
  accounts: PlatformAccount[],
): BackupScopeSelection[] {
  return document.projects.map(({ repository: { platform }, scope }) => {
    if (scope.kind === 'unclaimed') return { platform, ...scope };
    const account = accounts.find(
      (item) =>
        item.platform === platform &&
        item.platformUserId === scope.platformUserId,
    );
    return account
      ? { kind: 'platform-account', platform, accountId: account.id }
      : {
          kind: 'pending-account',
          platform,
          login: scope.login,
          ...(scope.platformUserId && { platformUserId: scope.platformUserId }),
        };
  });
}

export function GistBackupControls({ scopes }: { scopes: ScopeOption[] }) {
  const { t, preferences, snapshot } = useUI();
  const { confirm, confirmation } = useConfirmation();
  const [backupStatus, setBackupStatus] = useState<GistBackupStatus | null>(
    null,
  );
  const [gists, setGists] = useState<GistSummary[]>([]);
  const [selectedScopeKeys, setSelectedScopeKeys] = useState<string[] | null>(
    null,
  );
  const [token, setToken] = useState('');
  const [password, setPassword] = useState('');
  const [rawAccessRequired, setRawAccessRequired] = useState(false);
  const [allowUnencrypted, setAllowUnencrypted] = useState(false);
  const [strategy, setStrategy] = useState<BackupMergeStrategy>('merge-fields');
  const [restore, setRestore] = useState<{
    document: BackupDocument;
    syncConflictCount?: number;
    preview: Awaited<
      ReturnType<typeof applicationClient.restoreGistBackup>
    >['preview'];
  } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<TranslationKey | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const { status: syncStatus, setStatus: setSyncStatus } = useGistSyncStatus(
    backupStatus?.target?.id ?? null,
  );
  const configuredScopes =
    syncStatus?.enabled && syncStatus.targetId === backupStatus?.target?.id
      ? syncStatus.scopes
      : undefined;
  const scopeOptions = useMemo(() => {
    const options = new Map(scopes.map((option) => [option.key, option]));
    const available = [
      ...(backupStatus?.scopes ?? []),
      ...(configuredScopes ?? []),
      ...(restore
        ? restoredScopeOptions(restore.document, snapshot?.accounts ?? [])
        : []),
    ];
    for (const selection of available) {
      const key = backupScopeSelectionKey(selection);
      if (!options.has(key))
        options.set(key, {
          key,
          selection,
          label: scopeLabel(selection, new Map(), t),
        });
    }
    return [...options.values()];
  }, [scopes, backupStatus, configuredScopes, restore, snapshot, t]);
  const scopeLabels = new Map(
    scopeOptions.map((scope) => [scope.key, scope.label] as const),
  );
  const defaults = configuredScopes ?? backupStatus?.scopes;
  const checkedScopeKeys =
    selectedScopeKeys ??
    (defaults?.length
      ? defaults.map(backupScopeSelectionKey)
      : scopeOptions
          .filter(({ selection }) => selection.platform === 'github')
          .map(({ key }) => key));
  const checkedScopes = new Set(checkedScopeKeys);
  const selectedScopes = scopeOptions
    .filter(({ key }) => checkedScopes.has(key))
    .map(({ selection }) => selection);

  function updateStatus(value: GistBackupStatus) {
    setBackupStatus(value);
    setSelectedScopeKeys(null);
  }

  useEffect(() => {
    let active = true;
    void applicationClient
      .getGistBackupStatus()
      .then((value) => {
        if (active) updateStatus(value);
      })
      .catch((cause: unknown) => {
        if (
          active &&
          (cause instanceof Error ? cause.message !== 'extension-only' : true)
        )
          setError(errorKey(cause));
      });
    return () => {
      active = false;
    };
  }, []);

  async function authorize(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const accessToken = token.trim();
    if (!accessToken) return;
    setBusy('authorize');
    setError(null);
    setMessage(null);
    try {
      const nextStatus =
        await applicationClient.authorizeGistBackup(accessToken);
      if (backupStatus?.identity?.id !== nextStatus.identity?.id) setGists([]);
      setRestore(null);
      setRawAccessRequired(false);
      setPassword('');
      updateStatus(nextStatus);
      setAllowUnencrypted(false);
      setToken('');
    } catch (cause) {
      setError(errorKey(cause));
    } finally {
      setBusy(null);
    }
  }

  async function disconnect() {
    if (!(await confirm(t.gistDisconnectConfirm))) return;
    setBusy('disconnect');
    setError(null);
    setMessage(null);
    try {
      updateStatus(await applicationClient.disconnectGistBackup());
      setGists([]);
      setRestore(null);
      setRawAccessRequired(false);
      setPassword('');
      setAllowUnencrypted(false);
      setMessage(t.gistDisconnectDone);
    } catch (cause) {
      setError(errorKey(cause));
    } finally {
      setBusy(null);
    }
  }

  async function loadGists() {
    setBusy('list');
    setError(null);
    setMessage(null);
    try {
      setGists(await applicationClient.listGists());
    } catch (cause) {
      setError(errorKey(cause));
    } finally {
      setBusy(null);
    }
  }

  async function selectGist(id: string | null) {
    setBusy('select');
    setError(null);
    setMessage(null);
    setRestore(null);
    setRawAccessRequired(false);
    try {
      updateStatus(await applicationClient.selectGist(id));
      setAllowUnencrypted(false);
    } catch (cause) {
      setError(errorKey(cause));
    } finally {
      setBusy(null);
    }
  }

  async function changeUnencrypted(checked: boolean) {
    if (!checked) {
      setAllowUnencrypted(false);
      return;
    }
    if (await confirm(t.gistPlainDisclosure)) setAllowUnencrypted(true);
  }

  async function save(createSeparate: boolean) {
    if (selectedScopes.length === 0) {
      setError(null);
      setMessage(t.gistScopesEmpty);
      return;
    }
    const encrypted = !allowUnencrypted;
    if (encrypted && !password) {
      setError(null);
      setMessage(t.gistPassphraseRequired);
      return;
    }
    if (!encrypted && !createSeparate && backupStatus?.target?.public) {
      setError(null);
      setMessage(t.gistPlainRestricted);
      return;
    }
    if (!encrypted && !(await confirm(t.gistPlainConfirm))) return;
    setBusy('save');
    setError(null);
    setMessage(null);
    try {
      updateStatus(
        await applicationClient.saveGistBackup(
          selectedScopes,
          encrypted ? password : '',
          encrypted,
          createSeparate,
          backupStatus?.target?.id ?? null,
        ),
      );
      setMessage(t.gistBackupDone);
      setRestore(null);
    } catch (cause) {
      setError(errorKey(cause));
    } finally {
      setBusy(null);
      setPassword('');
    }
  }

  async function previewRestore() {
    const gistId = backupStatus?.target?.id;
    if (!gistId) return;
    if (!allowUnencrypted && !password) {
      setError(null);
      setMessage(t.gistPassphraseRequired);
      return;
    }
    setBusy('restore');
    setError(null);
    setMessage(null);
    setRestore(null);
    let keepPassword = false;
    try {
      const access = await applicationClient.getGistBackupReadAccess(gistId);
      if (access.rawRequired && !access.rawAllowed) {
        keepPassword = true;
        setRawAccessRequired(true);
        return;
      }
      setRawAccessRequired(false);
      setRestore(
        await applicationClient.restoreGistBackup(
          gistId,
          password,
          allowUnencrypted,
          strategy,
        ),
      );
    } catch (cause) {
      setError(errorKey(cause));
    } finally {
      setBusy(null);
      if (!keepPassword) setPassword('');
    }
  }

  async function allowRawPermission() {
    setBusy('permission');
    setError(null);
    setMessage(null);
    try {
      await applicationClient.requestGistRawPermission();
      setRawAccessRequired(false);
      setMessage(t.gistRawPermissionGranted);
    } catch (cause) {
      setError(errorKey(cause));
    } finally {
      setBusy(null);
    }
  }

  async function changeStrategy(next: BackupMergeStrategy) {
    setStrategy(next);
    if (!restore) return;
    setBusy('preview');
    setError(null);
    try {
      setRestore({
        ...restore,
        preview: await applicationClient.previewBackup(restore.document, next),
      });
    } catch (cause) {
      setRestore(null);
      setError(errorKey(cause));
    } finally {
      setBusy(null);
    }
  }

  async function confirmRestore() {
    if (
      !restore ||
      restore.syncConflictCount ||
      !(await confirm(t.backupImportConfirm))
    )
      return;
    setBusy('import');
    setError(null);
    setMessage(null);
    try {
      const result = await applicationClient.importBackup(
        restore.document,
        strategy,
      );
      setMessage(
        `${t.backupImportDone}: ${result.added} ${t.backupAdded}, ${result.updated} ${t.backupUpdated}, ${result.ambiguous} ${t.backupAmbiguous}`,
      );
      setRestore(null);
    } catch (cause) {
      setError(errorKey(cause));
    } finally {
      setBusy(null);
    }
  }

  async function download() {
    const gistId = backupStatus?.target?.id;
    if (!gistId) return;
    setBusy('download');
    setError(null);
    setMessage(null);
    try {
      const access = await applicationClient.getGistBackupReadAccess(gistId);
      if (access.rawRequired && !access.rawAllowed) {
        setRawAccessRequired(true);
        return;
      }
      setRawAccessRequired(false);
      const content = await applicationClient.downloadGistBackup(
        gistId,
        password,
      );
      const url = URL.createObjectURL(
        new Blob([content], { type: 'application/json' }),
      );
      const link = window.document.createElement('a');
      link.href = url;
      link.download = `star-manager-gist-backup-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
      setMessage(t.gistDownloadDone);
      setPassword('');
    } catch (cause) {
      setError(errorKey(cause));
    } finally {
      setBusy(null);
    }
  }

  async function deleteRemote() {
    if (!backupStatus?.target) return;
    const target = backupStatus.target;
    const range = backupStatus.scopes.length
      ? backupStatus.scopes.map((scope) => scopeLabel(scope, scopeLabels, t))
      : t.gistScopeUnknown;
    const description = [
      t.gistDeleteConfirm,
      target.url,
      `${t.gistBackupScopes}: ${range}`,
      t.gistDeleteImpact,
    ].join('\n');
    if (!(await confirm(description))) return;
    setBusy('delete');
    setError(null);
    setMessage(null);
    try {
      updateStatus(await applicationClient.deleteGistBackup(target.id));
      setMessage(t.gistDeleteDone);
    } catch (cause) {
      setError(errorKey(cause));
    } finally {
      setBusy(null);
    }
  }

  function formatTime(value: string) {
    return new Intl.DateTimeFormat(preferences.locale, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(value));
  }

  const restoreScopes = restore ? restoredScopeLabels(restore.document, t) : [];
  const selectedGistOption = backupStatus?.target;
  const selectedGistListed = gists.some(
    (gist) => gist.id === selectedGistOption?.id,
  );

  return (
    <section className="sm-accounts" aria-labelledby="gist-backup-title">
      <h2 id="gist-backup-title">{t.gistBackupTitle}</h2>
      <p className="sm-help">{t.gistBackupHelp}</p>
      <form
        className="sm-account-form"
        onSubmit={(event) => void authorize(event)}
      >
        <label htmlFor="gist-token">{t.gistTokenPlaceholder}</label>
        <input
          id="gist-token"
          type="password"
          autoComplete="off"
          value={token}
          disabled={busy !== null}
          onChange={(event) => setToken(event.target.value)}
        />
        <Button type="submit" disabled={busy !== null || !token.trim()}>
          {busy === 'authorize' ? t.gistAuthorizing : t.gistAuthorize}
        </Button>
      </form>
      {backupStatus && (
        <div className="sm-account-list">
          <p>
            {t.gistIdentity}:{' '}
            {backupStatus.identity?.login ?? t.gistNotAuthorized}
          </p>
          {backupStatus.target && (
            <p>
              {t.gistSelect}:{' '}
              <a
                href={backupStatus.target.url}
                target="_blank"
                rel="noopener noreferrer"
              >
                {backupStatus.target.url}
              </a>{' '}
              · {backupStatus.target.public ? t.gistPublic : t.gistSecret}
            </p>
          )}
          <p>
            {t.gistBackupScopes}:{' '}
            {backupStatus.scopes.length
              ? backupStatus.scopes.map((scope) =>
                  scopeLabel(scope, scopeLabels, t),
                )
              : t.gistScopeUnknown}
          </p>
          <p>
            {t.gistLastSuccess}:{' '}
            {backupStatus.lastSuccessAt ? (
              <time dateTime={backupStatus.lastSuccessAt}>
                {formatTime(backupStatus.lastSuccessAt)}
              </time>
            ) : (
              t.gistNeverBackedUp
            )}
          </p>
        </div>
      )}
      <div className="sm-button-row">
        <Button
          disabled={busy !== null || !backupStatus?.identity}
          onClick={() => void loadGists()}
        >
          {busy === 'list' ? t.gistAuthorizing : t.gistList}
        </Button>
        {backupStatus?.identity && (
          <Button disabled={busy !== null} onClick={() => void disconnect()}>
            {t.gistDisconnect}
          </Button>
        )}
      </div>
      {(gists.length > 0 || backupStatus?.target) && (
        <label className="sm-backup-strategy">
          {t.gistSelect}
          <select
            value={backupStatus?.target?.id ?? ''}
            disabled={busy !== null || !backupStatus?.identity}
            onChange={(event) => void selectGist(event.target.value || null)}
          >
            <option value="">{t.gistNoTarget}</option>
            {selectedGistOption && !selectedGistListed && (
              <option value={selectedGistOption.id}>
                {selectedGistOption.owner} · {selectedGistOption.id}
              </option>
            )}
            {gists.map((gist) => (
              <option value={gist.id} key={gist.id}>
                {gist.owner} · {gist.description || gist.id} ·{' '}
                {gist.public ? t.gistPublic : t.gistSecret}
              </option>
            ))}
          </select>
        </label>
      )}
      {backupStatus?.identity && gists.length === 0 && (
        <p className="sm-help">{t.gistNoGists}</p>
      )}
      <fieldset className="sm-backup-scopes" disabled={busy !== null}>
        <legend>{t.gistBackupScopes}</legend>
        {scopeOptions.map((scope) => (
          <label key={scope.key}>
            <input
              type="checkbox"
              checked={checkedScopes.has(scope.key)}
              onChange={(event) => {
                const next = new Set(checkedScopeKeys);
                if (event.target.checked) next.add(scope.key);
                else next.delete(scope.key);
                setSelectedScopeKeys([...next]);
              }}
            />
            {scope.label}
          </label>
        ))}
        {scopes.length === 0 && <p className="sm-help">{t.backupNoScopes}</p>}
      </fieldset>
      {scopes.some((scope) => scope.selection.platform === 'gitee') && (
        <p className="sm-help">{t.gistGiteeLocal}</p>
      )}
      <label className="sm-backup-strategy">
        {t.gistPassphrase}
        <input
          id="gist-backup-passphrase"
          type="password"
          autoComplete="new-password"
          value={password}
          disabled={busy !== null}
          onChange={(event) => setPassword(event.target.value)}
        />
        <span className="sm-help">{t.gistPassphraseHelp}</span>
      </label>
      <label>
        <input
          type="checkbox"
          checked={allowUnencrypted}
          disabled={busy !== null}
          onChange={(event) => void changeUnencrypted(event.target.checked)}
        />
        {t.gistPlainOption}
      </label>
      <p className="sm-help">{t.gistPlainDisclosure}</p>
      <div className="sm-button-row">
        <Button
          disabled={
            busy !== null ||
            !backupStatus?.identity ||
            selectedScopes.length === 0
          }
          onClick={() => void save(false)}
        >
          {t.gistBackup}
        </Button>
        <Button
          disabled={
            busy !== null ||
            !backupStatus?.identity ||
            selectedScopes.length === 0
          }
          onClick={() => void save(true)}
        >
          {t.gistCreateSeparate}
        </Button>
        <Button
          disabled={
            busy !== null || !backupStatus?.identity || !backupStatus?.target
          }
          onClick={() => void previewRestore()}
        >
          {t.gistRestore}
        </Button>
        <Button
          disabled={
            busy !== null || !backupStatus?.identity || !backupStatus?.target
          }
          onClick={() => void download()}
        >
          {t.gistDownload}
        </Button>
        <Button
          variant="danger"
          disabled={
            busy !== null || !backupStatus?.identity || !backupStatus?.target
          }
          onClick={() => void deleteRemote()}
        >
          {t.gistDelete}
        </Button>
      </div>
      <GistSyncControls
        target={backupStatus?.identity ? (selectedGistOption ?? null) : null}
        status={syncStatus}
        setStatus={setSyncStatus}
        scopes={selectedScopes}
        password={password}
        clearPassword={() => setPassword('')}
        disabled={busy !== null}
        allowRaw={allowRawPermission}
      />
      {rawAccessRequired && (
        <div className="sm-backup-preview">
          <p className="sm-help" role="status">
            {t.gistRawPermissionHelp}
          </p>
          <Button
            disabled={busy !== null}
            onClick={() => void allowRawPermission()}
          >
            {t.gistRawPermission}
          </Button>
        </div>
      )}
      {restore && (
        <div className="sm-backup-preview" aria-label={t.backupPreview}>
          <p>
            {t.gistRestoreScopes}:{' '}
            {restoreScopes.join(', ') || t.gistScopeUnknown}
          </p>
          <label className="sm-backup-strategy">
            {t.backupStrategy}
            <select
              value={strategy}
              disabled={busy !== null}
              onChange={(event) =>
                void changeStrategy(event.target.value as BackupMergeStrategy)
              }
            >
              <option value="keep-local">{t.backupKeepLocal}</option>
              <option value="use-import">{t.backupUseImport}</option>
              <option value="merge-fields">{t.backupMergeFields}</option>
            </select>
          </label>
          <BackupPreviewDetails preview={restore.preview} t={t} />
          {Boolean(restore.syncConflictCount) && (
            <Notice danger>{t.gistSyncRestoreConflicts}</Notice>
          )}
          <Button
            variant="primary"
            disabled={busy !== null || Boolean(restore.syncConflictCount)}
            onClick={() => void confirmRestore()}
          >
            {t.backupConfirmImport}
          </Button>
        </div>
      )}
      {error && <Notice danger>{t[error]}</Notice>}
      {message && (
        <p className="sm-help" role="status">
          {message}
        </p>
      )}
      {confirmation}
    </section>
  );
}
