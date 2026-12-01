import { Check, Eraser, Save } from 'lucide-react';
import {
  forwardRef,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useState,
} from 'react';
import type { ProjectRecord, StarProject } from '../application/types';
import { applicationClient } from '../runtime/client';
import { errorKey, type TranslationKey } from './i18n';
import { Button, Notice, RepositoryLink } from './primitives';
import { useUI } from './provider';
import { useConfirmation } from './confirmation';

export interface EditorHandle {
  canLeave(): Promise<boolean>;
}

type Draft = { note: string; explanation: string; tags: string };

export const ProjectEditor = forwardRef<
  EditorHandle,
  {
    project: StarProject;
    compact?: boolean;
    parentOrigin?: 'https://github.com' | 'https://gitee.com';
    onClaimed?: (id: string) => void;
  }
>(function ProjectEditor(
  { project, compact = false, parentOrigin, onClaimed },
  ref,
) {
  const { snapshot, t, preferences } = useUI();
  const { confirm, confirmation } = useConfirmation();
  const [claimAccountId, setClaimAccountId] = useState('');
  const [claiming, setClaiming] = useState(false);
  const id = useId();
  const [base, setBase] = useState<ProjectRecord>(project.record);
  const [draft, setDraft] = useState<Draft>({
    note: project.record.note,
    explanation: project.record.explanation,
    tags: project.record.tags.join(', '),
  });
  const [busy, setBusy] = useState<'save' | 'clear' | 'refresh' | null>(null);
  const [error, setError] = useState<TranslationKey | null>(null);
  const [claimError, setClaimError] = useState<TranslationKey | null>(null);
  const [saved, setSaved] = useState(false);
  const [compared, setCompared] = useState(false);
  const [conflictDetected, setConflictDetected] = useState(false);
  const dirty =
    draft.note !== base.note ||
    draft.explanation !== base.explanation ||
    draft.tags !== base.tags.join(', ');
  const conflict =
    conflictDetected || (dirty && project.record.revision !== base.revision);

  const load = useCallback((record: ProjectRecord) => {
    setBase(record);
    setDraft({
      note: record.note,
      explanation: record.explanation,
      tags: record.tags.join(', '),
    });
    setError(null);
    setCompared(false);
    setConflictDetected(false);
  }, []);

  useEffect(() => {
    if (!dirty && !busy && project.record.revision !== base.revision)
      load(project.record);
  }, [project.record, dirty, busy, base.revision, load]);

  useEffect(() => {
    function beforeUnload(event: BeforeUnloadEvent) {
      if (dirty || busy || claiming) {
        event.preventDefault();
        event.returnValue = '';
      }
    }
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, [dirty, busy, claiming]);

  useEffect(() => {
    if (parentOrigin && window.parent !== window)
      window.parent.postMessage(
        {
          channel: 'star-manager:editor',
          type: 'dirty',
          dirty: dirty || !!busy || claiming,
        },
        parentOrigin,
      );
    return () => {
      if (parentOrigin && window.parent !== window)
        window.parent.postMessage(
          { channel: 'star-manager:editor', type: 'dirty', dirty: false },
          parentOrigin,
        );
    };
  }, [dirty, busy, claiming, parentOrigin]);

  useImperativeHandle(
    ref,
    () => ({
      async canLeave() {
        if (busy || claiming) {
          setError('busy');
          return false;
        }
        return !dirty || (await confirm(t.discardConfirm));
      },
    }),
    [dirty, busy, claiming, t.discardConfirm, confirm],
  );

  async function persist(action: 'save' | 'clear') {
    if (action === 'clear' && !(await confirm(t.clearConfirm))) return;
    setBusy(action);
    setError(null);
    setSaved(false);
    try {
      if (action === 'clear')
        await applicationClient.clearRecord(project.id, base.revision);
      else
        await applicationClient.saveRecord(
          project.id,
          {
            note: draft.note,
            explanation: draft.explanation,
            tags: draft.tags.split(/[,，\n]/u),
          },
          base.revision,
        );
      const stored = applicationClient
        .getSnapshot()
        ?.projects.find((item) => item.id === project.id);
      if (stored) load(stored.record);
      setSaved(true);
    } catch (cause) {
      const key = errorKey(cause);
      setError(key);
      if (key === 'conflict') setConflictDetected(true);
      setCompared(false);
    } finally {
      setBusy(null);
    }
  }

  async function refreshConflict() {
    setBusy('refresh');
    try {
      await applicationClient.refresh();
      setCompared(true);
    } catch (cause) {
      setError(errorKey(cause));
    } finally {
      setBusy(null);
    }
  }

  const claimAccounts =
    snapshot?.accounts.filter(
      (account) =>
        account.connected &&
        account.platform === project.repository.platform &&
        snapshot.projects.some(
          (candidate) =>
            candidate.scope.kind === 'platform-account' &&
            candidate.scope.accountId === account.id &&
            candidate.starState === 'api-confirmed' &&
            ((project.repository.stableId !== null &&
              candidate.repository.stableId === project.repository.stableId) ||
              (candidate.repository.url === project.repository.url &&
                (project.repository.stableId === null ||
                  candidate.repository.stableId === null ||
                  candidate.repository.stableId ===
                    project.repository.stableId))),
        ),
    ) ?? [];

  async function claim() {
    const accountId = claimAccounts.some(
      (account) => account.id === claimAccountId,
    )
      ? claimAccountId
      : claimAccounts[0]?.id;
    if (!accountId || busy || claiming) return;
    if (dirty && !(await confirm(t.discardConfirm))) return;
    setClaiming(true);
    setClaimError(null);
    setError(null);
    try {
      const projectId = await applicationClient.claimProject(
        project.id,
        accountId,
      );
      onClaimed?.(projectId);
    } catch (cause) {
      setClaimError(errorKey(cause));
    } finally {
      setClaiming(false);
    }
  }

  const hasPersonal = !!base.note || !!base.explanation || base.tags.length > 0;
  const scope =
    project.scope.kind === 'pending-account'
      ? `${t.pendingAccount} · ${project.scope.login}`
      : project.scope.kind === 'platform-account'
        ? `${t.platformAccount} · ${project.scope.login}`
        : t.unclaimed;
  const scopeHelp =
    project.scope.kind === 'platform-account'
      ? t.accountScopeDescription
      : project.scope.kind === 'pending-account'
        ? t.scopeDescription
        : t.unclaimedDescription;

  function formatMetadataDate(value: string | null) {
    if (!value) return t.unknownValue;
    const date = new Date(value);
    return Number.isNaN(date.valueOf())
      ? t.unknownValue
      : new Intl.DateTimeFormat(preferences.locale, {
          dateStyle: 'medium',
          timeStyle: 'short',
        }).format(date);
  }

  return (
    <article
      className={`sm-project-editor ${compact ? 'sm-editor-compact' : ''}`}
      aria-labelledby={`${id}-title`}
    >
      <section className="sm-project-identity">
        <h2 id={`${id}-title`}>
          <RepositoryLink
            url={project.repository.url}
          >{`${project.repository.owner}/${project.repository.name}`}</RepositoryLink>
        </h2>
        <div className="sm-badges">
          <span className="sm-badge">{t[project.repository.platform]}</span>
          <span className="sm-badge">{scope}</span>
          <span className="sm-badge">
            {project.starState === 'api-confirmed'
              ? t.apiConfirmed
              : t.apiPending}
          </span>
        </div>
        <p className="sm-status-line">
          {project.starState === 'page-confirmed'
            ? t.pageConfirmed
            : project.starState === 'not-starred'
              ? t.starCancelled
              : project.starState === 'api-confirmed'
                ? t.apiConfirmed
                : t.unverified}
        </p>
        <p className="sm-help">
          {scopeHelp}{' '}
          {project.starState === 'api-confirmed' ? '' : t.apiDescription}
        </p>
      </section>
      {!compact && project.scope.kind !== 'platform-account' && (
        <section className="sm-claim" aria-labelledby={`${id}-claim-title`}>
          <h3 id={`${id}-claim-title`}>{t.claimAccount}</h3>
          <p className="sm-help">{t.claimHelp}</p>
          {claimAccounts.length ? (
            <div className="sm-claim-controls">
              <label htmlFor={`${id}-claim-account`}>{t.claimAccount}</label>
              <select
                id={`${id}-claim-account`}
                value={
                  claimAccounts.some((account) => account.id === claimAccountId)
                    ? claimAccountId
                    : claimAccounts[0]?.id
                }
                disabled={claiming || busy !== null}
                onChange={(event) => setClaimAccountId(event.target.value)}
              >
                {claimAccounts.map((account) => (
                  <option value={account.id} key={account.id}>
                    {account.login}
                  </option>
                ))}
              </select>
              <Button
                variant="primary"
                disabled={claiming || busy !== null}
                onClick={() => void claim()}
              >
                {claiming ? t.claiming : t.claim}
              </Button>
            </div>
          ) : (
            <p className="sm-help" role="status">
              {snapshot?.accounts.some(
                (account) =>
                  account.connected &&
                  account.platform === project.repository.platform,
              )
                ? t.claimWaitSync
                : t.connectAccountFirst}
            </p>
          )}
        </section>
      )}

      <section
        className="sm-platform-description"
        aria-labelledby={`${id}-platform`}
      >
        <h3 id={`${id}-platform`}>{t.platformDescription}</h3>
        <p>{project.repository.platformDescription || t.noDescription}</p>
        <dl className="sm-repository-facts">
          <div>
            <dt>{t.metadataUrl}</dt>
            <dd>
              <RepositoryLink url={project.repository.url}>
                {project.repository.url}
              </RepositoryLink>
            </dd>
          </div>
          <div>
            <dt>{t.metadataStableId}</dt>
            <dd>{project.repository.stableId ?? t.unknownValue}</dd>
          </div>
          <div>
            <dt>{t.metadataTopics}</dt>
            <dd>
              {project.repository.topics === null
                ? t.unknownValue
                : project.repository.topics.join(', ') || t.noTopics}
            </dd>
          </div>
          <div>
            <dt>{t.metadataStarredAt}</dt>
            <dd>
              {project.starredAt ? (
                <time dateTime={project.starredAt}>
                  {formatMetadataDate(project.starredAt)}
                </time>
              ) : (
                t.unknownValue
              )}
            </dd>
          </div>
          <div>
            <dt>{t.metadataUpdatedAt}</dt>
            <dd>
              {project.repository.updatedAt ? (
                <time dateTime={project.repository.updatedAt}>
                  {formatMetadataDate(project.repository.updatedAt)}
                </time>
              ) : (
                t.unknownValue
              )}
            </dd>
          </div>
        </dl>
      </section>

      <form
        className="sm-record-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy && dirty && !conflict) void persist('save');
        }}
      >
        <div>
          <h3>{t.personalHeading}</h3>
          {!compact && <p className="sm-help">{t.personalDescription}</p>}
        </div>
        <fieldset disabled={!!busy} className="sm-fields">
          <div className="sm-field">
            <label htmlFor={`${id}-note`}>
              {t.note}{' '}
              <span className="sm-help" aria-hidden="true">
                {draft.note.length}/2000
              </span>
            </label>
            <textarea
              id={`${id}-note`}
              maxLength={2000}
              rows={compact ? 2 : 3}
              placeholder={t.notePlaceholder}
              value={draft.note}
              onChange={(event) => {
                setDraft({ ...draft, note: event.target.value });
                setSaved(false);
              }}
            />
          </div>
          <div className="sm-field">
            <label htmlFor={`${id}-explanation`}>
              {t.explanation}{' '}
              <span className="sm-help" aria-hidden="true">
                {draft.explanation.length}/20000
              </span>
            </label>
            <textarea
              id={`${id}-explanation`}
              maxLength={20000}
              rows={compact ? 3 : 5}
              placeholder={t.explanationPlaceholder}
              value={draft.explanation}
              onChange={(event) => {
                setDraft({ ...draft, explanation: event.target.value });
                setSaved(false);
              }}
            />
          </div>
          <div className="sm-field">
            <label htmlFor={`${id}-tags`}>{t.tags}</label>
            <textarea
              id={`${id}-tags`}
              rows={2}
              placeholder={t.tagsPlaceholder}
              value={draft.tags}
              aria-describedby={`${id}-tags-help`}
              onChange={(event) => {
                setDraft({ ...draft, tags: event.target.value });
                setSaved(false);
              }}
            />
            <p id={`${id}-tags-help`} className="sm-help">
              {t.tagsHelp}
            </p>
          </div>
        </fieldset>

        {conflict && (
          <Notice danger>
            <p>{t.conflict}</p>
            <Button disabled={!!busy} onClick={() => void refreshConflict()}>
              {t.refreshConflict}
            </Button>
            {compared && (
              <section
                className="sm-conflict-comparison"
                aria-label={t.savedVersion}
              >
                <h4>{t.savedVersion}</h4>
                <dl>
                  <dt>{t.note}</dt>
                  <dd>{project.record.note || t.blank}</dd>
                  <dt>{t.explanation}</dt>
                  <dd>{project.record.explanation || t.blank}</dd>
                  <dt>{t.tags}</dt>
                  <dd>{project.record.tags.join(', ') || t.noTags}</dd>
                </dl>
                <p className="sm-help">{t.conflictHelp}</p>
                <div className="sm-button-row">
                  <Button
                    disabled={!!busy}
                    onClick={() => {
                      setBase(project.record);
                      setError(null);
                      setConflictDetected(false);
                      setCompared(false);
                    }}
                  >
                    {t.keepDraft}
                  </Button>
                  <Button
                    disabled={!!busy}
                    onClick={async () => {
                      if (await confirm(t.discardConfirm)) load(project.record);
                    }}
                  >
                    {t.loadSaved}
                  </Button>
                </div>
              </section>
            )}
          </Notice>
        )}
        {claimError && (
          <Notice danger>
            {
              t[
                claimError === 'conflict'
                  ? 'claimConflict'
                  : claimError === 'claimUnconfirmed'
                    ? 'claimUnconfirmed'
                    : claimError
              ]
            }
          </Notice>
        )}
        {error && error !== 'conflict' && <Notice danger>{t[error]}</Notice>}
        <div className="sm-save-bar">
          <div className="sm-save-state" role="status">
            {dirty ? (
              <span className="sm-dirty">
                {t.unsaved} — {t.pendingEditsWarning}
              </span>
            ) : (
              <span>
                <Check aria-hidden="true" size={14} />
                {saved ? t.saved : t.unchanged}
              </span>
            )}
          </div>
          <div className="sm-button-row">
            <Button
              variant="danger"
              disabled={!!busy || (!hasPersonal && !dirty) || conflict}
              onClick={() => void persist('clear')}
            >
              <Eraser aria-hidden="true" size={15} />
              {busy === 'clear' ? t.clearing : t.clear}
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={!!busy || !dirty || conflict}
            >
              <Save aria-hidden="true" size={15} />
              {busy === 'save' ? t.saving : t.save}
            </Button>
          </div>
        </div>
        <p className="sm-help sm-updated">
          {hasPersonal &&
          base.updatedAt &&
          !Number.isNaN(Date.parse(base.updatedAt))
            ? `${t.updated} ${new Intl.DateTimeFormat(preferences.locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(base.updatedAt))}`
            : t.notSavedYet}
        </p>
      </form>
      {confirmation}
    </article>
  );
});
