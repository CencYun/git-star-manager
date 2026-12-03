import {
  aiEndpoint,
  aiId,
  aiRevision,
  aiSendInputSchema,
  validateAiProfile,
  type AiChat,
  type AiConversation,
  type AiOutcome,
  type AiProfile,
  type AiSendInput,
  type AiTarget,
  type AiTextMessage,
  type AiTextProvider,
  type AiTurn,
} from './ai-chat-types';
import { result } from './idb-request';
import { ApplicationError, validated } from './validation';

export const aiStores = [
  'ai-profiles',
  'ai-conversations',
  'ai-credentials',
] as const;
const [profileStore, conversationStore, credentialStore] = aiStores;
const maxOutput = 64_000;
const maxContext = 96_000;
const maxContextTurns = 20;
const requestTimeout = 120_000;

export interface AiDependencies {
  otherSavedTokens?(): Promise<string[]>;
  canAccess(permission: string): Promise<boolean>;
  removeAccess?(permission: string): Promise<void>;
  requestText: AiTextProvider;
}

interface StoredProfile extends AiTarget {
  id: string;
  revision: number;
  credentialRef: string | null;
}

interface StoredCredential {
  id: string;
  key: string;
}

interface StoredConversation extends AiConversation {
  runningTurnId: string | null;
  updatedAt: string;
}

interface ActiveTurn {
  turnId: string;
  controller: AbortController;
  operation?: Promise<AiOutcome>;
}

type Transaction = <T>(
  stores: string[],
  mode: IDBTransactionMode,
  work: (tx: IDBTransaction) => Promise<T>,
) => Promise<T>;

function targetOf({
  name,
  protocol,
  endpoint,
  model,
  streaming,
}: AiTarget): AiTarget {
  return { name, protocol, endpoint, model, streaming };
}

function profileView(profile: StoredProfile): AiProfile {
  return {
    ...targetOf(profile),
    id: profile.id,
    revision: profile.revision,
    hasApiKey: profile.credentialRef !== null,
  };
}

function contextFor(
  turns: AiTurn[],
  profile: StoredProfile,
  message: string,
): AiTextMessage[] {
  const messages: AiTextMessage[] = [{ role: 'user', content: message }];
  let length = message.length;
  for (
    let index = turns.length - 1;
    index >= 0 && messages.length < 2 * maxContextTurns;
    index--
  ) {
    const turn = turns[index];
    if (
      !turn ||
      turn.profileId !== profile.id ||
      turn.profileRevision !== profile.revision
    )
      break;
    if (turn.status !== 'succeeded') continue;
    length += turn.user.length + turn.assistant.length;
    if (length > maxContext) break;
    messages.unshift(
      { role: 'user', content: turn.user },
      { role: 'assistant', content: turn.assistant },
    );
  }
  return messages;
}

// A credential echoed across stream events must not reach even an intermediate checkpoint.
function withoutCredentials(
  output: string,
  secrets: string[],
  holdPrefix: boolean,
): string {
  let clean = output;
  for (const secret of secrets) clean = clean.replaceAll(secret, '•••');
  if (!holdPrefix) return clean;
  let withheld = 0;
  for (const secret of secrets) {
    for (
      let length = Math.min(secret.length - 1, clean.length);
      length > withheld;
      length--
    ) {
      if (clean.endsWith(secret.slice(0, length))) {
        withheld = length;
        break;
      }
    }
  }
  return clean.slice(0, clean.length - withheld);
}

function failure(error: unknown): AiOutcome {
  return {
    status: 'failed',
    error: error instanceof ApplicationError ? error.code : 'network',
  };
}

export function createAiChat(
  transaction: Transaction,
  nowIso: () => string,
  dependencies?: AiDependencies,
): AiChat & { stop(): Promise<void> } {
  const active = new Map<string, ActiveTurn>();
  let profileWrites = Promise.resolve();

  function changeProfiles<T>(work: () => Promise<T>): Promise<T> {
    const operation = profileWrites.then(work);
    profileWrites = operation.then(
      () => undefined,
      () => undefined,
    );
    return operation;
  }

  async function releaseUnusedAccess(permission: string) {
    if (!dependencies?.removeAccess) return;
    const inUse = await transaction([profileStore], 'readonly', async (tx) => {
      const profiles = await result<StoredProfile[]>(
        tx.objectStore(profileStore).getAll(),
      );
      return profiles.some(
        ({ endpoint }) => aiEndpoint(endpoint).permission === permission,
      );
    });
    if (!inUse) await dependencies.removeAccess(permission);
  }

  function requireProvider() {
    if (!dependencies) throw new ApplicationError('unsupported');
    return dependencies;
  }

  async function storedProfile(
    store: IDBObjectStore,
    id: string,
    revision: number,
  ) {
    const profile = await result<StoredProfile | undefined>(store.get(id));
    if (!profile) throw new ApplicationError('not-found');
    if (profile.revision !== revision) throw new ApplicationError('conflict');
    return profile;
  }

  async function recover(store: IDBObjectStore, value: StoredConversation) {
    const runningId = value.runningTurnId;
    if (runningId && active.get(value.id)?.turnId !== runningId) {
      value.turns = value.turns.map((turn) =>
        turn.id === runningId && turn.status === 'running'
          ? { ...turn, status: 'interrupted' }
          : turn,
      );
      value.runningTurnId = null;
      if (value.turns.length) await result(store.put(value));
      else await result(store.delete(value.id));
    }
    return value;
  }

  async function reserve(input: AiSendInput, id: string) {
    return transaction([...aiStores], 'readwrite', async (tx) => {
      const profiles = tx.objectStore(profileStore);
      const profile = await storedProfile(
        profiles,
        input.profileId,
        input.profileRevision,
      );
      const credentials = await result<StoredCredential[]>(
        tx.objectStore(credentialStore).getAll(),
      );
      const store = tx.objectStore(conversationStore);
      const stored = await result<StoredConversation | undefined>(
        store.get(id),
      );
      const value = stored && (await recover(store, stored));
      if (
        value?.runningTurnId ||
        value?.turns.some((turn) => turn.id === input.turnId)
      )
        throw new ApplicationError('ai-busy');
      if (input.conversationId !== null && !value?.turns.length)
        throw new ApplicationError('not-found');
      if (input.conversationId === null && value?.turns.length)
        throw new ApplicationError('conflict');
      const turns = value?.turns ?? [];
      // Reserve the turn without durably recording a prompt that may never reach the provider.
      await result(
        store.put({
          id,
          turns,
          updatedAt: value?.updatedAt ?? nowIso(),
          runningTurnId: input.turnId,
        } satisfies StoredConversation),
      );
      return {
        profile,
        credentials,
        messages: contextFor(turns, profile, input.message),
      };
    });
  }

  async function checkpoint(id: string, turn: AiTurn, keepEmpty = false) {
    return transaction([conversationStore], 'readwrite', async (tx) => {
      const store = tx.objectStore(conversationStore);
      const value = await result<StoredConversation | undefined>(store.get(id));
      if (value?.runningTurnId !== turn.id) return false;
      if (value.turns.at(-1)?.id === turn.id) value.turns.pop();
      if (turn.status === 'running' || keepEmpty || turn.assistant.trim()) {
        value.turns.push(turn.assistant.trim() ? turn : { ...turn, user: '' });
        value.updatedAt = nowIso();
      }
      if (turn.status !== 'running') value.runningTurnId = null;
      if (value.turns.length) await result(store.put(value));
      else await result(store.delete(id));
      return true;
    });
  }

  async function run(input: AiSendInput, id: string, signal: AbortSignal) {
    const provider = requireProvider();
    const { profile, credentials, messages } = await reserve(input, id);
    const target = targetOf(profile);
    let output = '';
    let assistant = '';
    let outcome: AiOutcome;
    let secrets: string[] = [];
    let dispatched = false;
    const turn = {
      id: input.turnId,
      profileId: profile.id,
      profileRevision: profile.revision,
      target,
      user: input.message,
    };
    try {
      const key =
        credentials.find(({ id }) => id === profile.credentialRef)?.key ?? null;
      if (profile.credentialRef && !key)
        throw new ApplicationError('unauthorized');
      const tokens = (await provider.otherSavedTokens?.()) ?? [];
      secrets = [
        ...new Set(
          [...credentials.map(({ key }) => key), ...tokens].filter(Boolean),
        ),
      ].sort((a, b) => b.length - a.length);
      if (
        messages.some(({ content }) =>
          secrets.some((secret) => content.includes(secret)),
        )
      )
        throw new ApplicationError('ai-secret');
      if (!(await provider.canAccess(aiEndpoint(target.endpoint).permission)))
        throw new ApplicationError('permission');
      signal.throwIfAborted();
      if (
        !(await checkpoint(id, {
          ...turn,
          user: '',
          assistant: '',
          status: 'running',
        }))
      )
        throw new ApplicationError('ai-interrupted');
      signal.throwIfAborted();
      dispatched = true;
      await provider.requestText(
        target,
        key,
        messages,
        signal,
        async (text, mode) => {
          signal.throwIfAborted();
          if (mode === 'replace') output = '';
          const room = maxOutput - output.length;
          output += text.slice(0, room);
          if (target.streaming) {
            const safe = withoutCredentials(output, secrets, true);
            if (safe.trim() && safe !== assistant) {
              assistant = safe;
              if (
                !(await checkpoint(id, {
                  ...turn,
                  assistant,
                  status: 'running',
                }))
              )
                throw new ApplicationError('ai-interrupted');
            }
          }
          if (text.length > room) throw new ApplicationError('ai-incomplete');
        },
      );
      signal.throwIfAborted();
      if (!output.trim()) throw new ApplicationError('ai-capability');
      outcome = { status: 'succeeded' };
    } catch (error) {
      if (signal.reason === 'cancelled') outcome = { status: 'cancelled' };
      else if (
        signal.reason === 'interrupted' ||
        (error instanceof ApplicationError && error.code === 'ai-interrupted')
      )
        outcome = { status: 'interrupted' };
      else if (signal.reason === 'timeout')
        outcome = failure(new ApplicationError('ai-timeout'));
      else outcome = failure(error);
    }
    // On incomplete streams keep trailing prefixes hidden because they might be partial credentials.
    const safe = withoutCredentials(
      output,
      secrets,
      outcome.status !== 'succeeded',
    );
    return (await checkpoint(
      id,
      { ...turn, assistant: safe, ...outcome },
      dispatched && outcome.status === 'interrupted',
    ))
      ? outcome
      : ({ status: 'interrupted' } satisfies AiOutcome);
  }

  return {
    profiles() {
      return transaction([profileStore], 'readonly', async (tx) => {
        const profiles = await result<StoredProfile[]>(
          tx.objectStore(profileStore).getAll(),
        );
        return profiles
          .map(profileView)
          .sort((left, right) => left.name.localeCompare(right.name));
      });
    },
    async saveProfile(input) {
      const provider = requireProvider();
      const {
        profile: {
          edit,
          name,
          protocol,
          model,
          streaming,
          credential,
          endpoint,
        },
        permission,
      } = validateAiProfile(input);
      return changeProfiles(async () => {
        let change: { saved: StoredProfile; previousEndpoint?: string };
        try {
          if (!(await provider.canAccess(permission)))
            throw new ApplicationError('permission');
          change = await transaction(
            [profileStore, credentialStore],
            'readwrite',
            async (tx) => {
              const profiles = tx.objectStore(profileStore);
              const credentials = tx.objectStore(credentialStore);
              const previous =
                edit && (await storedProfile(profiles, edit.id, edit.revision));
              if (
                credential.action === 'keep' &&
                previous?.credentialRef &&
                (previous.endpoint !== endpoint ||
                  previous.protocol !== protocol)
              ) {
                throw new ApplicationError('ai-key-target');
              }
              let credentialRef = previous?.credentialRef ?? null;
              if (credential.action !== 'keep') {
                if (credentialRef)
                  await result(credentials.delete(credentialRef));
                credentialRef = null;
                if (credential.action === 'replace') {
                  credentialRef = crypto.randomUUID();
                  await result(
                    credentials.put({
                      id: credentialRef,
                      key: credential.apiKey,
                    } satisfies StoredCredential),
                  );
                }
              }
              const saved: StoredProfile = {
                id: edit?.id ?? crypto.randomUUID(),
                revision: (edit?.revision ?? 0) + 1,
                name,
                protocol,
                endpoint,
                model,
                streaming,
                credentialRef,
              };
              await result(profiles.put(saved));
              return { saved, previousEndpoint: previous?.endpoint };
            },
          );
        } catch (error) {
          await releaseUnusedAccess(permission).catch(() => undefined);
          throw error;
        }
        const { saved, previousEndpoint } = change;
        if (previousEndpoint && previousEndpoint !== endpoint)
          await releaseUnusedAccess(
            aiEndpoint(previousEndpoint).permission,
          ).catch(() => undefined);
        return profileView(saved);
      });
    },
    async deleteProfile(id, revision) {
      requireProvider();
      validated(aiId, id);
      validated(aiRevision, revision);
      await changeProfiles(async () => {
        const profile = await transaction(
          [profileStore, credentialStore],
          'readwrite',
          async (tx) => {
            const profiles = tx.objectStore(profileStore);
            const profile = await storedProfile(profiles, id, revision);
            await result(profiles.delete(id));
            if (profile.credentialRef)
              await result(
                tx.objectStore(credentialStore).delete(profile.credentialRef),
              );
            return profile;
          },
        );
        await releaseUnusedAccess(
          aiEndpoint(profile.endpoint).permission,
        ).catch(() => undefined);
      });
    },
    conversations() {
      return transaction([conversationStore], 'readwrite', async (tx) => {
        const store = tx.objectStore(conversationStore);
        const values = await result<StoredConversation[]>(store.getAll());
        const items = [];
        for (const value of values) {
          await recover(store, value);
          const first = value.turns.find((turn) => turn.user);
          if (value.turns.length)
            items.push({
              id: value.id,
              title: first
                ? first.user.replace(/\s+/g, ' ').slice(0, 96)
                : null,
              updatedAt: value.updatedAt,
            });
        }
        return items
          .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
          .map(({ id, title }) => ({ id, title }));
      });
    },
    async conversation(id) {
      validated(aiId, id);
      return transaction([conversationStore], 'readwrite', async (tx) => {
        const store = tx.objectStore(conversationStore);
        const value = await result<StoredConversation | undefined>(
          store.get(id),
        );
        if (value) await recover(store, value);
        return value?.turns.length ? { id, turns: value.turns } : null;
      });
    },
    async send(raw) {
      const input = validated(aiSendInputSchema, raw);
      const id = input.conversationId ?? input.turnId;
      if (active.has(id)) throw new ApplicationError('ai-busy');
      const controller = new AbortController();
      const running: ActiveTurn = { turnId: input.turnId, controller };
      active.set(id, running);
      const timeout = setTimeout(
        () => controller.abort('timeout'),
        requestTimeout,
      );
      const operation = run(input, id, controller.signal);
      running.operation = operation;
      try {
        return await operation;
      } finally {
        clearTimeout(timeout);
        active.delete(id);
      }
    },
    async cancel(id, turnId) {
      validated(aiId, id);
      validated(aiId, turnId);
      const running = active.get(id);
      if (running?.turnId === turnId) running.controller.abort('cancelled');
    },
    async deleteTurn(id, turnId) {
      validated(aiId, id);
      validated(aiId, turnId);
      if (active.has(id)) throw new ApplicationError('ai-busy');
      await transaction([conversationStore], 'readwrite', async (tx) => {
        const store = tx.objectStore(conversationStore);
        const value = await result<StoredConversation | undefined>(
          store.get(id),
        );
        if (!value) return;
        await recover(store, value);
        value.turns = value.turns.filter((turn) => turn.id !== turnId);
        if (value.turns.length) await result(store.put(value));
        else await result(store.delete(id));
      });
    },
    async deleteConversation(id) {
      validated(aiId, id);
      if (active.has(id)) throw new ApplicationError('ai-busy');
      await transaction([conversationStore], 'readwrite', async (tx) => {
        await result(tx.objectStore(conversationStore).delete(id));
      });
    },
    async clearHistory() {
      if (active.size) throw new ApplicationError('ai-busy');
      await transaction([conversationStore], 'readwrite', async (tx) => {
        await result(tx.objectStore(conversationStore).clear());
      });
    },
    async stop() {
      const running = [...active.values()];
      for (const item of running) item.controller.abort('interrupted');
      await Promise.allSettled(running.map((item) => item.operation));
    },
  };
}
