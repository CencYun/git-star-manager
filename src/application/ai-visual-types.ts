import { z } from 'zod';
import type { AiOutcome, AiTarget } from './ai-chat-types';
import { aiImageSchema, maxAiCardBytes, type AiImage } from './ai-image';
import type { RecordFields } from './types';

export const aiVisualFields = ['note', 'explanation', 'tags'] as const;
const request = {
  requestId: z.uuid(),
  confirmed: z.literal(true).optional(),
  profileId: z.uuid(),
  profileRevision: z.number().int().positive(),
  projectId: z.uuid(),
};
export const aiVisualRequestSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    ...request,
    kind: z.literal('generate'),
    revision: z.number().int().nonnegative(),
    fields: z
      .array(z.enum(aiVisualFields))
      .min(1)
      .max(aiVisualFields.length)
      .refine((fields) => new Set(fields).size === fields.length),
  }),
  z.strictObject({
    ...request,
    kind: z.literal('edit'),
    instruction: z.string().trim().min(1).max(4000),
    image: aiImageSchema,
  }),
]);

export const aiVisualImageSchema = z.strictObject({
  mimeType: z.literal('image/png'),
  base64: z
    .string()
    .min(1)
    .max(4 * Math.ceil(maxAiCardBytes / 3)),
});
export type AiVisualRequest = z.input<typeof aiVisualRequestSchema>;
export type AiVisualImage = z.infer<typeof aiVisualImageSchema>;
export type AiVisualFields = RecordFields & { revision: number };
export type AiVisualOutcome =
  | { status: 'succeeded'; image: AiVisualImage }
  | Exclude<AiOutcome, { status: 'succeeded' }>;
export type AiImagesProvider = (
  target: AiTarget,
  key: string | null,
  input: { prompt: string; image?: AiImage },
  signal: AbortSignal,
) => Promise<AiVisualImage>;

export interface AiVisualJob {
  requestId: string;
  status: 'running' | 'interrupted';
}
export interface DetachedVisualCard {
  projectId: string;
  path: string;
}
export const aiMediaStore = 'ai-images';
export const visualJobKey = (projectId: string) => `job:${projectId}`;
export const visualCardKey = (projectId: string) => `card:${projectId}`;
export const chatImageKey = (conversationId: string, turnId: string) =>
  `turn:${conversationId}:${turnId}`;
export function chatImageKeys(conversationId?: string) {
  const prefix = conversationId ? `turn:${conversationId}:` : 'turn:';
  return IDBKeyRange.bound(prefix, `${prefix}\uffff`);
}
export interface AiVisualCard {
  revision: string;
  image: AiVisualImage;
}
export type StoredVisualCard = AiVisualCard & {
  id: string;
  projectPath?: string;
};
export interface StoredAiImage {
  id: string;
  image: AiImage;
}

export function aiImagesEndpoint(base: string, kind: AiVisualRequest['kind']) {
  return `${base.replace(/\/$/, '')}/${kind === 'generate' ? 'generations' : 'edits'}`;
}
