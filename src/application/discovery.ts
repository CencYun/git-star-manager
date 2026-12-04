import { z } from 'zod';
import {
  maxDiscoveryResults,
  PlatformAdapterError,
  type PlatformAdapter,
  type PlatformSearchRepository,
} from './platform-sync';
import type { Platform } from './types';
import {
  ApplicationError,
  normalizePlatformRepositoryIdentity,
} from './validation';

export const discoveryQuerySchema = z.strictObject({
  query: z
    .string()
    .trim()
    .min(1)
    .max(160)
    .refine((query) => !/https?:\/\//i.test(query)),
});
const recommendationReason = z.enum([
  'name',
  'description',
  'topics',
  'language',
  'license',
  'popularity',
]);
export type RecommendationReason = z.output<typeof recommendationReason>;
export const discoveryModelFields = [
  'path',
  ...recommendationReason.options,
] as const;

export const recommendationsSchema = z.strictObject({
  recommendations: z
    .array(
      z.strictObject({
        ref: z.number().int().min(1).max(maxDiscoveryResults),
        reason: recommendationReason,
      }),
    )
    .min(1)
    .max(maxDiscoveryResults),
});

export interface DiscoveryRepository extends PlatformSearchRepository {
  platform: Platform;
}
export interface DiscoveryHit {
  repository: DiscoveryRepository;
  reason: RecommendationReason;
}

export function recommendationEvidence(repository: DiscoveryRepository) {
  return {
    name: repository.displayName ?? repository.name,
    description: repository.platformDescription,
    topics: repository.topics?.length ? repository.topics : null,
    language: repository.language,
    license: repository.license,
    popularity: repository.stars,
  } satisfies Record<RecommendationReason, string | string[] | number | null>;
}

export function discoveryModelRepository(
  repository: DiscoveryRepository,
  ref: number,
) {
  return {
    ref,
    path: `${repository.owner}/${repository.name}`,
    ...recommendationEvidence(repository),
  } satisfies Record<
    (typeof discoveryModelFields)[number] | 'ref',
    string | string[] | number | null
  >;
}

const searchRepositorySchema = z.strictObject({
  url: z
    .string()
    .regex(
      /^https:\/\/(?:github\.com|gitee\.com)\/[a-z\d_.-]+\/[a-z\d_.-]+\/?$/i,
    )
    .max(240),
  owner: z.string().min(1).max(100),
  name: z.string().min(1).max(100),
  stableId: z.string().regex(/^[1-9]\d{0,29}$/),
  displayName: z.string().max(100).nullable(),
  platformDescription: z.string().max(4000).nullable(),
  topics: z.array(z.string().max(100)).max(50).nullable(),
  updatedAt: z.iso.datetime({ offset: true }).nullable(),
  stars: z.number().int().nonnegative().nullable(),
  language: z.string().max(100).nullable(),
  license: z.string().max(100).nullable(),
});

function verifiedRepository(
  platform: Platform,
  input: unknown,
): DiscoveryRepository | null {
  const parsed = searchRepositorySchema.safeParse(input);
  if (!parsed.success) return null;
  try {
    const repository = parsed.data;
    return {
      ...repository,
      ...normalizePlatformRepositoryIdentity(platform, repository),
    };
  } catch {
    return null;
  }
}

export async function searchDiscovery(
  adapter: PlatformAdapter | undefined,
  platform: Platform,
  query: string,
  signal: AbortSignal,
) {
  if (!adapter?.searchRepositories)
    throw new ApplicationError('discovery-search-unavailable');
  let response;
  try {
    response = await adapter.searchRepositories(query, signal);
  } catch (error) {
    if (!(error instanceof PlatformAdapterError) || error.code === 'cancelled')
      throw error;
    const codes = {
      unsupported: 'discovery-search-unavailable',
      permission: 'discovery-permission',
      unauthorized: 'discovery-permission',
      'rate-limited': 'discovery-rate-limited',
      'invalid-response': 'discovery-invalid-response',
      network: 'discovery-network',
    } as const;
    throw new ApplicationError(codes[error.code]);
  }
  const repositories = response.repositories.flatMap((input) => {
    const repository = verifiedRepository(platform, input);
    return repository ? [repository] : [];
  });
  if (response.repositories.length && !repositories.length)
    throw new ApplicationError('discovery-invalid-response');
  const unique = new Map(
    repositories.map((repository) => [repository.stableId, repository]),
  );
  if (
    unique.size !== repositories.length ||
    new Set(repositories.map(({ url }) => url)).size !== repositories.length
  )
    throw new ApplicationError('discovery-invalid-response');
  return {
    repositories: repositories.slice(0, maxDiscoveryResults),
    incomplete:
      response.incomplete ||
      repositories.length !== response.repositories.length,
  };
}
