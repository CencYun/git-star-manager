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
  }
>(function ProjectEditor({ project, compact = false, parentOrigin }, ref) {
  const { t, preferences } = useUI();
  const { confirm, confirmation } = useConfirmation();
  const id = useId();
  const [base, setBase] = useState<ProjectRecord>(project.record);
  const [draft, setDraft] = useState<Draft>({
    note: project.record.note,
    explanation: project.record.explanation,
    tags: project.record.tags.join(', '),
  });
  const [busy, setBusy] = useState<'save' | 'clear' | 'refresh' | null>(null);
  const [error, setError] = useState<TranslationKey | null>(null);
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
      if (dirty || busy) {
        event.preventDefault();
        event.returnValue = '';
      }
    }
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, [dirty, busy]);

  useEffect(() => {
    if (parentOrigin && window.parent !== window)
      window.parent.postMessage(
        {
          channel: 'star-manager:editor',
          type: 'dirty',
          dirty: dirty || !!busy,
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
  }, [dirty, busy, parentOrigin]);

  useImperativeHandle(
    ref,
    () => ({
      async canLeave() {
        if (busy) {
          setError('busy');
          return false;
        }
        return !dirty || (await confirm(t.discardConfirm));
      },
    }),
    [dirty, busy, t.discardConfirm, confirm],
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

  const hasPersonal = !!base.note || !!base.explanation || base.tags.length > 0;
  const scope =
    project.scope.kind === 'pending-account'
      ? `${t.pendingAccount} · ${project.scope.login}`
      : t.unclaimed;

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
          <span className="sm-badge">{t.apiPending}</span>
        </div>
        <p className="sm-status-line">
          {project.starState === 'page-confirmed'
            ? t.pageConfirmed
            : project.starState === 'not-starred'
              ? t.starCancelled
              : t.unverified}
        </p>
        <p className="sm-help">
          {project.scope.kind === 'pending-account'
            ? t.scopeDescription
            : t.unclaimedDescription}{' '}
          {t.apiDescription}
        </p>
      </section>

      <section
        className="sm-platform-description"
        aria-labelledby={`${id}-platform`}
      >
        <h3 id={`${id}-platform`}>{t.platformDescription}</h3>
        <p>{project.repository.platformDescription || t.noDescription}</p>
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
