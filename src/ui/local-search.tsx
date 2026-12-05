import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import type {
  AppSnapshot,
  LocalSearchField,
  LocalSearchQuery,
  LocalSearchResult,
  Platform,
  PlatformAccount,
} from '../application/types';
import {
  LOCAL_SEARCH_FIELDS,
  localSearchQuerySchema,
} from '../application/local-search';
import { validated } from '../application/validation';
import { applicationClient } from '../runtime/client';
import { errorKey, type TranslationKey } from './i18n';
import { Button, Notice } from './primitives';
import { projectScopeLabel } from './recent-projects';
import { useUI } from './provider';

const DEFAULT_LOCAL_SEARCH_QUERY = validated(localSearchQuerySchema, {});

function localSearchErrorKey(cause: unknown): TranslationKey {
  return cause instanceof Error &&
    (cause.message === 'invalid' || cause.message === 'search-invalid')
    ? 'searchInvalid'
    : errorKey(cause);
}

export function parseLocalSearchQuery(raw: string): LocalSearchQuery {
  try {
    return validated(localSearchQuerySchema, JSON.parse(raw));
  } catch {
    throw new Error('search-invalid');
  }
}

type SearchState = {
  query: LocalSearchQuery;
  draftText: string;
  setDraftText: (value: string) => void;
  updateQuery: (patch: Partial<LocalSearchQuery>) => Promise<boolean>;
  submit: (event: FormEvent, tags?: string) => void;
  result: LocalSearchResult | null;
  loading: boolean;
  error: TranslationKey | null;
};

export function useLocalSearch({
  snapshot,
  initialQuery,
  initialError = null,
  beforeQueryChange,
  onQueryChange,
  enabled = true,
}: {
  snapshot: AppSnapshot | null;
  initialQuery?: LocalSearchQuery;
  initialError?: TranslationKey | null;
  beforeQueryChange?: (result: LocalSearchResult) => Promise<boolean>;
  onQueryChange?: (query: LocalSearchQuery, result: LocalSearchResult) => void;
  enabled?: boolean;
}): SearchState {
  const [query, setQuery] = useState(
    () => initialQuery ?? DEFAULT_LOCAL_SEARCH_QUERY,
  );
  const [draftText, setDraftText] = useState(() => query.text ?? '');
  const [result, setResult] = useState<LocalSearchResult | null>(null);
  const [loading, setLoading] = useState(enabled && !initialError);
  const [error, setError] = useState<TranslationKey | null>(initialError);
  const initialErrorRef = useRef(Boolean(initialError));
  const requestRef = useRef(0);
  // Only committed conditions survive cancelled prompts or external refreshes.
  const queryRef = useRef(query);

  const updateQuery = useCallback(
    async (patch: Partial<LocalSearchQuery>) => {
      let next: LocalSearchQuery;
      try {
        next = validated(localSearchQuerySchema, { ...query, ...patch });
      } catch (cause) {
        setError(localSearchErrorKey(cause));
        return false;
      }
      if (
        JSON.stringify(next) === JSON.stringify(query) &&
        !initialErrorRef.current &&
        !error
      )
        return false;
      const requestId = ++requestRef.current;
      setLoading(true);
      setQuery(next);
      try {
        const preview = await applicationClient.search(next);
        if (requestRef.current !== requestId) return false;
        if (beforeQueryChange && !(await beforeQueryChange(preview))) {
          if (requestRef.current === requestId) {
            setQuery(queryRef.current);
            setLoading(false);
          }
          return false;
        }
        if (requestRef.current !== requestId) return false;
        initialErrorRef.current = false;
        queryRef.current = preview.query;
        setError(null);
        setResult(preview);
        setQuery(preview.query);
        setLoading(false);
        if (patch.text !== undefined) setDraftText(preview.query.text);
        onQueryChange?.(preview.query, preview);
        return true;
      } catch (cause) {
        if (requestRef.current === requestId) {
          setQuery(queryRef.current);
          setError(localSearchErrorKey(cause));
          setLoading(false);
        }
        return false;
      }
    },
    [beforeQueryChange, onQueryChange, query, error],
  );

  const submit = useCallback(
    (event: FormEvent, tags?: string) => {
      event.preventDefault();
      void updateQuery({
        text: draftText,
        ...(tags === undefined ? {} : { tags: tags.split(/[,，\n]/u) }),
      });
    },
    [draftText, updateQuery],
  );

  useEffect(() => {
    if (!enabled) return;
    const requestId = ++requestRef.current;
    setQuery(queryRef.current);
    if (initialErrorRef.current) {
      setLoading(false);
      return;
    }
    if (!snapshot) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setResult(null);
    setError(null);
    applicationClient
      .search(queryRef.current)
      .then((next) => {
        if (requestRef.current !== requestId) return;
        setResult(next);
        setLoading(false);
      })
      .catch((cause) => {
        if (requestRef.current !== requestId) return;
        setResult(null);
        setError(localSearchErrorKey(cause));
        setLoading(false);
      });
    return () => {
      requestRef.current += 1;
    };
  }, [enabled, snapshot]);

  return {
    query,
    draftText,
    setDraftText,
    updateQuery,
    submit,
    result,
    loading,
    error,
  };
}

export function fieldLabel(
  field: LocalSearchField,
  t: Record<TranslationKey, string>,
) {
  return t[
    (
      {
        name: 'searchFieldName',
        owner: 'searchFieldOwner',
        path: 'searchFieldPath',
        platformDescription: 'searchFieldPlatformDescription',
        topics: 'searchFieldTopics',
        note: 'searchFieldNote',
        explanation: 'searchFieldExplanation',
        tags: 'searchFieldTags',
      } as const
    )[field]
  ];
}

function formatTime(
  value: string | null,
  locale: 'zh-CN' | 'en',
  unknown: string,
) {
  if (!value || Number.isNaN(Date.parse(value))) return unknown;
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value));
}

export function sourceStatus(
  status: LocalSearchResult['completeness']['sources'][number]['status'],
  t: Record<TranslationKey, string>,
) {
  switch (status) {
    case 'complete':
      return t.searchSourceComplete;
    case 'not-synced':
      return t.searchSourceNotSynced;
    case 'idle':
      return t.accountSyncIdle;
    case 'syncing':
      return t.syncing;
    case 'error':
      return t.accountSyncError;
    case 'unsupported':
      return t.accountSyncUnsupported;
    case 'disconnected':
      return t.disconnected;
  }
}
function querySummary(
  query: LocalSearchQuery,
  t: Record<TranslationKey, string>,
  accounts: readonly Pick<PlatformAccount, 'id' | 'login'>[],
) {
  const fields = (query.fields ?? LOCAL_SEARCH_FIELDS).map((field) =>
    fieldLabel(field, t),
  );
  const values = [
    `${t.searchText}: ${query.text?.trim() ? `“${query.text.trim()}”` : t.searchAny}`,
    `${t.searchFields}: ${fields.join(', ') || t.searchNone}`,
    `${t.libraryFilter}: ${
      query.starState === 'cancelled'
        ? t.filterCancelled
        : query.starState === 'unconfirmed'
          ? t.filterUnconfirmed
          : query.starState === 'all'
            ? t.filterAll
            : t.filterActive
    }`,
  ];
  if (query.platform) values.push(`${t.platform}: ${t[query.platform]}`);
  if (query.keywordExpansions)
    values.push(
      `${t.aiKeywordExpansions}: ${query.keywordExpansions.join(' / ') || t.searchNone}`,
    );
  const accountIds = query.accountId ? [query.accountId] : query.accountIds;
  if (accountIds?.length) {
    const names = accountIds.map(
      (id) => accounts.find((item) => item.id === id)?.login ?? id,
    );
    values.push(`${t.platformAccount}: ${names.join(', ')}`);
  }
  if (query.tags?.length)
    values.push(`${t.filterTags}: ${query.tags.join(', ')}`);
  if (query.hasNote !== undefined)
    values.push(`${t.hasNote}: ${query.hasNote ? t.searchYes : t.searchNo}`);
  if (query.hasExplanation !== undefined)
    values.push(
      `${t.hasExplanation}: ${query.hasExplanation ? t.searchYes : t.searchNo}`,
    );
  if (query.availability)
    values.push(
      `${t.availability}: ${
        query.availability === 'available'
          ? t.searchAvailabilityAvailable
          : query.availability === 'unknown'
            ? t.searchAvailabilityUnknown
            : t.searchAvailabilityInaccessible
      }`,
    );
  values.push(
    `${t.sortResults}: ${
      query.sort === 'starred-desc'
        ? t.searchSortStarred
        : query.sort === 'updated-desc'
          ? t.searchSortUpdated
          : query.sort === 'name-asc'
            ? t.searchSortName
            : t.searchSortModified
    }`,
  );
  return values.join(' · ');
}

export function LocalSearchSummary({
  state,
  snapshot,
}: {
  state: Pick<SearchState, 'loading' | 'error'> & {
    result: Pick<
      LocalSearchResult,
      'query' | 'total' | 'coverage' | 'completeness'
    > | null;
  };
  snapshot: {
    accounts: readonly Pick<PlatformAccount, 'id' | 'login'>[];
  } | null;
}) {
  const { t, preferences } = useUI();
  if (state.loading)
    return (
      <p className="sm-search-status" role="status">
        {t.searching}
      </p>
    );
  if (state.error) return <Notice danger>{t[state.error]}</Notice>;
  if (!state.result) return null;
  const { result } = state;
  return (
    <div className="sm-search-summary" role="status" aria-live="polite">
      <p>
        <strong>
          {t.searchCount.replace('{count}', String(result.total))}
        </strong>
        {' · '}
        {t.searchConditions}:{' '}
        {querySummary(result.query, t, snapshot?.accounts ?? [])}
      </p>
      <p className="sm-help">
        {t.searchCoverage}:{' '}
        {result.coverage.map((field) => fieldLabel(field, t)).join(', ') ||
          t.searchNone}
      </p>
      <div>
        <strong>{t.searchSources}</strong>
        {result.completeness.sources.length ? (
          <ul className="sm-search-sources">
            {result.completeness.sources.map((source, index) => (
              <li key={`${source.platform}-${index}`}>
                <span>
                  {t[source.platform]} · {projectScopeLabel(source.scope, t)} ·{' '}
                  {sourceStatus(source.status, t)}
                  {source.incomplete ? ` · ${t.searchIncomplete}` : ''}
                </span>
                <span className="sm-help">
                  {t.searchSyncedAt}:{' '}
                  {formatTime(
                    source.lastSuccessfulAt,
                    preferences.locale,
                    t.unknownValue,
                  )}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="sm-help">{t.searchNoSources}</p>
        )}
        <p className="sm-help">
          {result.completeness.incomplete
            ? t.searchIncomplete
            : t.searchComplete}
        </p>
      </div>
    </div>
  );
}

export function LocalSearchControls({
  state,
  snapshot,
  mode = 'manager',
  onOpenFullResults,
}: {
  state: SearchState;
  snapshot: AppSnapshot | null;
  mode?: 'manager' | 'popup';
  onOpenFullResults?: () => Promise<void> | void;
}) {
  const { t } = useUI();
  const id = useId();
  const appliedTags = state.query.tags?.join(', ') ?? '';
  const [draftTags, setDraftTags] = useState(appliedTags);
  useEffect(() => setDraftTags(appliedTags), [appliedTags]);
  const accountOptions = snapshot?.accounts.filter(
    (account) =>
      !state.query.platform || account.platform === state.query.platform,
  );
  const fields = state.query.fields ?? LOCAL_SEARCH_FIELDS;
  const update = (patch: Partial<LocalSearchQuery>) => {
    void state.updateQuery(patch);
  };
  return (
    <section
      className={`sm-local-search sm-local-search-${mode}`}
      aria-label={mode === 'popup' ? t.quickLocalSearch : t.localSearch}
    >
      <form
        className="sm-search-form"
        onSubmit={(event) =>
          state.submit(event, mode === 'manager' ? draftTags : undefined)
        }
      >
        <label htmlFor={`${id}-text`}>{t.searchLocalStars}</label>
        <div className="sm-search-input-row">
          <input
            id={`${id}-text`}
            type="text"
            disabled={state.loading}
            value={state.draftText}
            maxLength={2000}
            placeholder={t.searchPlaceholder}
            onChange={(event) => state.setDraftText(event.target.value)}
          />
          <Button
            type="submit"
            variant={mode === 'popup' ? 'secondary' : 'primary'}
            disabled={state.loading}
          >
            {t.search}
          </Button>
        </div>
        {mode === 'manager' && (
          <>
            <label htmlFor={`${id}-star-state`}>{t.libraryFilter}</label>
            <select
              id={`${id}-star-state`}
              disabled={state.loading}
              value={state.query.starState ?? 'active'}
              onChange={(event) =>
                update({
                  starState: event.target
                    .value as LocalSearchQuery['starState'],
                })
              }
            >
              <option value="active">{t.filterActive}</option>
              <option value="cancelled">{t.filterCancelled}</option>
              <option value="unconfirmed">{t.filterUnconfirmed}</option>
              <option value="all">{t.filterAll}</option>
            </select>
            <div className="sm-search-grid">
              <div>
                <label htmlFor={`${id}-platform`}>{t.platform}</label>
                <select
                  id={`${id}-platform`}
                  disabled={state.loading}
                  value={state.query.platform ?? ''}
                  onChange={(event) => {
                    const platform = event.target.value as Platform | '';
                    update({
                      platform: platform || undefined,
                      accountId:
                        platform &&
                        state.query.accountId &&
                        !snapshot?.accounts.some(
                          (account) =>
                            account.id === state.query.accountId &&
                            account.platform === platform,
                        )
                          ? undefined
                          : state.query.accountId,
                    });
                  }}
                >
                  <option value="">{t.searchAny}</option>
                  <option value="github">{t.github}</option>
                  <option value="gitee">{t.gitee}</option>
                </select>
              </div>
              <div>
                <label htmlFor={`${id}-account`}>{t.platformAccount}</label>
                <select
                  id={`${id}-account`}
                  disabled={state.loading}
                  value={state.query.accountId ?? ''}
                  onChange={(event) =>
                    update({ accountId: event.target.value || undefined })
                  }
                >
                  <option value="">{t.searchAny}</option>
                  {state.query.accountId &&
                    !accountOptions?.some(
                      (account) => account.id === state.query.accountId,
                    ) && (
                      <option value={state.query.accountId}>
                        {t.unknownValue} ({state.query.accountId})
                      </option>
                    )}
                  {accountOptions?.map((account) => (
                    <option key={account.id} value={account.id}>
                      {t[account.platform]} · {account.login}
                    </option>
                  ))}
                </select>
              </div>
              <label htmlFor={`${id}-tags`}>
                {t.filterTags}
                <input
                  id={`${id}-tags`}
                  type="text"
                  value={draftTags}
                  disabled={state.loading}
                  placeholder={t.tagsPlaceholder}
                  onChange={(event) => setDraftTags(event.target.value)}
                />
              </label>
              {(
                [
                  ['hasNote', t.hasNote],
                  ['hasExplanation', t.hasExplanation],
                ] as const
              ).map(([key, label]) => (
                <div key={key}>
                  <label htmlFor={`${id}-${key}`}>{label}</label>
                  <select
                    id={`${id}-${key}`}
                    disabled={state.loading}
                    value={
                      state.query[key] === undefined
                        ? ''
                        : String(state.query[key])
                    }
                    onChange={(event) =>
                      update({
                        [key]:
                          event.target.value === ''
                            ? undefined
                            : event.target.value === 'true',
                      })
                    }
                  >
                    <option value="">{t.searchAny}</option>
                    <option value="true">{t.searchYes}</option>
                    <option value="false">{t.searchNo}</option>
                  </select>
                </div>
              ))}
              <div>
                <label htmlFor={`${id}-availability`}>{t.availability}</label>
                <select
                  id={`${id}-availability`}
                  disabled={state.loading}
                  value={state.query.availability ?? ''}
                  onChange={(event) =>
                    update({
                      availability: (event.target.value ||
                        undefined) as LocalSearchQuery['availability'],
                    })
                  }
                >
                  <option value="">{t.searchAny}</option>
                  <option value="available">
                    {t.searchAvailabilityAvailable}
                  </option>
                  <option value="unknown">{t.searchAvailabilityUnknown}</option>
                  <option value="inaccessible">
                    {t.searchAvailabilityInaccessible}
                  </option>
                </select>
              </div>
              <div>
                <label htmlFor={`${id}-sort`}>{t.sortResults}</label>
                <select
                  id={`${id}-sort`}
                  disabled={state.loading}
                  value={state.query.sort ?? 'modified-desc'}
                  onChange={(event) =>
                    update({
                      sort: event.target.value as LocalSearchQuery['sort'],
                    })
                  }
                >
                  <option value="starred-desc">{t.searchSortStarred}</option>
                  <option value="modified-desc">{t.searchSortModified}</option>
                  <option value="updated-desc">{t.searchSortUpdated}</option>
                  <option value="name-asc">{t.searchSortName}</option>
                </select>
              </div>
            </div>
            <fieldset className="sm-search-fields">
              <legend>{t.searchFields}</legend>
              <div className="sm-search-field-list">
                {LOCAL_SEARCH_FIELDS.map((field) => (
                  <label key={field}>
                    <input
                      type="checkbox"
                      checked={fields.includes(field)}
                      disabled={
                        state.loading ||
                        (fields.length === 1 && fields.includes(field))
                      }
                      onChange={(event) => {
                        const next = event.target.checked
                          ? [...fields, field]
                          : fields.filter((item) => item !== field);
                        update({ fields: next });
                      }}
                    />
                    {fieldLabel(field, t)}
                  </label>
                ))}
              </div>
              <p className="sm-help">{t.searchScope}</p>
            </fieldset>
          </>
        )}
      </form>
      {(mode === 'manager' || state.query.text || state.error) && (
        <LocalSearchSummary state={state} snapshot={snapshot} />
      )}
      {onOpenFullResults && state.result?.query.text && (
        <Button
          className="sm-search-open-full"
          disabled={state.loading || !state.result}
          onClick={() => void onOpenFullResults()}
        >
          {t.openFullResults}
        </Button>
      )}
    </section>
  );
}

export function LocalSearchResults({
  state,
  selectedId,
  onSelect,
}: {
  state: SearchState;
  selectedId: string | null;
  onSelect: (id: string) => Promise<void> | void;
}) {
  const { t } = useUI();
  if (state.loading || state.error) return null;
  const projects = state.result?.projects.slice(0, 5) ?? [];
  return (
    <section className="sm-search-results" aria-label={t.searchResults}>
      {state.result && projects.length ? (
        <>
          {state.result.total > 5 && (
            <p className="sm-help">{t.searchQuickLimit}</p>
          )}
          <ul className="sm-search-result-list">
            {projects.map((project) => (
              <li key={project.id}>
                <button
                  className={`sm-search-result ${selectedId === project.id ? 'is-selected' : ''}`}
                  aria-current={selectedId === project.id ? 'true' : undefined}
                  onClick={() => void onSelect(project.id)}
                >
                  <span className="sm-project-choice-name">
                    {project.repository.owner}/{project.repository.name}
                  </span>
                  <span className="sm-project-choice-scope">
                    <span className="sm-badge">
                      {t[project.repository.platform]}
                    </span>{' '}
                    {projectScopeLabel(project.scope, t)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : state.result ? (
        <p className="sm-help" role="status">
          {t.searchNoMatches}
        </p>
      ) : null}
    </section>
  );
}
