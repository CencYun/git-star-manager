import { z } from 'zod';
import type { AiTransaction } from './ai-batch';
import type { DiscoveryHit, DiscoveryRepository } from './discovery';
import { result } from './idb-request';
import type { Platform, PlatformAccount, StarProject } from './types';
import { ApplicationError, recordFieldsSchema, validated } from './validation';

export const candidateStore = 'candidates';
export const candidatePreviewStore = 'candidate-previews';
const stableId = z.string().regex(/^[1-9]\d{0,29}$/);
const candidateId = z.string().regex(/^(github|gitee):[1-9]\d{0,29}$/);
const candidateVersionSchema = z.strictObject({
  id: candidateId,
  revision: z.uuid(),
});
const candidateFieldsSchema = recordFieldsSchema.pick({
  note: true,
  tags: true,
});

export const candidateSaveSchema = z.strictObject({
  conversationId: z.uuid(),
  turnId: z.uuid(),
  stableId,
});
export const candidateEditSchema = candidateVersionSchema.extend(
  candidateFieldsSchema.shape,
);
export const maxCandidateRemoval = 100;
export const candidateRemoveSchema = z
  .array(candidateVersionSchema)
  .min(1)
  .max(maxCandidateRemoval);

export type CandidateSave = z.input<typeof candidateSaveSchema>;
type CandidateEdit = z.input<typeof candidateEditSchema>;
type CandidateRemove = z.input<typeof candidateRemoveSchema>;

export const candidatePromotionSchema = z.strictObject({
  id: candidateId,
  accountId: z.uuid(),
});
export const candidateConfirmationSchema = z.strictObject({
  id: candidateId,
  previewId: z.uuid(),
});
export type CandidatePromotion = z.input<typeof candidatePromotionSchema>;
export type CandidateConfirmation = z.input<typeof candidateConfirmationSchema>;

type CandidateFields = z.output<typeof candidateFieldsSchema>;
interface CandidatePromotionPlan {
  login: string;
  repositoryUrl: string;
  existing: { projectId: string; revision: number } | null;
  candidate: CandidateFields;
  before: CandidateFields;
  after: CandidateFields;
  candidateKept: boolean;
}
export interface CandidatePromotionPreview extends CandidatePromotionPlan {
  candidateRevision: string;
  confirmation: CandidateConfirmation;
}
export interface StoredCandidatePreview extends CandidateConfirmation {
  accountId: string;
  login: string;
  candidateRevision: string;
  repositoryUrl: string;
  existing: CandidatePromotionPlan['existing'];
}
export interface CandidatePromotionResult {
  projectId: string;
  candidateKept: boolean;
}

export function candidatePromotionPlan(
  candidate: ProjectCandidate,
  account: PlatformAccount,
  repositoryUrl: string,
  existing?: StarProject,
): CandidatePromotionPlan {
  const before = {
    note: existing?.record.note ?? '',
    tags: existing?.record.tags ?? [],
  };
  const candidateFields = { note: candidate.note, tags: candidate.tags };
  const after = existing ? before : candidateFields;
  return {
    login: account.login,
    repositoryUrl,
    existing: existing
      ? { projectId: existing.id, revision: existing.record.revision }
      : null,
    candidate: candidateFields,
    before,
    after,
    candidateKept:
      (Boolean(candidate.note) && candidate.note !== after.note) ||
      candidate.tags.some((tag) => !after.tags.includes(tag)),
  };
}

export interface ProjectCandidate extends DiscoveryHit {
  id: string;
  note: string;
  tags: string[];
  revision: string;
}

export interface CandidateMatch {
  accountId: string;
  login: string;
  projectId: string;
}
export type CandidateHit = DiscoveryHit & { matches: CandidateMatch[] };
export type CandidateView = ProjectCandidate & CandidateHit;

export type CandidateAccount = Pick<
  PlatformAccount,
  'id' | 'platform' | 'login' | 'connected'
>;
export interface CandidateList {
  rows: CandidateView[];
  accounts: CandidateAccount[];
  verificationAvailable: Record<Platform, boolean>;
}

export interface CandidateManagement {
  list(): Promise<CandidateList>;
  edit(input: CandidateEdit): Promise<ProjectCandidate>;
  remove(input: CandidateRemove): Promise<void>;
  preview(input: CandidatePromotion): Promise<CandidatePromotionPreview>;
  confirm(input: CandidateConfirmation): Promise<CandidatePromotionResult>;
}

export function discoveryRepositoryId({
  platform,
  stableId,
}: DiscoveryRepository) {
  return `${platform}:${stableId}`;
}

export async function getCandidate(store: IDBObjectStore, id: string) {
  const candidate = await result<ProjectCandidate | undefined>(store.get(id));
  if (!candidate) throw new ApplicationError('not-found');
  return candidate;
}

export async function saveDiscoveredCandidate(
  tx: IDBTransaction,
  input: CandidateSave,
  hits: DiscoveryHit[],
): Promise<ProjectCandidate> {
  const hit = hits.find(
    ({ repository }) => repository.stableId === input.stableId,
  );
  if (!hit) throw new ApplicationError('not-found');
  const id = discoveryRepositoryId(hit.repository);
  const store = tx.objectStore(candidateStore);
  const existing = await result<ProjectCandidate | undefined>(store.get(id));
  if (existing) return existing;
  const candidate = {
    repository: hit.repository,
    reason: hit.reason,
    id,
    revision: crypto.randomUUID(),
    note: '',
    tags: [],
  };
  await result(store.add(candidate));
  return candidate;
}

export function withCandidateMatches<T extends DiscoveryHit>(
  candidates: T[],
  projects: StarProject[],
  accounts: PlatformAccount[],
): (T & CandidateHit)[] {
  const matches = new Map<string, CandidateMatch[]>();
  const accountById = new Map(accounts.map((account) => [account.id, account]));
  for (const { id, repository, scope, starState } of projects) {
    if (
      scope.kind !== 'platform-account' ||
      (starState !== 'api-confirmed' && starState !== 'page-confirmed')
    )
      continue;
    const account = accountById.get(scope.accountId);
    if (!account || account.platform !== repository.platform) continue;
    const key =
      repository.stableId === null
        ? repository.url
        : `${repository.platform}:${repository.stableId}`;
    const group = matches.get(key) ?? [];
    group.push({ accountId: account.id, login: account.login, projectId: id });
    matches.set(key, group);
  }
  return candidates.map((candidate) => {
    const exact =
      matches.get(discoveryRepositoryId(candidate.repository)) ?? [];
    const byUrl = matches.get(candidate.repository.url) ?? [];
    return {
      ...candidate,
      matches: [
        ...exact,
        ...byUrl.filter(
          ({ accountId }) =>
            !exact.some((match) => match.accountId === accountId),
        ),
      ],
    };
  });
}

export async function candidateViews(
  tx: IDBTransaction,
  projects: StarProject[],
  accounts: PlatformAccount[],
) {
  const candidates = await result<ProjectCandidate[]>(
    tx.objectStore(candidateStore).getAll(),
  );
  candidates.sort((left, right) =>
    left.repository.url.localeCompare(right.repository.url),
  );
  return withCandidateMatches(candidates, projects, accounts);
}

export function createCandidateEdits(transaction: AiTransaction) {
  return {
    async edit(input: CandidateEdit) {
      const { id, revision, note, tags } = validated(
        candidateEditSchema,
        input,
      );
      return transaction(
        [candidateStore, candidatePreviewStore],
        'readwrite',
        async (tx) => {
          const store = tx.objectStore(candidateStore);
          const current = await getCandidate(store, id);
          if (current.revision !== revision)
            throw new ApplicationError('conflict');
          const updated = {
            ...current,
            revision: crypto.randomUUID(),
            note,
            tags: [...new Set(tags.filter(Boolean))],
          };
          await result(store.put(updated));
          await result(tx.objectStore(candidatePreviewStore).delete(id));
          return updated;
        },
      );
    },
    async remove(input: CandidateRemove) {
      const candidates = validated(candidateRemoveSchema, input);
      if (new Set(candidates.map(({ id }) => id)).size !== candidates.length)
        throw new ApplicationError('invalid');
      await transaction(
        [candidateStore, candidatePreviewStore],
        'readwrite',
        async (tx) => {
          const store = tx.objectStore(candidateStore);
          for (const { id, revision } of candidates) {
            const current = await getCandidate(store, id);
            if (current.revision !== revision)
              throw new ApplicationError('conflict');
            await result(store.delete(id));
            await result(tx.objectStore(candidatePreviewStore).delete(id));
          }
        },
      );
    },
  };
}
