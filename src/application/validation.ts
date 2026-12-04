import { z } from 'zod';
import type { Platform } from './types';

export class ApplicationError extends Error {
  constructor(
    public readonly code:
      | 'invalid'
      | 'conflict'
      | 'storage'
      | 'forbidden'
      | 'network'
      | 'rate-limited'
      | 'unauthorized'
      | 'permission'
      | 'invalid-response'
      | 'unsupported'
      | 'unconfirmed'
      | 'backup-decrypt'
      | 'backup-unencrypted'
      | 'gist-too-large'
      | 'gist-sync-base'
      | 'gist-sync-active'
      | 'gist-sync-identity'
      | 'ai-endpoint'
      | 'ai-http-confirmation'
      | 'ai-key-target'
      | 'ai-secret'
      | 'ai-busy'
      | 'ai-batch-profile'
      | 'ai-interrupted'
      | 'ai-redirect'
      | 'ai-stream-truncated'
      | 'ai-capability'
      | 'ai-image-consent'
      | 'ai-image-invalid'
      | 'ai-image-size'
      | 'ai-image-endpoint'
      | 'ai-image-quota'
      | 'ai-tool-required'
      | 'ai-tool-invalid'
      | 'ai-timeout'
      | 'ai-incomplete'
      | 'ai-provider'
      | 'discovery-search-unavailable'
      | 'discovery-permission'
      | 'discovery-rate-limited'
      | 'discovery-invalid-response'
      | 'discovery-network'
      | 'candidate-identity-conflict'
      | 'candidate-account'
      | 'candidate-star-unsupported'
      | 'candidate-star-unknown'
      | 'candidate-not-starred'
      | 'not-found',
  ) {
    super(code);
    this.name = 'ApplicationError';
  }
}

export const recordFieldsSchema = z.strictObject({
  note: z.string().max(2000),
  explanation: z.string().max(20000),
  tags: z.array(z.string().trim().toLowerCase().max(80)).max(50),
});
export const preferencesSchema = z.strictObject({
  locale: z.enum(['zh-CN', 'en']),
  theme: z.enum(['system', 'light', 'dark']),
  pageEnhancements: z.strictObject({ github: z.boolean(), gitee: z.boolean() }),
});
export const observationSchema = z
  .strictObject({
    url: z.string().max(2048),
    stableId: z
      .string()
      .regex(/^[1-9]\d{0,29}$/)
      .nullable(),
    platformDescription: z.string().max(4000).nullable(),
    viewerLogin: z.string().trim().max(100).nullable(),
    starred: z.boolean(),
    starredAt: z.iso
      .datetime({ offset: true })
      .refine((value) => Number.isFinite(Date.parse(value)))
      .nullable()
      .optional(),
  })
  .refine((value) => {
    try {
      const { platform } = normalizeRepositoryUrl(value.url);
      return (
        value.viewerLogin === null ||
        isValidPlatformLogin(platform, value.viewerLogin)
      );
    } catch {
      return false;
    }
  });

export function validated<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new ApplicationError('invalid');
  return result.data;
}

const RESERVED_OWNERS = new Set([
  'settings',
  'orgs',
  'users',
  'login',
  'signup',
  'features',
  'topics',
  'collections',
  'sponsors',
  'marketplace',
  'search',
  'explore',
  'notifications',
  'new',
  'account',
  'apps',
  'enterprises',
  'codespaces',
  'security',
  'about',
  'site',
]);

const GITHUB_LOGIN = /^[a-z\d][a-z\d-]{0,38}$/i;
const GITEE_LOGIN = /^[a-z\d][a-z\d_.-]{0,99}$/i;

export function isValidPlatformLogin(platform: Platform, login: string) {
  return (platform === 'github' ? GITHUB_LOGIN : GITEE_LOGIN).test(login);
}
const GITEE_RESERVED_OWNERS: Record<string, true> = {
  about: true,
  account: true,
  api: true,
  assets: true,
  dashboard: true,
  enterprise: true,
  enterprises: true,
  explore: true,
  help: true,
  issues: true,
  login: true,
  logout: true,
  my: true,
  notifications: true,
  oauth: true,
  organizations: true,
  orgs: true,
  password: true,
  profile: true,
  projects: true,
  pull_requests: true,
  register: true,
  search: true,
  settings: true,
  signup: true,
  snippets: true,
  stars: true,
  static: true,
  users: true,
};

export function normalizeRepositoryUrl(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ApplicationError('invalid');
  }
  if (
    url.protocol !== 'https:' ||
    (url.hostname !== 'github.com' && url.hostname !== 'gitee.com') ||
    url.port ||
    url.username ||
    url.password ||
    !/^https:\/\/(?:github\.com|gitee\.com)\//i.test(value.trim())
  ) {
    throw new ApplicationError('invalid');
  }
  const platform: Platform = url.hostname === 'github.com' ? 'github' : 'gitee';
  if (
    platform === 'gitee' &&
    !/^https:\/\/gitee\.com\/[a-z\d][a-z\d_.-]{0,99}\/[a-z\d_.-]{1,100}\/?(?:[?#].*)?$/i.test(
      value.trim(),
    )
  ) {
    throw new ApplicationError('invalid');
  }
  const parts = url.pathname.replace(/\/$/, '').split('/').slice(1);
  const owner = platform === 'github' ? parts[0]?.toLowerCase() : parts[0];
  const name =
    platform === 'github'
      ? parts[1]?.replace(/\.git$/i, '').toLowerCase()
      : parts[1];
  if (
    parts.length !== 2 ||
    !owner ||
    !name ||
    !isValidPlatformLogin(platform, owner) ||
    (platform === 'github'
      ? RESERVED_OWNERS.has(owner.toLowerCase())
      : GITEE_RESERVED_OWNERS[owner.toLowerCase()] === true) ||
    !/^[a-z\d_.-]{1,100}$/i.test(name) ||
    name === '.' ||
    name === '..'
  ) {
    throw new ApplicationError('invalid');
  }
  return {
    platform,
    url: 'https://' + url.hostname + '/' + owner + '/' + name,
    owner,
    name,
  };
}

export function normalizePlatformRepositoryIdentity(
  platform: Platform,
  { url, owner, name }: { url: string; owner: string; name: string },
) {
  const normalized = normalizeRepositoryUrl(url);
  const github = platform === 'github';
  if (
    normalized.platform !== platform ||
    normalized.owner !== (github ? owner.toLowerCase() : owner) ||
    normalized.name !== (github ? name.toLowerCase() : name)
  )
    throw new ApplicationError('invalid');
  return normalized;
}
