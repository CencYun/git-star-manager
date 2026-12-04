import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  maxAiMessageLength,
  type AiConversation,
  type AiConversationSummary,
  type AiOutcome,
  type AiProfile,
  type AiTarget,
  type AiTurn,
} from '../application/ai-chat-types';
import type { AiImage } from '../application/ai-image';
import type { AiTargets } from '../application/ai-tools';
import {
  AiActionCard,
  AiActionPicker,
  type AiActionDraft,
  type AiDecision,
} from './ai-actions';
import { DiscoveryCard } from './project-candidates';
import { AiBatchCard } from './ai-batch';
import { AiChatAttachment } from './ai-chat-attachment';
import { AiImagePicker } from './ai-image-picker';
import { AiVisualCards } from './ai-visual-cards';
import { applicationClient } from '../runtime/client';
import { AiProfileEditor } from './ai-profile-editor';
import { useConfirmation } from './confirmation';
import { aiErrorKey, aiProtocolKeys, type TranslationKey } from './i18n';
import { Button, Header, Loading, Notice } from './primitives';
import { useUI } from './provider';

const chat = applicationClient.aiChat;
const statusKeys: Record<AiTurn['status'], TranslationKey> = {
  running: 'aiRunning',
  succeeded: 'aiSucceeded',
  failed: 'aiFailed',
  cancelled: 'aiCancelled',
  interrupted: 'aiInterrupted',
};

function ChatTarget({ target }: { target: AiTarget }) {
  const { t } = useUI();
  return (
    <>
      <strong>{target.name}</strong>
      <span>
        {t[aiProtocolKeys[target.protocol]]} · {target.model}
        {target.protocol !== 'openai-images' &&
          ` · ${target.streaming ? t.aiStreaming : t.aiNonStreaming}`}
      </span>
      <code>{target.endpoint}</code>
    </>
  );
}

function Turn({
  turn,
  onDelete,
  disabled,
  targets,
  onPick,
  onOpen,
  onDecision,
  conversationId,
  image,
  onImageChange,
}: {
  turn: AiTurn;
  conversationId: string;
  image?: AiImage;
  onImageChange(): void;
  targets: AiTargets | null;
  onPick(id: string): void;
  onOpen(id: string): void;
  onDecision(decision: AiDecision): void;
  onDelete(): void;
  disabled: boolean;
}) {
  const { t } = useUI();
  return (
    <li className="sm-ai-turn">
      <div className="sm-ai-turn-heading">
        <div className="sm-ai-target sm-help">
          <ChatTarget target={turn.target} />
        </div>
        <span className="sm-badge">{t[statusKeys[turn.status]]}</span>
      </div>
      {turn.user && (
        <div>
          <h3>{t.aiYou}</h3>
          <p className="sm-ai-text">{turn.user}</p>
        </div>
      )}
      {turn.imageUnavailable && turn.status !== 'running' && (
        <AiChatAttachment
          conversationId={conversationId}
          turnId={turn.id}
          image={image}
          saved={Boolean(turn.imageSaved)}
          disabled={disabled}
          onChange={onImageChange}
        />
      )}
      {turn.assistant && (
        <div>
          <h3>{t.aiAssistant}</h3>
          <p className="sm-ai-text">{turn.assistant}</p>
        </div>
      )}
      {turn.action?.kind === 'batch' ? (
        <AiBatchCard id={turn.action.batchId} targets={targets} />
      ) : turn.action?.kind === 'discover' ? (
        <DiscoveryCard
          action={turn.action}
          conversationId={conversationId}
          turnId={turn.id}
          disabled={disabled}
        />
      ) : (
        turn.action && (
          <AiActionCard
            action={turn.action}
            targets={targets}
            disabled={disabled}
            onPick={onPick}
            onOpen={onOpen}
            onDecision={onDecision}
          />
        )
      )}
      {turn.status === 'failed' && (
        <p className="sm-help">{t[aiErrorKey(new Error(turn.error))]}</p>
      )}
      {turn.status === 'interrupted' && (
        <p className="sm-help">{t.aiInterruptedHelp}</p>
      )}
      <div>
        <Button
          variant="quiet"
          disabled={disabled || turn.status === 'running'}
          onClick={onDelete}
        >
          {t.aiDeleteTurn}
        </Button>
      </div>
    </li>
  );
}

export function AiChatPage() {
  const { t } = useUI();
  const { confirm, confirmation } = useConfirmation();
  const [profiles, setProfiles] = useState<AiProfile[] | null>(null);
  const [histories, setHistories] = useState<AiConversationSummary[]>([]);
  const initialProject =
    new URLSearchParams(location.search).get('visual') ?? '';
  const [showCards, setShowCards] = useState(() =>
    new URLSearchParams(location.search).has('visual'),
  );
  const [visualBusy, setVisualBusy] = useState(false);
  const [chatProfileId, setChatProfileId] = useState('');
  const [imagesProfileId, setImagesProfileId] = useState('');
  const profileId = showCards ? imagesProfileId : chatProfileId;
  const setProfileId = showCards ? setImagesProfileId : setChatProfileId;
  const [editor, setEditor] = useState<AiProfile | 'new' | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [transcript, setTranscript] = useState<{
    id: string;
    value: AiConversation | null;
  } | null>(null);
  const [historyVersion, setHistoryVersion] = useState(0);
  const [draft, setDraft] = useState('');
  const [image, setImage] = useState<AiImage | null>(null);
  const [imageReading, setImageReading] = useState(false);
  const [localAttachment, setLocalAttachment] = useState<{
    turnId: string;
    image: AiImage;
  } | null>(null);
  const messageInput = useRef<HTMLTextAreaElement>(null);
  const [action, setAction] = useState<AiActionDraft>(() =>
    new URLSearchParams(location.search).has('discover')
      ? { kind: 'discover', platform: '' }
      : undefined,
  );
  const [targets, setTargets] = useState<AiTargets | null>(null);
  const [running, setRunning] = useState<{
    conversationId: string;
    turnId: string;
    target: AiTarget;
  } | null>(null);
  const [outcome, setOutcome] = useState<AiOutcome | null>(null);
  const [error, setError] = useState<TranslationKey | null>(null);
  const [actionNotice, setActionNotice] = useState<TranslationKey | null>(null);
  const [working, setWorking] = useState(false);
  const shownProfiles = profiles?.filter(
    (item) => (item.protocol === 'openai-images') === showCards,
  );
  const profile = shownProfiles?.find((item) => item.id === profileId);
  const imageUnavailable = action
    ? 'aiImageActionHelp'
    : !profile?.imageInput
      ? 'aiImageProfileHelp'
      : undefined;
  const visibleId = running?.conversationId ?? selected;
  const conversation = transcript?.id === visibleId ? transcript?.value : null;
  const needsTargets = Boolean(
    showCards || action || conversation?.turns.some((turn) => turn.action),
  );
  const awaitingHistory = Boolean(selected && transcript?.id !== visibleId);
  const otherRequestRunning = conversation?.turns.at(-1)?.status === 'running';
  const busy = Boolean(running || working || otherRequestRunning);
  const hasTarget =
    !action ||
    action.kind === 'search' ||
    (action.kind === 'discover'
      ? Boolean(action.platform)
      : action.kind === 'batch'
        ? action.fields.length > 0
        : action.kind === 'sync'
          ? targets?.accounts.some(
              (account) =>
                account.id === action.accountId &&
                account.connected &&
                account.starSyncAvailable,
            )
          : targets?.projects.some(
              (project) =>
                project.id === action.projectId &&
                (action.kind !== 'open' || project.verified),
            ));
  const target =
    running?.target ??
    (otherRequestRunning ? conversation?.turns.at(-1)?.target : profile);

  useEffect(() => {
    let stopped = false;
    function loadOverview() {
      void Promise.all([chat.profiles(), chat.conversations()]).then(
        ([profiles, histories]) => {
          if (!stopped) {
            setProfiles(profiles);
            setHistories(histories);
          }
        },
        (cause: unknown) => {
          if (!stopped) setError(aiErrorKey(cause));
        },
      );
    }
    loadOverview();
    window.addEventListener('focus', loadOverview);
    return () => {
      stopped = true;
      window.removeEventListener('focus', loadOverview);
    };
  }, []);

  useEffect(() => {
    if (!needsTargets) return;
    let stopped = false;
    function load() {
      void chat.targets().then(
        (value) => {
          if (!stopped) setTargets(value);
        },
        (cause: unknown) => {
          if (!stopped) setError(aiErrorKey(cause));
        },
      );
    }
    load();
    window.addEventListener('focus', load);
    return () => {
      stopped = true;
      window.removeEventListener('focus', load);
    };
  }, [needsTargets, historyVersion]);

  useEffect(() => {
    if (!visibleId) return;
    let stopped = false;
    let timer: number | undefined;
    const id = visibleId;
    async function read() {
      try {
        const value = await chat.conversation(id);
        if (stopped) return;
        setTranscript({ id, value });
        if (running || value?.turns.at(-1)?.status === 'running')
          timer = window.setTimeout(() => void read(), 500);
      } catch (cause) {
        if (!stopped && !running) setError(aiErrorKey(cause));
      }
    }
    void read();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [visibleId, running, historyVersion]);

  async function chooseConversation(id: string | null) {
    if (
      (draft.trim() || image || imageReading) &&
      !(await confirm(t.aiDiscardDraft))
    )
      return;
    setImage(null);
    setImageReading(false);
    setLocalAttachment(null);
    setSelected(id);
    setDraft('');
    setAction(undefined);
    setOutcome(null);
    setError(null);
    setActionNotice(null);
  }

  function savedProfile(saved: AiProfile) {
    setProfiles((current) =>
      [...(current ?? []).filter((item) => item.id !== saved.id), saved].sort(
        (left, right) => left.name.localeCompare(right.name),
      ),
    );
    if (saved.protocol === 'openai-images' || editor !== 'new') {
      setShowCards(saved.protocol === 'openai-images');
      (saved.protocol === 'openai-images'
        ? setImagesProfileId
        : setChatProfileId)(saved.id);
    }
    setEditor(null);
    setActionNotice('aiProfileSaved');
  }

  function openEditor(value: AiProfile | 'new') {
    setError(null);
    setActionNotice(null);
    setEditor(value);
  }

  async function refreshHistory() {
    setHistories(await chat.conversations());
    setHistoryVersion((version) => version + 1);
  }

  async function doAction(action: () => Promise<void>) {
    setWorking(true);
    setError(null);
    setActionNotice(null);
    try {
      await action();
    } catch (cause) {
      setError(aiErrorKey(cause));
    } finally {
      setWorking(false);
    }
  }

  async function deleteProfile(target: AiProfile) {
    if (!(await confirm(`${target.name} — ${t.aiDeleteProfileConfirm}`)))
      return;
    await doAction(async () => {
      await chat.deleteProfile(target.id, target.revision);
      setProfiles(
        (current) => current?.filter((item) => item.id !== target.id) ?? [],
      );
      setProfileId('');
      setActionNotice('aiProfileDeleted');
    });
  }

  async function deleteHistory(
    scope: 'all' | 'conversation' | 'turn',
    id?: string,
  ) {
    const key =
      scope === 'all'
        ? 'aiClearHistoryConfirm'
        : scope === 'conversation'
          ? 'aiDeleteConversationConfirm'
          : conversation?.turns.find((turn) => turn.id === id)?.action?.kind ===
              'batch'
            ? 'aiDeleteBatchTurnConfirm'
            : 'aiDeleteTurnConfirm';
    if (!(await confirm(t[key]))) return;
    await doAction(async () => {
      if (scope === 'all') {
        await chat.clearHistory();
        setSelected(null);
      } else if (selected && scope === 'conversation') {
        await chat.deleteConversation(selected);
        setSelected(null);
      } else if (selected && id) {
        await chat.deleteTurn(selected, id);
        if (!(await chat.conversation(selected))) setSelected(null);
      }
      setOutcome(null);
      await refreshHistory();
      setActionNotice('aiHistoryDeleted');
    });
  }

  async function resolveSuggestion(turnId: string, decision: AiDecision) {
    if (!visibleId) return;
    await doAction(async () => {
      await chat.resolveSuggestion({
        conversationId: visibleId,
        turnId,
        ...decision,
      });
      const value = await chat.conversation(visibleId);
      setTranscript({ id: visibleId, value });
    });
  }

  async function send(event: FormEvent) {
    event.preventDefault();
    if (
      busy ||
      editor ||
      awaitingHistory ||
      !profile ||
      !hasTarget ||
      imageReading ||
      (image && imageUnavailable) ||
      !draft.trim()
    )
      return;
    const firstImage = image && !profile.imageConsent;
    if (
      firstImage &&
      !(await confirm(
        `${t.aiImageConsent} ${profile.name} · ${profile.model} · ${profile.endpoint}`,
      ))
    )
      return;
    const requestedAction =
      action?.kind === 'discover'
        ? action.platform && { kind: action.kind, platform: action.platform }
        : action;
    if (requestedAction === '') return;
    const turnId = crypto.randomUUID();
    const conversationId = selected ?? turnId;
    setRunning({ conversationId, turnId, target: profile });
    setError(null);
    setOutcome(null);
    setActionNotice(null);
    let result: AiOutcome | undefined;
    try {
      result = await chat.send({
        conversationId: selected,
        turnId,
        profileId: profile.id,
        profileRevision: profile.revision,
        message: draft,
        action: requestedAction,
        image: image ?? undefined,
        imageConsent: firstImage ? true : undefined,
      });
    } catch (cause) {
      const code = cause instanceof Error ? cause.message : '';
      if (code === 'ai-interrupted') result = { status: 'interrupted' };
      else if (code === 'conflict')
        result = { status: 'failed', error: 'conflict' };
      else setError(aiErrorKey(cause));
    }
    setOutcome(result ?? null);
    try {
      const saved = await chat.conversation(conversationId);
      if (saved?.turns.some((turn) => turn.id === turnId)) {
        setTranscript({ id: conversationId, value: saved });
        setSelected(conversationId);
        if (saved.turns.find((turn) => turn.id === turnId)?.user) {
          if (image) {
            setLocalAttachment({ turnId, image });
            setImage(null);
          }
          setDraft('');
        }
      }
      if (
        firstImage ||
        (result?.status === 'failed' && result.error === 'conflict')
      )
        setProfiles(await chat.profiles());
      await refreshHistory();
    } catch (cause) {
      setError(aiErrorKey(cause));
    } finally {
      setRunning(null);
    }
  }

  function cancel() {
    if (running)
      void chat
        .cancel(running.conversationId, running.turnId)
        .catch((cause: unknown) => setError(aiErrorKey(cause)));
    else {
      const turn = conversation?.turns.at(-1);
      if (conversation && turn?.status === 'running')
        void chat
          .cancel(conversation.id, turn.id)
          .catch((cause: unknown) => setError(aiErrorKey(cause)));
    }
  }

  function changeMode(cards: boolean) {
    if (cards === showCards) return;
    setShowCards(cards);
    setError(null);
    setOutcome(null);
    setActionNotice(null);
  }
  const permissionDenied =
    outcome?.status === 'failed' && outcome.error === 'permission';
  return (
    <div className="sm-app">
      <a className="sm-skip-link" href="#main-content">
        {t.skipToContent}
      </a>
      <Header showPreferences={false} />
      <main id="main-content" className="sm-manager-main sm-ai-page">
        <div className="sm-page-heading">
          <div>
            <h1>{t.aiChatTitle}</h1>
            <p className="sm-muted">{t.aiIntro}</p>
          </div>
          <a className="sm-button sm-button-secondary" href="manager.html">
            {t.managerTitle}
          </a>
        </div>
        {confirmation}
        <div className="sm-button-row sm-ai-mode">
          <Button
            disabled={busy || visualBusy || Boolean(editor) || imageReading}
            aria-pressed={!showCards}
            onClick={() => changeMode(false)}
          >
            {t.aiVisualChat}
          </Button>
          <Button
            disabled={busy || visualBusy || Boolean(editor) || imageReading}
            aria-pressed={showCards}
            onClick={() => changeMode(true)}
          >
            {t.aiVisualOpen}
          </Button>
          <a
            className="sm-button sm-button-secondary"
            href="ai.html?candidates"
            target="_blank"
            rel="noopener noreferrer"
          >
            {t.candidateTitle}
          </a>
        </div>
        {error && <Notice danger>{t[error]}</Notice>}
        {actionNotice && <Notice>{t[actionNotice]}</Notice>}
        {!profiles && !error && <Loading />}
        {profiles && (
          <div className="sm-ai-layout">
            <aside className="sm-ai-stack" aria-label={t.aiSidebar}>
              <section
                className="sm-ai-panel"
                aria-labelledby="ai-profiles-title"
              >
                <h2 id="ai-profiles-title">{t.aiProfiles}</h2>
                <label className="sm-field">
                  {t.aiActiveProfile}
                  <select
                    value={profile?.id ?? ''}
                    disabled={
                      busy || visualBusy || Boolean(editor) || imageReading
                    }
                    onChange={(event) => {
                      setProfileId(event.target.value);
                      setOutcome(null);
                      setError(null);
                      setActionNotice(null);
                    }}
                  >
                    <option value="">{t.aiChooseProfile}</option>
                    {shownProfiles?.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="sm-button-row">
                  <Button
                    disabled={
                      busy || visualBusy || Boolean(editor) || imageReading
                    }
                    onClick={() => openEditor('new')}
                  >
                    {t.aiNewProfile}
                  </Button>
                  {profile && (
                    <Button
                      disabled={
                        busy || visualBusy || Boolean(editor) || imageReading
                      }
                      onClick={() => openEditor(profile)}
                    >
                      {t.aiEditProfile}
                    </Button>
                  )}
                  {profile && (
                    <Button
                      variant="danger"
                      disabled={
                        busy || visualBusy || Boolean(editor) || imageReading
                      }
                      onClick={() => void deleteProfile(profile)}
                    >
                      {t.aiDeleteProfile}
                    </Button>
                  )}
                </div>
              </section>
              {!showCards && (
                <section
                  className="sm-ai-panel"
                  aria-labelledby="ai-history-title"
                >
                  <h2 id="ai-history-title">{t.aiHistory}</h2>
                  <div className="sm-button-row">
                    <Button
                      disabled={busy || imageReading}
                      onClick={() => void chooseConversation(null)}
                    >
                      {t.aiNewConversation}
                    </Button>
                    <Button
                      variant="danger"
                      disabled={busy || !histories.length}
                      onClick={() => void deleteHistory('all')}
                    >
                      {t.aiClearHistory}
                    </Button>
                  </div>
                  {histories.length ? (
                    <ul className="sm-ai-history-list">
                      {histories.map((item) => (
                        <li key={item.id}>
                          <button
                            type="button"
                            className={`sm-project-choice ${item.id === selected ? 'is-selected' : ''}`}
                            disabled={busy || imageReading}
                            aria-current={
                              item.id === selected ? 'true' : undefined
                            }
                            onClick={() => void chooseConversation(item.id)}
                          >
                            {item.title ?? t.aiUntitledConversation}
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="sm-help">{t.aiNoHistory}</p>
                  )}
                </section>
              )}
            </aside>
            <div className="sm-ai-stack">
              {editor && (
                <AiProfileEditor
                  profile={editor === 'new' ? undefined : editor}
                  initialProtocol={showCards ? 'openai-images' : 'openai-chat'}
                  onSaved={savedProfile}
                  onClose={() => setEditor(null)}
                />
              )}
              <div hidden={!showCards}>
                <AiVisualCards
                  active={showCards}
                  profile={showCards ? profile : undefined}
                  projects={targets?.projects}
                  initialProject={initialProject}
                  disabled={Boolean(editor)}
                  onBusy={setVisualBusy}
                />
              </div>
              {!showCards && (
                <section
                  className="sm-ai-panel"
                  aria-labelledby="ai-conversation-title"
                >
                  <div className="sm-ai-turn-heading">
                    <h2 id="ai-conversation-title">{t.aiConversation}</h2>
                    {selected && (
                      <Button
                        variant="danger"
                        disabled={busy || awaitingHistory}
                        onClick={() => void deleteHistory('conversation')}
                      >
                        {t.aiDeleteConversation}
                      </Button>
                    )}
                  </div>
                  <section
                    className="sm-ai-request-target"
                    aria-labelledby="ai-target-title"
                  >
                    <h3 id="ai-target-title">{t.aiRequestTarget}</h3>
                    {target ? (
                      <div className="sm-ai-target">
                        <ChatTarget target={target} />
                      </div>
                    ) : (
                      <p className="sm-help">{t.aiSelectBeforeSend}</p>
                    )}
                    {target?.endpoint.startsWith('http:') && (
                      <p className="sm-help">{t.aiHttpTarget}</p>
                    )}
                    {target && <p className="sm-help">{t.aiPrivacy}</p>}
                    {profile && permissionDenied && (
                      <div>
                        <Button
                          disabled={working}
                          onClick={() =>
                            void doAction(async () => {
                              await chat.grantAccess(profile.endpoint);
                              setOutcome(null);
                              setActionNotice('aiPermissionGranted');
                            })
                          }
                        >
                          {t.aiGrantAccess}
                        </Button>
                      </div>
                    )}
                  </section>
                  {awaitingHistory && !running && !error && <Loading />}
                  {conversation && (
                    <ol className="sm-ai-transcript">
                      {conversation.turns.map((turn) => (
                        <Turn
                          key={turn.id}
                          turn={turn}
                          conversationId={conversation.id}
                          image={
                            localAttachment?.turnId === turn.id
                              ? localAttachment.image
                              : undefined
                          }
                          onImageChange={() => {
                            setLocalAttachment((previous) =>
                              previous?.turnId === turn.id ? null : previous,
                            );
                            setHistoryVersion((version) => version + 1);
                          }}
                          disabled={busy}
                          targets={targets}
                          onPick={(projectId) => {
                            if (image || imageReading) return;
                            setAction({
                              kind: 'view',
                              projectId,
                              searchTurnId: turn.id,
                            });
                            messageInput.current?.focus();
                          }}
                          onOpen={(projectId) =>
                            void doAction(() => chat.openProject(projectId))
                          }
                          onDecision={(decision) =>
                            void resolveSuggestion(turn.id, decision)
                          }
                          onDelete={() => void deleteHistory('turn', turn.id)}
                        />
                      ))}
                    </ol>
                  )}
                  <form
                    className="sm-ai-stack"
                    onSubmit={(event) => void send(event)}
                  >
                    <AiActionPicker
                      action={action}
                      targets={targets}
                      onChange={setAction}
                      disabled={busy || Boolean(image) || imageReading}
                    />
                    <AiImagePicker
                      image={image}
                      onChange={setImage}
                      onReadingChange={setImageReading}
                      disabled={busy || awaitingHistory || Boolean(editor)}
                      unavailable={imageUnavailable}
                    >
                      <div className="sm-field">
                        <label htmlFor="ai-message">{t.aiMessage}</label>
                        <textarea
                          id="ai-message"
                          ref={messageInput}
                          rows={3}
                          maxLength={maxAiMessageLength}
                          value={draft}
                          readOnly={Boolean(running)}
                          onChange={(event) => setDraft(event.target.value)}
                          aria-describedby={
                            action?.kind === 'view' ||
                            action?.kind === 'suggest'
                              ? 'ai-project-fields'
                              : 'ai-context-help'
                          }
                        />
                      </div>
                    </AiImagePicker>
                    <p id="ai-context-help" className="sm-help">
                      {image
                        ? t.aiImageChatHelp
                        : action?.kind === 'batch'
                          ? t.aiBatchComposeHelp
                          : action?.kind === 'discover'
                            ? t.candidateComposeHelp
                            : action
                              ? t.aiActionContextHelp
                              : t.aiContextHelp}
                    </p>
                    <div className="sm-button-row">
                      <Button
                        type="submit"
                        variant="primary"
                        disabled={
                          busy ||
                          awaitingHistory ||
                          Boolean(editor) ||
                          !profile ||
                          !hasTarget ||
                          imageReading ||
                          Boolean(image && imageUnavailable) ||
                          !draft.trim()
                        }
                      >
                        {action?.kind === 'batch'
                          ? t.aiBatchPlan
                          : action?.kind === 'discover'
                            ? t.candidateSearch
                            : t.aiSend}
                      </Button>
                      {(running || otherRequestRunning) && (
                        <Button onClick={cancel}>{t.aiCancelRequest}</Button>
                      )}
                    </div>
                    {(running || otherRequestRunning) && (
                      <Notice>{t.aiRunning}</Notice>
                    )}
                    {!running && outcome && (
                      <Notice
                        danger={
                          outcome.status === 'failed' ||
                          outcome.status === 'interrupted'
                        }
                      >
                        {t[statusKeys[outcome.status]]}
                        {outcome.status === 'failed' &&
                          ` ${t[aiErrorKey(new Error(outcome.error))]}`}
                        {outcome.status === 'interrupted' &&
                          ` ${t.aiInterruptedHelp}`}
                      </Notice>
                    )}
                  </form>
                </section>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
