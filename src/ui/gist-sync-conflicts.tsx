import { useEffect, useState } from 'react';
import type { GistSyncConflict } from '../application/types';
import { applicationClient } from '../runtime/client';
import { useConfirmation } from './confirmation';
import { gistSyncConflictsPage } from './gist-sync';
import { errorKey, type TranslationKey } from './i18n';
import { Button, Header, Loading, Notice, PrivacyFooter } from './primitives';
import { useUI } from './provider';

function FieldComparison({
  conflict,
  resolve,
  busy,
}: {
  conflict: GistSyncConflict;
  resolve: (version: string) => Promise<void>;
  busy: boolean;
}) {
  const { t } = useUI();
  const fieldLabel =
    t[conflict.field === 'present' ? 'gistSyncRecord' : conflict.field];
  const [selected, setSelected] = useState('');
  const scope =
    conflict.scope.kind === 'unclaimed' ? t.unclaimed : conflict.scope.login;
  const versions = [...conflict.versions].sort(
    (a, b) =>
      Number(b.id === conflict.localVersion) -
      Number(a.id === conflict.localVersion),
  );
  return (
    <section className="sm-backup-preview sm-sync-comparison">
      <h2>{fieldLabel}</h2>
      <p>
        {conflict.repositoryUrl} · {scope}
      </p>
      <fieldset className="sm-backup-scopes" disabled={busy}>
        <legend>{fieldLabel}</legend>
        {versions.map(({ id, value, deleted }) => (
          <label className="sm-sync-version" key={id}>
            <input
              type="radio"
              name={conflict.id}
              checked={selected === id}
              onChange={() => setSelected(id)}
            />
            <span>
              <strong>
                {id === conflict.localVersion
                  ? t.gistSyncLocalVersion
                  : t.gistSyncRemoteVersion}
              </strong>
              <span className="sm-sync-version-value">
                {typeof value === 'boolean'
                  ? t[value ? 'gistSyncKeepRecord' : 'gistSyncRemoveRecord']
                  : deleted
                    ? t.gistSyncEmptyVersion
                    : Array.isArray(value)
                      ? value.join(', ')
                      : value}
              </span>
            </span>
          </label>
        ))}
      </fieldset>
      <Button
        variant="primary"
        disabled={busy || !selected}
        onClick={() => void resolve(selected)}
      >
        {t.gistSyncConfirmChoice}
      </Button>
    </section>
  );
}

export function GistSyncConflictsPage() {
  const { t, snapshot } = useUI();
  const { confirm, confirmation } = useConfirmation();
  const [conflicts, setConflicts] = useState<GistSyncConflict[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<TranslationKey | null>(null);
  const [resolved, setResolved] = useState(false);

  useEffect(() => {
    let active = true;
    void applicationClient
      .getGistSyncConflicts()
      .then((value) => {
        if (active) setConflicts(value);
      })
      .catch((cause: unknown) => {
        if (active) setError(errorKey(cause));
      });
    return () => {
      active = false;
    };
  }, [snapshot]);

  async function resolve(conflict: GistSyncConflict, version: string) {
    if (!(await confirm(t.gistSyncResolutionConfirm))) return;
    setBusy(true);
    setError(null);
    setResolved(false);
    try {
      await applicationClient.resolveGistSyncConflict({
        id: conflict.id,
        version,
      });
      setConflicts(await applicationClient.getGistSyncConflicts());
      setResolved(true);
    } catch (cause) {
      setError(
        cause instanceof Error && cause.message === 'conflict'
          ? 'gistSyncChoiceStale'
          : errorKey(cause),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="sm-app sm-manager">
      <a className="sm-skip-link" href="#main-content">
        {t.skipToContent}
      </a>
      <Header />
      <main
        id="main-content"
        className="sm-manager-main"
        aria-labelledby="sync-conflicts-title"
      >
        <div className="sm-page-heading">
          <div>
            <h1 id="sync-conflicts-title">
              {t.gistSyncConflicts}
              {conflicts?.length ? ` (${conflicts.length})` : ''}
            </h1>
            <p className="sm-muted">{t.gistSyncConflictsHelp}</p>
          </div>
          <a href="manager.html">{t.gistSyncBackToManager}</a>
        </div>
        {error && <Notice danger>{t[error]}</Notice>}
        {resolved && <Notice>{t.gistSyncResolved}</Notice>}
        {!error && !conflicts && <Loading />}
        {conflicts?.length === 0 && <Notice>{t.gistSyncNoConflicts}</Notice>}
        {conflicts?.map((conflict) => (
          <FieldComparison
            key={conflict.id}
            conflict={conflict}
            busy={busy}
            resolve={(version) => resolve(conflict, version)}
          />
        ))}
        {confirmation}
      </main>
      <PrivacyFooter />
    </div>
  );
}

export function isGistSyncConflictsPage() {
  return (
    new URL(gistSyncConflictsPage, window.location.href).search ===
    window.location.search
  );
}
