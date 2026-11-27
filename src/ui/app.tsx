import { ArrowUpRight, FolderOpen, Plus, RefreshCw, Star } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import type { PageContext } from '../application/types';
import { applicationClient } from '../runtime/client';
import { errorKey, type TranslationKey } from './i18n';
import { Button, Header, Loading, Notice, PrivacyFooter } from './primitives';
import { ProjectEditor, type EditorHandle } from './project-editor';
import { useUI } from './provider';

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

export function Manager() {
  const { snapshot, t, error, refresh, refreshing } = useUI();
  const [selection, setSelection] = useState<string | null>(() =>
    new URLSearchParams(window.location.search).get('project'),
  );
  const [status, setStatus] = useState(false);
  const editor = useRef<EditorHandle>(null);
  const projects = snapshot?.projects ?? [];
  const project =
    projects.find((item) => item.id === selection) ??
    (selection === null ? projects[0] : undefined);
  const firstProjectId = projects[0]?.id;
  useEffect(() => {
    if (selection === null && firstProjectId) setSelection(firstProjectId);
  }, [selection, firstProjectId]);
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
          <div className="sm-workspace">
            <aside className="sm-sidebar" aria-label={t.library}>
              <div className="sm-list-heading">
                <h2>{t.library}</h2>
                <span className="sm-count">
                  {projects.length} {t.projects}
                </span>
              </div>
              {projects.length ? (
                <ul className="sm-project-list">
                  {projects.map((item) => (
                    <li key={item.id}>
                      <button
                        className={`sm-project-choice ${project?.id === item.id ? 'is-selected' : ''}`}
                        aria-current={
                          project?.id === item.id ? 'true' : undefined
                        }
                        onClick={() => select(item.id)}
                      >
                        <span className="sm-project-choice-name">
                          {item.repository.owner}/{item.repository.name}
                        </span>
                        <span className="sm-project-choice-scope">
                          {item.scope.kind === 'pending-account'
                            ? `${t.pendingAccount} · ${item.scope.login}`
                            : t.unclaimed}
                        </span>
                        <span className="sm-project-choice-preview">
                          {item.record.note ||
                            item.record.explanation ||
                            (item.starState === 'unconfirmed'
                              ? t.unverified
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
                <div className="sm-sidebar-empty">
                  <FolderOpen aria-hidden="true" size={26} />
                  <span>{t.emptyAlternative}</span>
                </div>
              )}
              <AddProject onAdd={select} />
            </aside>
            <section className="sm-detail-panel">
              {project ? (
                <ProjectEditor
                  key={project.id}
                  ref={editor}
                  project={project}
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
  const editor = useRef<EditorHandle>(null);
  const requestedId = new URLSearchParams(window.location.search).get(
    'project',
  );
  const projectId = mode === 'editor' ? requestedId : context?.projectId;
  const project = snapshot?.projects.find((item) => item.id === projectId);

  const loadCurrent = useCallback(async () => {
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
  useEffect(() => {
    if (mode === 'popup') void loadCurrent();
  }, [mode, loadCurrent]);

  const closeEditor = useCallback(async () => {
    if (editor.current && !(await editor.current.canLeave())) return;
    if (window.parent !== window)
      window.parent.postMessage(
        { channel: 'star-manager:editor', type: 'close' },
        'https://github.com',
      );
  }, []);
  useEffect(() => {
    if (mode !== 'editor') return;
    function receive(event: MessageEvent<unknown>) {
      if (
        event.source !== window.parent ||
        event.origin !== 'https://github.com' ||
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
  }, [mode, closeEditor]);

  async function openManager() {
    if (editor.current && !(await editor.current.canLeave())) return;
    setOpening(true);
    setContextError(null);
    try {
      await applicationClient.openManager(project?.id);
    } catch (cause) {
      setContextError(errorKey(cause));
    } finally {
      setOpening(false);
    }
  }

  const reason = context?.reason;
  const waiting = !snapshot || contextLoading;
  return (
    <div className={`sm-app sm-compact sm-${mode}`}>
      <Header compact onClose={mode === 'editor' ? closeEditor : undefined} />
      <main id="main-content" className="sm-compact-main">
        <div className="sm-compact-heading">
          <h1>{mode === 'popup' ? t.popupTitle : t.editorTitle}</h1>
          <span className="sm-local-dot">{t.localOnly}</span>
        </div>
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
        {waiting ? (
          !(error || contextError) && <Loading />
        ) : project ? (
          <ProjectEditor
            key={project.id}
            ref={editor}
            project={project}
            compact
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
      </main>
      <PrivacyFooter />
    </div>
  );
}
