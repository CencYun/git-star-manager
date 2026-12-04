import { useCallback, useEffect, useId, useState, type FormEvent } from 'react';
import type { AiActionResult } from '../application/ai-tools';
import {
  maxCandidateRemoval,
  type CandidateAccount,
  type CandidateList,
  type CandidateMatch,
  type CandidatePromotionPreview,
  type CandidatePromotionResult,
  type CandidateView,
} from '../application/candidates';
import type {
  DiscoveryHit,
  RecommendationReason,
} from '../application/discovery';
import { applicationClient } from '../runtime/client';
import { useConfirmation } from './confirmation';
import { NoteField, parseTags, TagsField } from './personal-fields';
import { aiErrorKey, errorKey, type TranslationKey } from './i18n';
import { Button, Header, Loading, Notice, RepositoryLink } from './primitives';
import { useUI } from './provider';

const chat = applicationClient.aiChat;
const candidates = chat.candidates;
const reasonLabels = {
  name: 'candidateReasonName',
  description: 'candidateReasonDescription',
  topics: 'candidateReasonTopics',
  language: 'candidateReasonLanguage',
  license: 'candidateReasonLicense',
  popularity: 'candidateReasonPopularity',
} as const satisfies Record<RecommendationReason, TranslationKey>;
const managerLink = (id: string) =>
  `manager.html?project=${encodeURIComponent(id)}`;

function candidateErrorKey(cause: unknown): TranslationKey {
  const code = cause instanceof Error ? cause.message : '';
  if (code === 'conflict') return 'candidateConflict';
  if (code === 'not-found') return 'candidateMissing';
  return code.startsWith('candidate-') ? aiErrorKey(cause) : errorKey(cause);
}

function RepositorySummary({
  repository,
  reason,
  matches,
}: DiscoveryHit & { matches: CandidateMatch[] }) {
  const { t } = useUI();
  const {
    owner,
    name,
    platform,
    url,
    platformDescription,
    displayName,
    topics,
    stars,
    language,
    license,
  } = repository;
  return (
    <>
      <h3>
        <RepositoryLink url={url}>
          {displayName && displayName.toLowerCase() !== name.toLowerCase()
            ? displayName
            : `${owner}/${name}`}
        </RepositoryLink>
      </h3>
      <div className="sm-ai-target sm-help">
        <strong>{t[platform]}</strong>
        <code>{url}</code>
      </div>
      <div>
        <strong>{t.platformDescription}</strong>
        <p className="sm-ai-text">{platformDescription ?? t.noDescription}</p>
        <p className="sm-help">
          {[
            stars !== null && `${t.candidateStars} ${stars}`,
            language && `${t.candidateRepoLanguage} · ${language}`,
            license && `${t.candidateLicense} · ${license}`,
            topics?.length && `${t.metadataTopics} · ${topics.join(', ')}`,
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      </div>
      <div>
        <strong>{t.candidateReason}</strong>
        <p className="sm-ai-text">{t[reasonLabels[reason]]}</p>
      </div>
      {matches.length > 0 && (
        <div className="sm-button-row">
          <span className="sm-help">{t.candidateExisting}</span>
          {matches.map(({ projectId, login }) => (
            <a key={projectId} href={managerLink(projectId)}>
              {t[platform]} · {login}
            </a>
          ))}
        </div>
      )}
    </>
  );
}

function DiscoveryResult({
  hit,
  conversationId,
  turnId,
  disabled,
}: {
  hit: Extract<AiActionResult, { kind: 'discover' }>['projects'][number];
  conversationId: string;
  turnId: string;
  disabled: boolean;
}) {
  const { t } = useUI();
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<TranslationKey>();
  async function save() {
    setSaving(true);
    setError(undefined);
    try {
      await chat.saveCandidate({
        conversationId,
        turnId,
        stableId: hit.repository.stableId,
      });
      setSaved(true);
    } catch (cause) {
      setError(candidateErrorKey(cause));
    } finally {
      setSaving(false);
    }
  }
  return (
    <li className="sm-ai-request-target">
      <RepositorySummary {...hit} />
      <div className="sm-button-row">
        {saved ? (
          <span role="status">{t.candidateSaved}</span>
        ) : (
          <Button disabled={disabled || saving} onClick={() => void save()}>
            {saving ? t.saving : t.candidateSave}
          </Button>
        )}
      </div>
      {error && <Notice danger>{t[error]}</Notice>}
    </li>
  );
}

export function DiscoveryCard({
  action,
  conversationId,
  turnId,
  disabled,
}: {
  action: Extract<AiActionResult, { kind: 'discover' }>;
  conversationId: string;
  turnId: string;
  disabled: boolean;
}) {
  const { t } = useUI();
  return (
    <section className="sm-ai-stack" aria-label={t.candidateResults}>
      <div>
        <strong>
          {t.candidateResults} · {t[action.platform]}
        </strong>
        <p className="sm-ai-text">
          {t.searchText} · {action.query}
        </p>
        <a href="ai.html?candidates" target="_blank" rel="noopener noreferrer">
          {t.candidateTitle}
        </a>
      </div>
      {action.incomplete && <Notice>{t.candidateIncomplete}</Notice>}
      {action.projects.length ? (
        <ul className="sm-ai-transcript">
          {action.projects.map((hit) => (
            <DiscoveryResult
              key={hit.repository.stableId}
              hit={hit}
              conversationId={conversationId}
              turnId={turnId}
              disabled={disabled}
            />
          ))}
        </ul>
      ) : (
        <p className="sm-help">{t.candidateNoResults}</p>
      )}
    </section>
  );
}

interface CandidateDraft {
  base: CandidateView;
  note: string;
  tags: string;
}

function CandidateRow({
  candidate,
  accounts,
  draft,
  missing,
  verificationAvailable,
  onDraft,
  confirmDiscard,
  checked,
  selectionFull,
  onCheck,
  onRemove,
  onChange,
  onPromoted,
}: {
  candidate: CandidateView;
  accounts: CandidateAccount[];
  draft?: CandidateDraft;
  missing: boolean;
  verificationAvailable: boolean;
  onDraft(draft?: CandidateDraft): void;
  confirmDiscard(message: string): Promise<boolean>;
  checked: boolean;
  selectionFull: boolean;
  onCheck(checked: boolean): void;
  onRemove(): void;
  onChange(): Promise<void>;
  onPromoted(result: CandidatePromotionResult): void;
}) {
  const { t } = useUI();
  const id = useId();
  const [accountId, setAccountId] = useState('');
  const [preview, setPreview] = useState<CandidatePromotionPreview>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<TranslationKey>();
  const [saved, setSaved] = useState(false);
  const eligible = accounts.filter(
    ({ platform, connected }) =>
      platform === candidate.repository.platform && connected,
  );
  const path = `${candidate.repository.owner}/${candidate.repository.name}`;
  const dirty = Boolean(
    draft &&
    (draft.note !== draft.base.note ||
      draft.tags !== draft.base.tags.join(', ')),
  );
  const draftConflict =
    draft && !missing && draft.base.revision !== candidate.revision;
  const currentPreview =
    preview?.candidateRevision === candidate.revision ? preview : undefined;
  useEffect(() => {
    if (!dirty) return;
    function beforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = '';
    }
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, [dirty]);

  async function act(work: () => Promise<void>) {
    setBusy(true);
    setError(undefined);
    setSaved(false);
    try {
      await work();
    } catch (cause) {
      setError(candidateErrorKey(cause));
    } finally {
      setBusy(false);
    }
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!draft || busy || missing || draftConflict || !dirty) return;
    await act(async () => {
      try {
        await candidates.edit({
          id: candidate.id,
          revision: draft.base.revision,
          note: draft.note,
          tags: parseTags(draft.tags),
        });
      } catch (cause) {
        if (
          cause instanceof Error &&
          (cause.message === 'conflict' || cause.message === 'not-found')
        )
          await onChange().catch(() => undefined);
        throw cause;
      }
      onDraft();
      await onChange();
      setPreview(undefined);
      setSaved(true);
    });
  }
  function edit() {
    setSaved(false);
    setError(undefined);
    setPreview(undefined);
    onDraft({
      base: candidate,
      note: candidate.note,
      tags: candidate.tags.join(', '),
    });
  }
  async function discard() {
    if (dirty && !(await confirmDiscard(t.discardConfirm))) return;
    onDraft();
    setError(undefined);
  }
  function checkStar() {
    setPreview(undefined);
    void act(async () =>
      setPreview(await candidates.preview({ id: candidate.id, accountId })),
    );
  }
  function promote() {
    if (!currentPreview) return;
    setPreview(undefined);
    void act(async () => {
      onPromoted(await candidates.confirm(currentPreview.confirmation));
      await onChange();
    });
  }
  return (
    <li className="sm-ai-request-target" aria-label={path}>
      {!missing && (
        <label className="sm-ai-check">
          <input
            type="checkbox"
            checked={checked}
            onChange={(event) => onCheck(event.target.checked)}
            disabled={busy || (selectionFull && !checked)}
          />
          {t.candidateSelect} · {path}
        </label>
      )}
      <RepositorySummary {...candidate} />
      {draft ? (
        <form className="sm-ai-stack" onSubmit={(event) => void save(event)}>
          <fieldset disabled={busy} className="sm-fields">
            <NoteField
              id={`${id}-note`}
              value={draft.note}
              onChange={(note) => onDraft({ ...draft, note })}
            />
            <TagsField
              id={`${id}-tags`}
              value={draft.tags}
              onChange={(tags) => onDraft({ ...draft, tags })}
            />
          </fieldset>
          {dirty && <p className="sm-help">{t.unsaved}</p>}
          {missing && <Notice danger>{t.candidateMissingDraft}</Notice>}
          {draftConflict && (
            <Notice danger>
              <p>{t.conflict}</p>
              <section
                className="sm-conflict-comparison"
                aria-label={t.savedVersion}
              >
                <h4>{t.savedVersion}</h4>
                <dl>
                  <dt>{t.note}</dt>
                  <dd>{candidate.note || t.blank}</dd>
                  <dt>{t.tags}</dt>
                  <dd>{candidate.tags.join(', ') || t.noTags}</dd>
                </dl>
                <p className="sm-help">{t.conflictHelp}</p>
                <Button
                  disabled={busy}
                  onClick={() => {
                    onDraft({ ...draft, base: candidate });
                    setError(undefined);
                  }}
                >
                  {t.keepDraft}
                </Button>
              </section>
            </Notice>
          )}
          <div className="sm-button-row">
            <Button
              type="submit"
              variant="primary"
              disabled={busy || missing || draftConflict || !dirty}
            >
              {t.save}
            </Button>
            <Button disabled={busy} onClick={() => void discard()}>
              {t.cancel}
            </Button>
          </div>
        </form>
      ) : (
        <>
          <dl>
            <dt className="sm-help">{t.note}</dt>
            <dd className="sm-ai-text">{candidate.note || t.searchNone}</dd>
            <dt className="sm-help">{t.tags}</dt>
            <dd className="sm-ai-text">
              {candidate.tags.join(', ') || t.searchNone}
            </dd>
          </dl>
          {saved && <span role="status">{t.saved}</span>}
          <div className="sm-button-row">
            <Button disabled={busy} onClick={edit}>
              {t.candidateEdit}
            </Button>
            <Button variant="danger" disabled={busy} onClick={onRemove}>
              {t.candidateRemove}
            </Button>
          </div>
          {!verificationAvailable ? (
            <p className="sm-help">{t.candidateStarUnsupported}</p>
          ) : eligible.length ? (
            <div className="sm-field">
              <label htmlFor={`${id}-account`}>{t.platformAccount}</label>
              <select
                id={`${id}-account`}
                value={accountId}
                disabled={busy}
                onChange={(event) => {
                  setAccountId(event.target.value);
                  setPreview(undefined);
                  setError(undefined);
                }}
              >
                <option value="">{t.aiChooseAccount}</option>
                {eligible.map((account) => (
                  <option key={account.id} value={account.id}>
                    {t[account.platform]} · {account.login}
                  </option>
                ))}
              </select>
              <div className="sm-button-row">
                <Button
                  disabled={
                    busy || !eligible.some(({ id }) => id === accountId)
                  }
                  onClick={checkStar}
                >
                  {t.candidateCheckStar}
                </Button>
                {busy && <span role="status">{t.loading}</span>}
              </div>
            </div>
          ) : (
            <p className="sm-help">
              <a href="manager.html#accounts-title">{t.candidateConnect}</a>
            </p>
          )}
          {currentPreview && (
            <section
              className="sm-ai-request-target"
              aria-label={t.candidatePreview}
            >
              <h4>{t.candidatePreview}</h4>
              <div className="sm-ai-target sm-help">
                <strong>
                  {t[candidate.repository.platform]} · {currentPreview.login}
                </strong>
                <code>{currentPreview.repositoryUrl}</code>
              </div>
              {currentPreview.existing && (
                <a href={managerLink(currentPreview.existing.projectId)}>
                  {t.candidateExisting}
                </a>
              )}
              {(['note', 'tags'] as const).map((field) => {
                const text = (value: string | string[]) =>
                  (Array.isArray(value) ? value.join(', ') : value) ||
                  t.searchNone;
                return (
                  <dl key={field}>
                    <dt>
                      <strong>{t[field]}</strong> · {t.candidateField}
                    </dt>
                    <dd className="sm-ai-text">
                      {text(currentPreview.candidate[field])}
                    </dd>
                    <dt>
                      <strong>{t[field]}</strong> · {t.aiCurrentValue}
                    </dt>
                    <dd className="sm-ai-text">
                      {text(currentPreview.before[field])}
                    </dd>
                    <dt>
                      <strong>{t[field]}</strong> · {t.aiProposedValue}
                    </dt>
                    <dd className="sm-ai-text">
                      {text(currentPreview.after[field])}
                    </dd>
                  </dl>
                );
              })}
              {currentPreview.candidateKept && (
                <p className="sm-help">{t.candidateKept}</p>
              )}
              <div className="sm-button-row">
                <Button onClick={() => setPreview(undefined)}>
                  {t.cancel}
                </Button>
                <Button variant="primary" onClick={promote}>
                  {t.candidateConfirm}
                </Button>
              </div>
            </section>
          )}
        </>
      )}
      {error && <Notice danger>{t[error]}</Notice>}
    </li>
  );
}

export function CandidateProjectsPage() {
  const { t } = useUI();
  const { confirm, confirmation } = useConfirmation();
  const [data, setData] = useState<CandidateList>();
  const [drafts, setDrafts] = useState<Record<string, CandidateDraft>>({});
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState<TranslationKey>();
  const [promotion, setPromotion] = useState<CandidatePromotionResult>();
  const [deleting, setDeleting] = useState(false);
  const reload = useCallback(async () => {
    const next = await candidates.list();
    setData(next);
    const { rows } = next;
    setSelected((ids) => ids.filter((id) => rows.some((row) => row.id === id)));
  }, []);
  const refresh = useCallback(() => {
    setError(undefined);
    void reload().catch((cause) => setError(candidateErrorKey(cause)));
  }, [reload]);
  useEffect(() => {
    refresh();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [refresh]);

  const currentRows = data?.rows ?? [];
  const currentIds = new Set(currentRows.map(({ id }) => id));
  const visibleRows = [
    ...currentRows,
    ...Object.values(drafts).flatMap(({ base }) =>
      currentIds.has(base.id) ? [] : [base],
    ),
  ];

  function updateDraft(id: string, draft?: CandidateDraft) {
    setDrafts((current) => {
      const next = { ...current };
      if (draft) next[id] = draft;
      else delete next[id];
      return next;
    });
  }

  async function remove(rows: CandidateView[]) {
    if (
      deleting ||
      !(await confirm(`${t.candidateRemoveConfirm} (${rows.length})`))
    )
      return;
    setDeleting(true);
    setError(undefined);
    try {
      await candidates.remove(
        rows.map(({ id, revision }) => ({ id, revision })),
      );
      for (const { id } of rows) updateDraft(id);
      await reload();
    } catch (cause) {
      setError(candidateErrorKey(cause));
    } finally {
      setDeleting(false);
    }
  }
  return (
    <div className="sm-app">
      <a className="sm-skip-link" href="#main-content">
        {t.skipToContent}
      </a>
      <Header />
      <main id="main-content" className="sm-manager-main sm-ai-page">
        <div className="sm-page-heading">
          <div>
            <h1>{t.candidateTitle}</h1>
            <p className="sm-muted">{t.candidateIntro}</p>
          </div>
          <div className="sm-button-row">
            <a
              className="sm-button sm-button-secondary"
              href="ai.html?discover"
            >
              {t.aiModeDiscover}
            </a>
            <a className="sm-button sm-button-secondary" href="manager.html">
              {t.managerTitle}
            </a>
          </div>
        </div>
        {confirmation}
        <section className="sm-ai-panel" aria-label={t.candidateTitle}>
          <div className="sm-button-row">
            <Button onClick={refresh}>{t.refresh}</Button>
            {data && data.rows.length > 0 && (
              <Button
                variant="danger"
                disabled={deleting || !selected.length}
                onClick={() =>
                  void remove(
                    data.rows.filter(({ id }) => selected.includes(id)),
                  )
                }
              >
                {t.candidateRemoveSelected} ({selected.length})
              </Button>
            )}
          </div>
          {error && <Notice danger>{t[error]}</Notice>}
          {promotion && (
            <Notice>
              {t.candidatePromoted}{' '}
              <a href={managerLink(promotion.projectId)}>{t.editorTitle}</a>
              {promotion.candidateKept && ` · ${t.candidateKept}`}
            </Notice>
          )}
          {!data && !error && <Loading />}
          {data &&
            (visibleRows.length ? (
              <ul className="sm-ai-transcript">
                {visibleRows.map((candidate) => (
                  <CandidateRow
                    key={candidate.id}
                    candidate={candidate}
                    accounts={data.accounts}
                    verificationAvailable={
                      data.verificationAvailable[candidate.repository.platform]
                    }
                    draft={drafts[candidate.id]}
                    missing={!currentIds.has(candidate.id)}
                    onDraft={(draft) => updateDraft(candidate.id, draft)}
                    confirmDiscard={confirm}
                    checked={selected.includes(candidate.id)}
                    selectionFull={selected.length >= maxCandidateRemoval}
                    onCheck={(checked) =>
                      setSelected((ids) =>
                        checked && ids.length < maxCandidateRemoval
                          ? [...ids, candidate.id]
                          : ids.filter((id) => id !== candidate.id),
                      )
                    }
                    onRemove={() => void remove([candidate])}
                    onChange={reload}
                    onPromoted={setPromotion}
                  />
                ))}
              </ul>
            ) : (
              <p className="sm-help">{t.candidateEmpty}</p>
            ))}
        </section>
      </main>
    </div>
  );
}
