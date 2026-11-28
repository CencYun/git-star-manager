import { z } from 'zod';

export class ApplicationError extends Error {
  constructor(
    public readonly code: 'invalid' | 'conflict' | 'storage' | 'forbidden',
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
});
export const observationSchema = z.strictObject({
  url: z.string().max(2048),
  stableId: z
    .string()
    .regex(/^[1-9]\d{0,29}$/)
    .nullable(),
  platformDescription: z.string().max(4000).nullable(),
  viewerLogin: z
    .string()
    .trim()
    .regex(/^[a-z\d][a-z\d-]{0,38}$/i)
    .nullable(),
  starred: z.literal(true),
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

export function normalizeRepositoryUrl(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ApplicationError('invalid');
  }
  if (
    url.protocol !== 'https:' ||
    url.hostname !== 'github.com' ||
    url.port ||
    url.username ||
    url.password
  ) {
    throw new ApplicationError('invalid');
  }
  const parts = url.pathname.replace(/\/$/, '').split('/').slice(1);
  const owner = parts[0]?.toLowerCase();
  const name = parts[1]?.replace(/\.git$/i, '').toLowerCase();
  if (
    parts.length !== 2 ||
    !owner ||
    !name ||
    !/^[a-z\d][a-z\d-]{0,38}$/.test(owner) ||
    RESERVED_OWNERS.has(owner) ||
    !/^[a-z\d_.-]{1,100}$/.test(name) ||
    name === '.' ||
    name === '..'
  ) {
    throw new ApplicationError('invalid');
  }
  return { url: 'https://github.com/' + owner + '/' + name, owner, name };
}
