import { useRef, useState } from 'react';
import { recordFieldsSchema } from '../application/validation';
import { discoveryModelFields } from '../application/discovery';
import { aiBatchFields } from '../application/ai-batch-types';
import type {
  AiSendInput,
  AiSuggestionInput,
} from '../application/ai-chat-types';
import {
  aiProjectContextFields,
  type AiActionResult,
  type AiProjectRef,
  type AiSuggestion,
  type AiTargets,
} from '../application/ai-tools';
import { applicationClient } from '../runtime/client';
import { aiErrorKey, type TranslationKey } from './i18n';
import { fieldLabel, LocalSearchSummary, sourceStatus } from './local-search';
import { Button, Notice } from './primitives';
import { useUI } from './provider';
import { projectScopeLabel } from './recent-projects';

const recordFieldNames = recordFieldsSchema.keyof().options;
export type AiActionDraft =
  | Exclude<AiSendInput['action'], { kind: 'discover' }>
  | { kind: 'discover'; platform: 'github' | 'gitee' | '' };
export type AiDecision = Omit<AiSuggestionInput, 'conversationId' | 'turnId'>;
const modeLabels = {
  text: 'aiModeText',
  search: 'aiModeSearch',
  discover: 'aiModeDiscover',
  batch: 'aiModeBatch',
  view: 'aiModeView',
  suggest: 'aiModeSuggest',
  sync: 'aiModeSync',
  open: 'aiModeOpen',
} as const satisfies Record<
  NonNullable<AiActionDraft>['kind'] | 'text',
  TranslationKey
>;

const discoveryFieldLabels = {
  path: 'searchFieldPath',
  name: 'searchFieldName',
  description: 'searchFieldPlatformDescription',
  topics: 'metadataTopics',
  language: 'candidateRepoLanguage',
  license: 'candidateLicense',
  popularity: 'candidateStars',
} as const satisfies Record<
  (typeof discoveryModelFields)[number],
  TranslationKey
>;

function newAction(mode: string): AiActionDraft {
  switch (mode) {
    case 'search':
      return { kind: 'search' };
    case 'discover':
      return { kind: 'discover', platform: '' };
    case 'batch':
      return { kind: 'batch', fields: ['explanation'] };
    case 'sync':
      return { kind: 'sync', accountId: '' };
    case 'view':
    case 'suggest':
    case 'open':
      return { kind: mode, projectId: '' };
  }
}

export function AiActionPicker({
  action,
  targets,
  onChange,
  disabled,
}: {
  action: AiActionDraft;
  targets: AiTargets | null;
  onChange(action: AiActionDraft): void;
  disabled: boolean;
}) {
  const { t } = useUI();
  const searches =
    action?.kind === 'search' || action?.kind === 'batch' ? action : null;
  const accountIds = searches?.accountIds ?? [];
  return (
    <>
      <div className="sm-field">
        <label htmlFor="ai-action">{t.aiChatAction}</label>
        <select
          id="ai-action"
          disabled={disabled}
          value={action?.kind ?? 'text'}
          onChange={(event) => onChange(newAction(event.target.value))}
        >
          {Object.entries(modeLabels).map(([value, label]) => (
            <option key={value} value={value}>
              {t[label]}
            </option>
          ))}
        </select>
      </div>
      {action?.kind === 'discover' && (
        <div className="sm-field">
          <label htmlFor="ai-discovery-platform">{t.candidateSource}</label>
          <select
            id="ai-discovery-platform"
            disabled={disabled}
            value={action.platform}
            onChange={(event) => {
              const platform = event.target.value;
              if (
                platform === '' ||
                platform === 'github' ||
                platform === 'gitee'
              )
                onChange({ kind: 'discover', platform });
            }}
          >
            <option value="">{t.candidateChooseSource}</option>
            <option value="github">{t.github}</option>
            <option value="gitee">{t.gitee}</option>
          </select>
          <p className="sm-help">
            <strong>{t.aiFieldsSent}</strong> ·{' '}
            {discoveryModelFields
              .map((field) => t[discoveryFieldLabels[field]])
              .join(', ')}
          </p>
        </div>
      )}
      {searches && (
        <>
          {targets?.accounts.length ? (
            <details className="sm-search-fields">
              <summary>
                {t.aiSearchScope} · {accountIds.length || t.aiSearchAllAccounts}
              </summary>
              <div className="sm-search-field-list">
                {targets.accounts.map((account) => (
                  <label key={account.id}>
                    <input
                      type="checkbox"
                      disabled={
                        disabled ||
                        (accountIds.length >= 100 &&
                          !accountIds.includes(account.id))
                      }
                      checked={accountIds.includes(account.id)}
                      onChange={(event) => {
                        const next = event.target.checked
                          ? [...accountIds, account.id]
                          : accountIds.filter((id) => id !== account.id);
                        onChange({
                          ...searches,
                          accountIds: next.length ? next : undefined,
                        });
                      }}
                    />
                    {t[account.platform]} · {account.login}
                  </label>
                ))}
              </div>
            </details>
          ) : null}
          <p className="sm-help">{t.aiSearchPrivacy}</p>
        </>
      )}
      {action?.kind === 'batch' && (
        <fieldset className="sm-search-fields">
          <legend>{t.aiBatchOutputFields}</legend>
          <div className="sm-search-field-list">
            {aiBatchFields.map((field) => (
              <label key={field}>
                <input
                  type="checkbox"
                  disabled={disabled}
                  checked={action.fields.includes(field)}
                  onChange={(event) =>
                    onChange({
                      ...action,
                      fields: event.target.checked
                        ? [...action.fields, field]
                        : action.fields.filter(
                            (selected) => selected !== field,
                          ),
                    })
                  }
                />
                {fieldLabel(field, t)}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {action?.kind === 'sync' && (
        <div className="sm-field">
          <label htmlFor="ai-account">{t.platformAccount}</label>
          <select
            id="ai-account"
            disabled={disabled}
            value={action.accountId}
            onChange={(event) =>
              onChange({ ...action, accountId: event.target.value })
            }
          >
            <option value="">{t.aiChooseAccount}</option>
            {targets?.accounts
              .filter(
                (account) => account.connected && account.starSyncAvailable,
              )
              .map((account) => (
                <option key={account.id} value={account.id}>
                  {t[account.platform]} · {account.login}
                </option>
              ))}
          </select>
          <a href="manager.html#accounts-title">{t.accountsTitle}</a>
        </div>
      )}
      {action && 'projectId' in action && (
        <div className="sm-field">
          <label htmlFor="ai-project">{t.aiSelectedProject}</label>
          <select
            id="ai-project"
            disabled={disabled}
            value={action.projectId}
            onChange={(event) =>
              onChange({ kind: action.kind, projectId: event.target.value })
            }
          >
            <option value="">{t.aiChooseProject}</option>
            {targets?.projects
              .filter((project) => action.kind !== 'open' || project.verified)
              .map((project) => (
                <option key={project.id} value={project.id}>
                  {t[project.platform]} · {project.path} ·{' '}
                  {projectScopeLabel(project.scope, t)}
                </option>
              ))}
          </select>
          {(action.kind === 'view' || action.kind === 'suggest') && (
            <p className="sm-help" id="ai-project-fields">
              <strong>{t.aiFieldsSent}</strong> ·{' '}
              {aiProjectContextFields
                .map((field) => fieldLabel(field, t))
                .join(', ')}
              {action.kind === 'view' &&
                action.searchTurnId &&
                `, ${t.searchText}, ${t.aiKeywordExpansions}`}
            </p>
          )}
        </div>
      )}
    </>
  );
}

export function ProjectRef({ project }: { project: AiProjectRef }) {
  const { t } = useUI();
  return (
    <div>
      <strong>{project.path}</strong>
      <p className="sm-help">
        {t[project.platform]} · {projectScopeLabel(project.scope, t)} ·{' '}
        {t.aiProjectId} <code>{project.id}</code>
      </p>
    </div>
  );
}

export function SyncButton({
  id,
  login,
  disabled,
}: {
  id: string;
  login: string;
  disabled: boolean;
}) {
  const { t } = useUI();
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<
    | { status: Awaited<ReturnType<typeof applicationClient.syncAccount>> }
    | { error: TranslationKey }
    | null
  >(null);
  async function sync() {
    setPending(true);
    setNotice(null);
    try {
      setNotice({ status: await applicationClient.syncAccount(id) });
    } catch (cause) {
      setNotice({ error: aiErrorKey(cause) });
    } finally {
      setPending(false);
    }
  }
  return (
    <div>
      <Button disabled={disabled || pending} onClick={() => void sync()}>
        {pending ? t.syncing : `${t.syncNow} · ${login}`}
      </Button>
      {notice && (
        <Notice danger={'error' in notice || notice.status === 'error'}>
          {'error' in notice
            ? t[notice.error]
            : notice.status === 'complete'
              ? t.aiSyncComplete
              : sourceStatus(notice.status ?? 'not-synced', t)}
        </Notice>
      )}
    </div>
  );
}

export function AiActionCard({
  action,
  targets,
  disabled,
  onPick,
  onOpen,
  onDecision,
}: {
  action: Exclude<AiActionResult, { kind: 'batch' | 'discover' }>;
  targets: AiTargets | null;
  disabled: boolean;
  onPick(projectId: string): void;
  onOpen(id: string): void;
  onDecision(decision: AiDecision): void;
}) {
  const { t } = useUI();
  const previewHeading = useRef<HTMLHeadingElement>(null);
  if (action.kind === 'search') {
    const { result } = action;
    return (
      <section className="sm-ai-stack" aria-label={t.searchResults}>
        <LocalSearchSummary
          state={{ loading: false, error: null, result }}
          snapshot={targets}
        />
        {result.projects.length ? (
          <ol className="sm-search-result-list">
            {result.projects.map((project) => (
              <li key={project.id} className="sm-ai-turn-heading">
                <ProjectRef project={project} />
                <Button
                  variant="quiet"
                  disabled={disabled}
                  onClick={() => onPick(project.id)}
                  aria-label={`${t.aiModeView} · ${project.path} · ${t[project.platform]} · ${projectScopeLabel(project.scope, t)}`}
                >
                  {t.aiModeView}
                </Button>
              </li>
            ))}
          </ol>
        ) : (
          <p className="sm-help" role="status">
            {t.aiNoSyncedMatches}
          </p>
        )}
        {result.completeness.incomplete && (
          <div className="sm-ai-stack">
            {result.completeness.sources.map(
              ({ scope, incomplete, platform }) => {
                if (!incomplete || scope.kind !== 'platform-account')
                  return null;
                // The existing sync entry point checks the latest account and platform permission.
                return (
                  <SyncButton
                    key={scope.accountId}
                    id={scope.accountId}
                    login={`${t[platform]} · ${scope.login}`}
                    disabled={disabled}
                  />
                );
              },
            )}
            <a href="manager.html#accounts-title">{t.aiManageSync}</a>
          </div>
        )}
      </section>
    );
  }
  if (action.kind === 'sync') {
    const { account } = action;
    return (
      <div className="sm-ai-stack">
        <SyncButton
          id={account.id}
          login={`${t[account.platform]} · ${account.login}`}
          disabled={disabled}
        />
        <a href="manager.html#accounts-title">{t.accountsTitle}</a>
      </div>
    );
  }
  if (action.kind === 'open') {
    return (
      <div className="sm-ai-stack">
        <ProjectRef project={action.project} />
        <div>
          <Button onClick={() => onOpen(action.project.id)} disabled={disabled}>
            {t.openRepository}
          </Button>
        </div>
      </div>
    );
  }
  if (action.kind === 'view') return <ProjectRef project={action.project} />;

  const statusLabels = {
    pending: 'aiSuggestionHelp',
    stale: 'aiSuggestionStale',
    dismissed: 'aiSuggestionDismissed',
    applied: 'aiSuggestionApplied',
    unchanged: 'aiSuggestionUnchanged',
  } as const;
  const changes = 'changes' in action ? action.changes : null;
  function decide(decision: AiDecision['decision']) {
    if (
      action.kind !== 'suggest' ||
      (action.status !== 'pending' && action.status !== 'stale')
    )
      return;
    previewHeading.current?.focus();
    onDecision({
      decision,
      revision: action.revision,
      contextRevision: action.contextRevision,
    });
  }
  return (
    <section className="sm-ai-stack" aria-label={t.aiSuggestionPreview}>
      <h3 ref={previewHeading} tabIndex={-1}>
        {t.aiSuggestionPreview}
      </h3>
      <ProjectRef project={action.project} />
      <Notice>{t[statusLabels[action.status]]}</Notice>
      {changes && (
        <>
          <RecordChanges suggestion={action} />
          <div className="sm-button-row">
            <Button
              variant="primary"
              disabled={disabled}
              onClick={() => decide('apply')}
            >
              {
                t[
                  action.status === 'stale'
                    ? 'aiConfirmUpdatedSuggestion'
                    : 'aiConfirmSuggestion'
                ]
              }
            </Button>
            <Button disabled={disabled} onClick={() => decide('dismiss')}>
              {t.aiDismissSuggestion}
            </Button>
          </div>
        </>
      )}
    </section>
  );
}

export function RecordChanges({
  suggestion,
  batch = false,
}: {
  suggestion: AiSuggestion;
  batch?: boolean;
}) {
  const { t } = useUI();
  if (!('changes' in suggestion)) return null;
  const format = (value: string | string[]) =>
    (Array.isArray(value) ? value.join(', ') : value) || t.searchNone;
  return (
    <>
      <p className="sm-help">
        {t.aiRecordVersion} {suggestion.revision}
      </p>
      {recordFieldNames.map((field) => {
        const change = suggestion.changes[field];
        return (
          change && (
            <section className="sm-ai-request-target" key={field}>
              <h4>{fieldLabel(field, t)}</h4>
              <dl>
                <dt className="sm-help">
                  {batch ? t.aiBatchPreviousValue : t.aiCurrentValue}
                </dt>
                <dd className="sm-ai-text">{format(change.before)}</dd>
                <dt className="sm-help">{t.aiProposedValue}</dt>
                <dd className="sm-ai-text">{format(change.after)}</dd>
              </dl>
            </section>
          )
        );
      })}
    </>
  );
}
