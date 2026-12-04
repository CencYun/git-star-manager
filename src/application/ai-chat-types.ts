import { z } from 'zod';
import { aiImageSchema, type AiImage } from './ai-image';
import type { AiBatch, AiBatchControl, AiBatchReview } from './ai-batch-types';
import {
  aiActionInputSchema,
  aiSuggestionInputSchema,
  type AiSuggestion,
  type AiTargets,
  type AiActionResult,
  type AiToolDefinition,
  type AiToolCall,
} from './ai-tools';
import type {
  AiVisualCard,
  AiVisualFields,
  AiVisualImage,
  AiVisualJob,
  DetachedVisualCard,
  AiVisualOutcome,
  AiVisualRequest,
} from './ai-visual-types';
import { ApplicationError, validated } from './validation';

export const aiId = z.uuid();
export const aiRevision = z.number().int().positive();
export const aiProtocols = [
  'openai-chat',
  'openai-responses',
  'anthropic-messages',
  'openai-images',
] as const;
export const maxAiMessageLength = 16_000;

export const aiProfileInputSchema = z.strictObject({
  edit: z.strictObject({ id: aiId, revision: aiRevision }).optional(),
  name: z.string().trim().min(1).max(80),
  protocol: z.enum(aiProtocols),
  endpoint: z.string().trim().min(1).max(2048),
  model: z.string().trim().min(1).max(200),
  streaming: z.boolean(),
  imageInput: z.boolean().optional(),
  allowInsecureHttp: z.boolean(),
  credential: z.discriminatedUnion('action', [
    z.strictObject({ action: z.literal('keep') }),
    z.strictObject({ action: z.literal('remove') }),
    z.strictObject({
      action: z.literal('replace'),
      apiKey: z
        .string()
        .trim()
        .min(1)
        .max(512)
        .regex(/^[!-~]+$/),
    }),
  ]),
});

export const aiSendInputSchema = z.strictObject({
  conversationId: aiId.nullable(),
  turnId: aiId,
  profileId: aiId,
  profileRevision: aiRevision,
  message: z.string().trim().min(1).max(maxAiMessageLength),
  action: aiActionInputSchema.optional(),
  image: aiImageSchema.optional(),
  imageConsent: z.literal(true).optional(),
});

export type AiProfileInput = z.input<typeof aiProfileInputSchema>;
export type AiSendInput = z.input<typeof aiSendInputSchema>;
export type AiSuggestionInput = z.input<typeof aiSuggestionInputSchema>;
export type AiProtocol = (typeof aiProtocols)[number];
export type AiTarget = Pick<
  AiProfileInput,
  'name' | 'protocol' | 'model' | 'endpoint' | 'streaming'
>;
export interface AiTextMessage {
  role: 'user' | 'assistant';
  content: string;
  image?: AiImage;
}
export type AiTextProvider = (
  target: AiTarget,
  key: string | null,
  messages: AiTextMessage[],
  signal: AbortSignal,
  emit: (text: string, mode?: 'replace') => Promise<void>,
  tool?: AiToolDefinition,
) => Promise<AiToolCall | void>;

export interface AiProfile extends AiTarget {
  id: string;
  revision: number;
  hasApiKey: boolean;
  imageInput: boolean;
  imageConsent: boolean;
}

export type AiOutcome =
  | { status: 'succeeded' }
  | { status: 'cancelled' | 'interrupted' }
  | { status: 'failed'; error: ApplicationError['code'] };

export type AiTurn = (AiOutcome | { status: 'running' }) & {
  id: string;
  profileId: string;
  profileRevision: number;
  target: AiTarget;
  user: string;
  assistant: string;
  action?: AiActionResult;
  imageUnavailable?: true;
  imageSaved?: true;
};

export interface AiConversation {
  id: string;
  turns: AiTurn[];
}

export interface AiConversationSummary {
  id: string;
  title: string | null;
}

export interface AiChat {
  candidates: import('./candidates').CandidateManagement;
  saveCandidate(
    input: import('./candidates').CandidateSave,
  ): Promise<import('./candidates').ProjectCandidate>;
  profiles(): Promise<AiProfile[]>;
  saveProfile(input: AiProfileInput): Promise<AiProfile>;
  deleteProfile(id: string, revision: number): Promise<void>;
  conversations(): Promise<AiConversationSummary[]>;
  conversation(id: string): Promise<AiConversation | null>;
  targets(): Promise<AiTargets>;
  verifiedLink(projectId: string): Promise<string>;
  send(input: AiSendInput): Promise<AiOutcome>;
  visualCardFields(projectId: string): Promise<AiVisualFields>;
  requestVisualCard(input: AiVisualRequest): Promise<AiVisualOutcome>;
  visualJob(projectId: string): Promise<AiVisualJob | null>;
  detachedVisualCards(): Promise<DetachedVisualCard[]>;
  cancelVisualCard(requestId: string): Promise<void>;
  visualCard(projectId: string): Promise<AiVisualCard | null>;
  saveVisualCard(
    projectId: string,
    image: AiVisualImage,
    expectedRevision: string | null,
  ): Promise<AiVisualCard>;
  deleteVisualCard(projectId: string, expectedRevision: string): Promise<void>;
  chatImage(conversationId: string, turnId: string): Promise<AiImage | null>;
  saveChatImage(
    conversationId: string,
    turnId: string,
    image: AiImage,
  ): Promise<void>;
  deleteChatImage(conversationId: string, turnId: string): Promise<void>;
  batch(id: string): Promise<AiBatch>;
  controlBatch(input: AiBatchControl): Promise<AiBatch>;
  reviewBatch(
    input: AiBatchReview,
  ): Promise<{ batch: AiBatch; applied: number }>;
  resolveSuggestion(input: AiSuggestionInput): Promise<AiSuggestion>;
  cancel(conversationId: string, turnId: string): Promise<void>;
  deleteTurn(conversationId: string, turnId: string): Promise<void>;
  deleteConversation(id: string): Promise<void>;
  clearHistory(): Promise<void>;
}

function localHostname(host: string) {
  const ipv4 = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(host);
  if (ipv4) {
    const first = Number(ipv4[1]);
    const second = Number(ipv4[2]);
    return (
      first === 127 ||
      first === 10 ||
      (first === 172 && second >= 16 && second <= 31) ||
      (first === 192 && second === 168)
    );
  }
  if (host.startsWith('['))
    return (
      host === '[::1]' || /^\[(?:f[cd][\da-f]{2}|fe[89ab][\da-f]):/i.test(host)
    );
  return !host.includes('.') || /\.(?:localhost|local|internal)$/.test(host);
}

export function aiEndpoint(input: string) {
  const value = input.trim();
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ApplicationError('ai-endpoint');
  }
  if (
    !/^https?:\/\//i.test(value) ||
    /[\s\\?#]/.test(value) ||
    url.username ||
    url.password ||
    url.hostname.includes('*') ||
    (url.protocol === 'http:' &&
      !localHostname(url.hostname.replace(/\.$/, '')))
  )
    throw new ApplicationError('ai-endpoint');
  const insecure = url.protocol === 'http:';
  const port = url.port || (insecure ? '80' : '443');
  return {
    endpoint: url.href,
    permission: `${url.protocol}//${url.hostname}:${port}/*`,
    insecure,
  };
}

export function validateAiProfile(input: unknown) {
  const profile = validated(aiProfileInputSchema, input);
  const target = aiEndpoint(profile.endpoint);
  if (profile.protocol === 'openai-images') {
    if (
      !/\/images\/?$/.test(new URL(target.endpoint).pathname) ||
      target.endpoint.length > 2036
    )
      throw new ApplicationError('ai-image-endpoint');
    if (profile.streaming || profile.imageInput)
      throw new ApplicationError('ai-capability');
  }
  if (target.insecure && !profile.allowInsecureHttp)
    throw new ApplicationError('ai-http-confirmation');
  return {
    profile: { ...profile, endpoint: target.endpoint },
    permission: target.permission,
  };
}
