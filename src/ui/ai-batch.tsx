import { useEffect, useRef, useState } from 'react';
import {
  aiBatchContextFields,
  type AiBatch,
  type AiBatchControl,
  type AiBatchItem,
  type AiBatchReview,
} from '../application/ai-batch-types';
import type { AiSuggestion, AiTargets } from '../application/ai-tools';
import { applicationClient } from '../runtime/client';
import { ProjectRef, RecordChanges, SyncButton } from './ai-actions';
import { aiErrorKey, type TranslationKey } from './i18n';
import { fieldLabel, LocalSearchSummary } from './local-search';
import { Button, Loading, Notice } from './primitives';
import { useUI } from './provider';
import { projectScopeLabel } from './recent-projects';

const chat = applicationClient.aiChat;
const taskLabels = {
  'awaiting-send': 'aiBatchAwaitingSend',
  running: 'aiBatchRunning',
  pausing: 'aiBatchPausing',
  paused: 'aiBatchPaused',
  interrupted: 'aiBatchInterrupted',
  finished: 'aiBatchFinished',
  cancelled: 'aiCancelled',
} as const satisfies Record<AiBatch['status'], TranslationKey>;
const itemLabels = {
  queued: 'aiBatchQueued',
  running: 'aiBatchItemRunning',
  generated: 'aiBatchGenerated',
  failed: 'aiFailed',
  cancelled: 'aiCancelled',
  interrupted: 'aiBatchUnknown',
} as const satisfies Record<AiBatchItem['status'], TranslationKey>;
const reviewLabels = {
  pending: 'aiBatchPending',
  stale: 'aiBatchStale',
  applied: 'aiBatchApplied',
  dismissed: 'aiSuggestionDismissed',
  unchanged: 'aiSuggestionUnchanged',
} as const satisfies Record<AiSuggestion['status'], TranslationKey>;

function inProgress(batch: AiBatch | null) {
  return batch?.status === 'running' || batch?.status === 'pausing';
}

export function AiBatchCard({
  id,
  targets,
}: {
  id: string;
  targets: AiTargets | null;
}) {
  const { t } = useUI();
  const [batch, setBatch] = useState<AiBatch | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<TranslationKey | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const activeRead = useRef(0);

  useEffect(() => {
    if (working) return;
    let stopped = false;
    let timer: number | undefined;
    let failedReads = 0;
    async function read() {
      window.clearTimeout(timer);
      const request = ++activeRead.current;
      try {
        const next = await chat.batch(id);
        if (stopped || request !== activeRead.current) return;
        failedReads = 0;
        setBatch(next);
        if (inProgress(next)) timer = window.setTimeout(() => void read(), 750);
      } catch (cause) {
        if (stopped || request !== activeRead.current) return;
        const failure = aiErrorKey(cause);
        if (failure !== 'aiNotFoundError' && failedReads++ < 2) {
          timer = window.setTimeout(() => void read(), 750);
        } else {
          setError(failure);
        }
      }
    }
    void read();
    window.addEventListener('focus', read);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      window.removeEventListener('focus', read);
    };
  }, [id, working]);

  async function act(operation: () => Promise<void>) {
    activeRead.current++;
    heading.current?.focus();
    setWorking(true);
    setError(null);
    try {
      await operation();
    } catch (cause) {
      setError(aiErrorKey(cause));
    } finally {
      setWorking(false);
    }
  }

  if (!batch) return error ? <Notice danger>{t[error]}</Notice> : <Loading />;
  const { scope, status } = batch;
  const awaitingSend = status === 'awaiting-send';
  const canResume =
    (status === 'paused' || status === 'interrupted') &&
    batch.items.some((item) => item.status === 'queued');
  const canCancel = awaitingSend || inProgress(batch) || canResume;
  const selectable = batch.items
    .filter((item) => item.status === 'generated')
    .filter((item) => 'changes' in item.suggestion);
  const chosen = selectable.filter((item) => selected.has(item.previewId));
  const toApply = chosen.filter((item) => !item.contextChanged);
  const counts = { generated: 0, failed: 0, applied: 0 };
  for (const item of batch.items) {
    if (item.status === 'failed') counts.failed++;
    if (item.status === 'generated') {
      counts.generated++;
      if (item.suggestion.status === 'applied') counts.applied++;
    }
  }

  function control(command: AiBatchControl['command'], tags?: string[]) {
    if (!batch) return;
    const { scopeRevision } = batch;
    void act(async () =>
      setBatch(
        await chat.controlBatch(
          command === 'refresh' && tags
            ? { id, scopeRevision, command, localScope: { tags } }
            : { id, scopeRevision, command },
        ),
      ),
    );
  }
  function review(decision: AiBatchReview['decision']) {
    const previewIds = (decision === 'apply' ? toApply : chosen).map(
      (item) => item.previewId,
    );
    if (!previewIds.length) return;
    void act(async () => {
      const next = await chat.reviewBatch({ id, decision, previewIds });
      setBatch(next.batch);
      setSelected(new Set());
    });
  }

  return (
    <section className="sm-ai-stack" aria-label={t.aiBatchTitle}>
      <h3 ref={heading} tabIndex={-1}>
        {t.aiBatchTitle}
      </h3>
      <LocalSearchSummary
        state={{ loading: false, error: null, result: scope }}
        snapshot={targets}
      />
      <p className="sm-help">
        <strong>{t.aiFieldsSent}</strong> ·{' '}
        {[...aiBatchContextFields, ...batch.fields]
          .map((field) => fieldLabel(field, t))
          .join(', ')}
      </p>
      {awaitingSend && (
        <>
          <p className="sm-help">{t.aiBatchSendHelp}</p>
          <details className="sm-search-fields">
            <summary>{t.aiBatchEditScope}</summary>
            <form
              key={batch.scopeRevision}
              className="sm-ai-stack"
              onSubmit={(event) => {
                event.preventDefault();
                const tags = new FormData(event.currentTarget).get('tags');
                if (typeof tags === 'string')
                  control(
                    'refresh',
                    tags
                      .split(',')
                      .map((value) => value.trim())
                      .filter(Boolean),
                  );
              }}
            >
              <label className="sm-field">
                {t.filterTags}
                <input
                  name="tags"
                  defaultValue={scope.query.tags.join(', ')}
                  placeholder={t.tagsPlaceholder}
                  disabled={working}
                />
              </label>
              <p className="sm-help">{t.aiBatchLocalScopeHelp}</p>
              <div>
                <Button type="submit" disabled={working}>
                  {t.aiBatchUseLocalScope}
                </Button>
              </div>
            </form>
          </details>
          {scope.completeness.incomplete && (
            <div className="sm-ai-stack">
              <Notice>{t.aiBatchIncomplete}</Notice>
              {scope.completeness.sources.map(
                ({ scope, platform, incomplete }) =>
                  incomplete &&
                  scope.kind === 'platform-account' &&
                  targets?.accounts.some(
                    (account) =>
                      account.id === scope.accountId &&
                      account.connected &&
                      account.starSyncAvailable,
                  ) && (
                    <SyncButton
                      key={scope.accountId}
                      id={scope.accountId}
                      login={`${t[platform]} · ${scope.login}`}
                      disabled={working}
                    />
                  ),
              )}
              <a href="manager.html#accounts-title">{t.aiManageSync}</a>
            </div>
          )}
        </>
      )}
      <p role="status">
        <strong>{t[taskLabels[status]]}</strong>
        {!awaitingSend && (
          <>
            {' · '}
            {t.aiBatchGeneratedCount.replace(
              '{count}',
              String(counts.generated),
            )}
            {' · '}
            {t.aiBatchFailedCount.replace('{count}', String(counts.failed))}
            {' · '}
            {t.aiBatchSavedCount.replace('{count}', String(counts.applied))}
          </>
        )}
      </p>
      {error && <Notice danger>{t[error]}</Notice>}
      {batch.error && (
        <Notice danger>{t[aiErrorKey(new Error(batch.error))]}</Notice>
      )}
      {status === 'interrupted' && (
        <p className="sm-help">{t.aiBatchInterruptedHelp}</p>
      )}
      <div className="sm-button-row">
        {awaitingSend && (
          <>
            <Button
              variant="primary"
              disabled={working || !scope.total}
              onClick={() => control('start')}
            >
              {t.aiBatchStart}
            </Button>
            <Button disabled={working} onClick={() => control('refresh')}>
              {t.aiBatchRefresh}
            </Button>
          </>
        )}
        {status === 'running' && (
          <Button disabled={working} onClick={() => control('pause')}>
            {t.aiBatchPause}
          </Button>
        )}
        {canResume && (
          <Button disabled={working} onClick={() => control('resume')}>
            {t.aiBatchResume}
          </Button>
        )}
        {canCancel && (
          <Button disabled={working} onClick={() => control('cancel')}>
            {t.aiBatchCancel}
          </Button>
        )}
        {batch.error === 'permission' && canResume && (
          <Button
            disabled={working}
            onClick={() =>
              void act(() => chat.grantAccess(batch.target.endpoint))
            }
          >
            {t.aiGrantAccess}
          </Button>
        )}
      </div>
      {selectable.length > 0 && (
        <div className="sm-button-row">
          <Button
            disabled={working || chosen.length === selectable.length}
            onClick={() =>
              setSelected(new Set(selectable.map((item) => item.previewId)))
            }
          >
            {t.aiBatchSelectAll}
          </Button>
          <Button
            variant="primary"
            disabled={working || !toApply.length}
            onClick={() => review('apply')}
          >
            {t.aiBatchApply.replace('{count}', String(toApply.length))}
          </Button>
          <Button
            disabled={working || !chosen.length}
            onClick={() => review('dismiss')}
          >
            {t.aiBatchDismiss.replace('{count}', String(chosen.length))}
          </Button>
        </div>
      )}
      {batch.items.length ? (
        <ol className="sm-search-result-list">
          {batch.items.map((item) => (
            <li key={item.project.id} className="sm-ai-stack">
              <div className="sm-ai-turn-heading">
                <ProjectRef project={item.project} />
                <span className="sm-badge">{t[itemLabels[item.status]]}</span>
              </div>
              {item.status === 'failed' && (
                <p className="sm-help">
                  {
                    t[
                      item.error === 'conflict'
                        ? 'aiBatchScopeConflict'
                        : aiErrorKey(new Error(item.error))
                    ]
                  }
                </p>
              )}
              {item.status === 'generated' && (
                <>
                  <p>
                    {
                      t[
                        item.contextChanged &&
                        item.suggestion.status === 'stale'
                          ? 'aiBatchContextChanged'
                          : reviewLabels[item.suggestion.status]
                      ]
                    }
                  </p>
                  {'changes' in item.suggestion && (
                    <details className="sm-search-fields">
                      <summary>
                        {t.aiSuggestionPreview} · {item.project.path}
                      </summary>
                      <RecordChanges
                        suggestion={item.suggestion}
                        batch={Boolean(item.contextChanged)}
                      />
                    </details>
                  )}
                  {'changes' in item.suggestion && (
                    <label className="sm-ai-check">
                      <input
                        type="checkbox"
                        disabled={working}
                        checked={selected.has(item.previewId)}
                        onChange={(event) => {
                          const checked = event.target.checked;
                          setSelected((current) => {
                            const next = new Set(current);
                            if (checked) next.add(item.previewId);
                            else next.delete(item.previewId);
                            return next;
                          });
                        }}
                      />
                      {t.aiBatchSelectProject.replace(
                        '{project}',
                        `${item.project.path} · ${t[item.project.platform]} · ${projectScopeLabel(item.project.scope, t)}`,
                      )}
                    </label>
                  )}
                </>
              )}
            </li>
          ))}
        </ol>
      ) : (
        <p className="sm-help">{t.aiNoSyncedMatches}</p>
      )}
    </section>
  );
}
