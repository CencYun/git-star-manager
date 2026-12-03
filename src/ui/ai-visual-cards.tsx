import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import type { AiProfile } from '../application/ai-chat-types';
import type { AiImage } from '../application/ai-image';
import type { AiProjectRef } from '../application/ai-tools';
import {
  aiImagesEndpoint,
  aiVisualFields,
  type AiVisualCard,
  type AiVisualFields,
  type AiVisualImage,
  type AiVisualJob,
  type DetachedVisualCard,
  type AiVisualOutcome,
  type AiVisualRequest,
} from '../application/ai-visual-types';
import { applicationClient } from '../runtime/client';
import {
  AiImageExport,
  AiImagePicker,
  AiImagePreview,
} from './ai-image-picker';
import { useConfirmation } from './confirmation';
import { aiErrorKey, type TranslationKey } from './i18n';
import { Button, Loading, Notice } from './primitives';
import { useUI } from './provider';

const chat = applicationClient.aiChat;

export function AiVisualCards({
  active,
  profile,
  projects,
  initialProject,
  disabled,
  onBusy,
}: {
  active: boolean;
  profile?: AiProfile;
  projects?: AiProjectRef[];
  initialProject: string;
  disabled: boolean;
  onBusy(busy: boolean): void;
}) {
  const { t } = useUI();
  const { confirm, confirmation } = useConfirmation();
  const [chosenProject, setChosenProject] = useState(initialProject);
  const [detachedCards, setDetachedCards] = useState<DetachedVisualCard[]>([]);
  const isProject = Boolean(projects?.some(({ id }) => id === chosenProject));
  const isDetached =
    !isProject &&
    detachedCards.some(({ projectId }) => projectId === chosenProject);
  const projectId = isProject || isDetached ? chosenProject : '';
  const [operation, setOperation] =
    useState<AiVisualRequest['kind']>('generate');
  const [data, setData] = useState<{
    projectId: string;
    fields: AiVisualFields | null;
    card: AiVisualCard | null;
  } | null>(null);
  const [version, setVersion] = useState(0);
  const [jobStatus, setJobStatus] = useState<{
    projectId: string;
    job: AiVisualJob | null;
  } | null>(null);
  const [fields, setFields] = useState<(typeof aiVisualFields)[number][]>([]);
  const [instruction, setInstruction] = useState('');
  const [source, setSource] = useState<AiImage | null>(null);
  const [reading, setReading] = useState(false);
  const setImageReading = useCallback(
    (busy: boolean) => {
      setReading(busy);
      onBusy(busy);
    },
    [onBusy],
  );
  const [preview, setPreview] = useState<AiVisualImage | null>(null);
  const [working, setWorking] = useState(false);
  const [running, setRunning] = useState<{
    id: string;
    profile: AiProfile;
  } | null>(null);
  const cancelled = useRef(false);
  const [outcome, setOutcome] = useState<AiVisualOutcome['status'] | null>(
    null,
  );
  const [error, setError] = useState<TranslationKey | null>(null);
  const [notice, setNotice] = useState<TranslationKey | null>(null);
  const selected = data?.projectId === projectId ? data : null;
  const job = jobStatus?.projectId === projectId ? jobStatus?.job : null;
  const runningId =
    running?.id ?? (job?.status === 'running' ? job.requestId : undefined);
  const locked = disabled || working || Boolean(runningId);
  const target = running?.profile ?? profile;
  const endpoint = target && aiImagesEndpoint(target.endpoint, operation);
  const requestReady =
    operation === 'generate' ? fields.length > 0 : source && instruction.trim();

  useEffect(() => {
    if (!active) return;
    let live = true;
    function load() {
      void chat.detachedVisualCards().then(
        (cards) => {
          if (live) setDetachedCards(cards);
        },
        (cause: unknown) => {
          if (live) setError(aiErrorKey(cause));
        },
      );
    }
    load();
    window.addEventListener('focus', load);
    return () => {
      live = false;
      window.removeEventListener('focus', load);
    };
  }, [active, version]);

  useEffect(() => {
    if (!active || !projectId || !isProject) return;
    let live = true;
    let timer: number | undefined;
    async function load() {
      try {
        const job = await chat.visualJob(projectId);
        if (!live) return;
        setJobStatus({ projectId, job });
        if (job?.status === 'running')
          timer = window.setTimeout(() => void load(), 500);
      } catch (cause) {
        if (live) setError(aiErrorKey(cause));
      }
    }
    void load();
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [active, isProject, projectId, running]);

  useEffect(() => {
    if (!active || !projectId) return;
    let live = true;
    void Promise.all([
      isProject ? chat.visualCardFields(projectId) : null,
      chat.visualCard(projectId),
    ]).then(
      ([fields, card]) => {
        if (live) setData({ projectId, fields, card });
      },
      (cause: unknown) => {
        if (live) setError(aiErrorKey(cause));
      },
    );
    return () => {
      live = false;
    };
  }, [active, isProject, projectId, version]);

  async function chooseProject(id: string) {
    if (
      (preview || source || instruction.trim()) &&
      !(await confirm(t.aiDiscardDraft))
    )
      return;
    setChosenProject(id);
    setData(null);
    setFields([]);
    setPreview(null);
    setSource(null);
    setInstruction('');
    setOutcome(null);
    setNotice(null);
    setError(null);
  }

  async function request(event: FormEvent) {
    event.preventDefault();
    if (
      locked ||
      reading ||
      !selected?.fields ||
      !profile ||
      !endpoint ||
      !requestReady ||
      preview
    )
      return;
    const requestId = crypto.randomUUID();
    const base = {
      requestId,
      confirmed: true as const,
      profileId: profile.id,
      profileRevision: profile.revision,
      projectId,
    };
    const input =
      operation === 'generate'
        ? ({
            ...base,
            kind: operation,
            fields,
            revision: selected.fields.revision,
          } as const)
        : source &&
          ({ ...base, kind: operation, image: source, instruction } as const);
    if (!input) return;
    const scope =
      operation === 'generate'
        ? fields.map((field) => t[field]).join(', ')
        : `${t.aiImageAttach} · ${t.aiVisualInstruction}`;
    if (
      !(await confirm(
        `${t.aiVisualConsent} ${profile.name} · ${profile.model} · ${endpoint}\n${scope}`,
      ))
    )
      return;
    cancelled.current = false;
    setRunning({ id: requestId, profile });
    onBusy(true);
    setError(null);
    setNotice(null);
    setOutcome(null);
    try {
      const result = await chat.requestVisualCard(input);
      if (cancelled.current) {
        setOutcome('cancelled');
        return;
      }
      if (result.status === 'succeeded') setPreview(result.image);
      if (result.status === 'failed') {
        setError(
          result.error === 'conflict'
            ? 'aiVisualRequestConflict'
            : aiErrorKey(new Error(result.error)),
        );
        if (result.error === 'conflict') {
          setData(null);
          setVersion((value) => value + 1);
        }
      }
      setOutcome(result.status);
    } catch (cause) {
      if (cancelled.current) setOutcome('cancelled');
      else if (cause instanceof Error && cause.message === 'ai-interrupted')
        setOutcome('interrupted');
      else setError(aiErrorKey(cause));
    } finally {
      setRunning(null);
      onBusy(false);
    }
  }

  async function changeCard(image: AiVisualImage | null) {
    if (!selected || locked) return;
    if (!image && !(await confirm(t.aiVisualDeleteConfirm))) return;
    if (image && selected.card && !(await confirm(t.aiVisualReplaceConfirm)))
      return;
    setWorking(true);
    onBusy(true);
    setNotice(null);
    setError(null);
    try {
      const revision = selected.card?.revision ?? null;
      let card: AiVisualCard | null = null;
      if (image) card = await chat.saveVisualCard(projectId, image, revision);
      else if (revision) await chat.deleteVisualCard(projectId, revision);
      setData({ ...selected, card });
      if (image) setPreview(null);
      else if (isDetached) {
        setDetachedCards((cards) =>
          cards.filter((card) => card.projectId !== projectId),
        );
        setChosenProject('');
      }
      setNotice(image ? 'aiVisualSavedNotice' : 'aiVisualDeletedNotice');
    } catch (cause) {
      if (cause instanceof Error && cause.message === 'conflict') {
        setError('aiVisualSaveConflict');
        setData(null);
        setVersion((value) => value + 1);
      } else setError(aiErrorKey(cause));
    } finally {
      setWorking(false);
      onBusy(false);
    }
  }

  return (
    <section className="sm-ai-panel" aria-labelledby="ai-visual-title">
      <h2 id="ai-visual-title">{t.aiVisualTitle}</h2>
      {confirmation}
      {error && <Notice danger>{t[error]}</Notice>}
      {notice && <Notice>{t[notice]}</Notice>}
      {!projects ? (
        <Loading />
      ) : (
        projects.length === 0 &&
        !detachedCards.length && (
          <p className="sm-help">{t.aiVisualNoProjects}</p>
        )
      )}
      <label className="sm-field">
        {t.aiVisualChooseProject}
        <select
          value={projectId}
          disabled={
            locked || reading || (!projects?.length && !detachedCards.length)
          }
          onChange={(event) => void chooseProject(event.target.value)}
        >
          <option value="">{t.aiVisualChooseProject}</option>
          {projects?.map((project) => (
            <option key={project.id} value={project.id}>
              {project.path} · {t[project.platform]} ·{' '}
              {project.scope.kind !== 'unclaimed'
                ? project.scope.login
                : t.unclaimed}
            </option>
          ))}
          {detachedCards.length > 0 && (
            <optgroup label={t.aiVisualDetached}>
              {detachedCards.map(({ projectId, path }) => (
                <option key={projectId} value={projectId}>
                  {path}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </label>
      {projectId && !selected && !error && <Loading />}
      {selected?.card && (
        <section className="sm-ai-turn" aria-label={t.aiVisualStored}>
          <h3>{t.aiVisualStored}</h3>
          <AiImagePreview image={selected.card.image} />
          <div className="sm-button-row">
            <AiImageExport
              image={selected.card.image}
              file="project-visual-card"
            />
            <Button
              variant="danger"
              disabled={locked}
              onClick={() => void changeCard(null)}
            >
              {t.aiVisualDelete}
            </Button>
          </div>
        </section>
      )}
      {preview && (
        <section className="sm-ai-turn" aria-label={t.aiVisualPreview}>
          <h3>{t.aiVisualPreview}</h3>
          <AiImagePreview image={preview} />
          <div className="sm-button-row">
            <Button
              variant="primary"
              disabled={!selected?.fields || locked}
              onClick={() => void changeCard(preview)}
            >
              {t.aiVisualSave}
            </Button>
            <Button
              disabled={locked}
              onClick={() => {
                setPreview(null);
                setOutcome(null);
                setError(null);
              }}
            >
              {t.aiVisualDiscard}
            </Button>
          </div>
        </section>
      )}
      {(selected?.fields || running) && target && (
        <section
          className="sm-ai-request-target"
          aria-labelledby="ai-visual-target"
        >
          <h3 id="ai-visual-target">{t.aiRequestTarget}</h3>
          <div className="sm-ai-target">
            <strong>{target.name}</strong>
            <span>
              {t.aiOpenAiImages} · {target.model}
            </span>
            <code>{endpoint}</code>
          </div>
          <p className="sm-help">
            {target.endpoint.startsWith('http:') ? t.aiHttpTarget : t.aiPrivacy}
          </p>
        </section>
      )}
      {runningId && (
        <div className="sm-button-row">
          <span role="status">{t.aiRunning}</span>
          <Button
            onClick={() => {
              cancelled.current = true;
              void chat
                .cancelVisualCard(runningId)
                .catch((cause: unknown) => setError(aiErrorKey(cause)));
            }}
          >
            {t.aiCancelRequest}
          </Button>
        </div>
      )}
      {outcome === 'cancelled' && <Notice>{t.aiCancelled}</Notice>}
      {(outcome === 'interrupted' ||
        (!outcome && !running && job?.status === 'interrupted')) && (
        <Notice danger>{t.aiVisualInterrupted}</Notice>
      )}
      {selected?.fields && !profile && (
        <p className="sm-help">{t.aiVisualChooseProfile}</p>
      )}
      {selected?.fields && profile && (
        <form className="sm-ai-stack" onSubmit={(event) => void request(event)}>
          <fieldset
            className="sm-ai-stack"
            disabled={locked || Boolean(preview)}
          >
            <label className="sm-field">
              {t.aiVisualOperation}
              <select
                disabled={reading}
                value={operation}
                onChange={(event) =>
                  setOperation(
                    event.target.value === 'edit' ? 'edit' : 'generate',
                  )
                }
              >
                <option value="generate">{t.aiVisualGenerate}</option>
                <option value="edit">{t.aiVisualEdit}</option>
              </select>
            </label>
            {operation === 'generate' ? (
              <fieldset className="sm-ai-turn">
                <legend>{t.aiVisualFields}</legend>
                {aiVisualFields.map((field) => {
                  const value = selected.fields?.[field];
                  const checked = fields.includes(field);
                  return (
                    <div key={field}>
                      <label className="sm-ai-check">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setFields(
                              checked
                                ? fields.filter((item) => item !== field)
                                : [...fields, field],
                            )
                          }
                        />
                        {t[field]}
                      </label>
                      {checked && (
                        <p className="sm-ai-text sm-help">
                          {(Array.isArray(value) ? value.join(', ') : value) ||
                            t.aiVisualEmptyField}
                        </p>
                      )}
                    </div>
                  );
                })}
              </fieldset>
            ) : (
              <AiImagePicker
                image={source}
                onChange={setSource}
                onReadingChange={setImageReading}
                disabled={locked || Boolean(preview)}
              >
                <label className="sm-field">
                  {t.aiVisualInstruction}
                  <textarea
                    rows={3}
                    maxLength={4000}
                    value={instruction}
                    onChange={(event) => setInstruction(event.target.value)}
                  />
                </label>
              </AiImagePicker>
            )}
            <div>
              <Button
                type="submit"
                variant="primary"
                disabled={reading || !requestReady}
              >
                {operation === 'generate' ? t.aiVisualGenerate : t.aiVisualEdit}
              </Button>
            </div>
          </fieldset>
          {error === 'aiPermissionError' && (
            <div>
              <Button
                disabled={locked}
                onClick={() =>
                  void chat.grantAccess(profile.endpoint).then(
                    () => setError(null),
                    (cause: unknown) => setError(aiErrorKey(cause)),
                  )
                }
              >
                {t.aiGrantAccess}
              </Button>
            </div>
          )}
        </form>
      )}
    </section>
  );
}
