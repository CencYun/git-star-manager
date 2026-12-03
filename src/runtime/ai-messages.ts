import { z } from 'zod';
import {
  aiBatchControlSchema,
  aiBatchReviewSchema,
  type AiBatch,
} from '../application/ai-batch-types';
import {
  aiId,
  aiProfileInputSchema,
  aiRevision,
  aiSendInputSchema,
  type AiChat,
  type AiConversation,
  type AiConversationSummary,
  type AiOutcome,
  type AiProfile,
} from '../application/ai-chat-types';
import {
  aiSuggestionInputSchema,
  type AiSuggestion,
  type AiTargets,
} from '../application/ai-tools';
import { validated } from '../application/validation';
import { CHANNEL } from './messages';

const channel = z.literal(CHANNEL);
const conversationId = aiId;
const turnId = aiId;
const aiMessageSchema = z.discriminatedUnion('type', [
  z.strictObject({ channel, type: z.literal('ai-profiles') }),
  z.strictObject({ channel, type: z.literal('ai-targets') }),
  z.strictObject({
    channel,
    type: z.literal('ai-verified-link'),
    projectId: aiId,
  }),
  z.strictObject({
    channel,
    type: z.literal('ai-resolve-suggestion'),
    input: aiSuggestionInputSchema,
  }),
  z.strictObject({
    channel,
    type: z.literal('ai-save-profile'),
    input: aiProfileInputSchema,
  }),
  z.strictObject({
    channel,
    type: z.literal('ai-delete-profile'),
    id: aiId,
    revision: aiRevision,
  }),
  z.strictObject({ channel, type: z.literal('ai-conversations') }),
  z.strictObject({
    channel,
    type: z.literal('ai-conversation'),
    conversationId,
  }),
  z.strictObject({
    channel,
    type: z.literal('ai-send'),
    input: aiSendInputSchema,
  }),
  z.strictObject({
    channel,
    type: z.literal('ai-cancel'),
    conversationId,
    turnId,
  }),
  z.strictObject({
    channel,
    type: z.literal('ai-delete-turn'),
    conversationId,
    turnId,
  }),
  z.strictObject({
    channel,
    type: z.literal('ai-delete-conversation'),
    conversationId,
  }),
  z.strictObject({ channel, type: z.literal('ai-batch'), id: aiId }),
  z.strictObject({
    channel,
    type: z.literal('ai-control-batch'),
    input: aiBatchControlSchema,
  }),
  z.strictObject({
    channel,
    type: z.literal('ai-review-batch'),
    input: aiBatchReviewSchema,
  }),
  z.strictObject({ channel, type: z.literal('ai-clear-history') }),
]);

type WithoutChannel<T> = T extends { channel: typeof CHANNEL }
  ? Omit<T, 'channel'>
  : never;
export type AiRequest = WithoutChannel<z.input<typeof aiMessageSchema>>;

export interface AiResponseValues {
  'ai-batch': AiBatch;
  'ai-control-batch': AiBatch;
  'ai-review-batch': { batch: AiBatch; applied: number };
  'ai-profiles': AiProfile[];
  'ai-targets': AiTargets;
  'ai-verified-link': string;
  'ai-resolve-suggestion': AiSuggestion;
  'ai-save-profile': AiProfile;
  'ai-delete-profile': null;
  'ai-conversations': AiConversationSummary[];
  'ai-conversation': AiConversation | null;
  'ai-send': AiOutcome;
  'ai-cancel': null;
  'ai-delete-turn': null;
  'ai-delete-conversation': null;
  'ai-clear-history': null;
}

export function isAiMessage(raw: unknown): boolean {
  return (
    typeof raw === 'object' &&
    raw !== null &&
    'type' in raw &&
    typeof raw.type === 'string' &&
    raw.type.startsWith('ai-')
  );
}

export async function handleAiMessage(raw: unknown, chat: AiChat) {
  const message = validated(aiMessageSchema, raw);
  switch (message.type) {
    case 'ai-batch':
      return chat.batch(message.id);
    case 'ai-control-batch':
      return chat.controlBatch(message.input);
    case 'ai-review-batch':
      return chat.reviewBatch(message.input);
    case 'ai-targets':
      return chat.targets();
    case 'ai-verified-link':
      return chat.verifiedLink(message.projectId);
    case 'ai-resolve-suggestion':
      return chat.resolveSuggestion(message.input);
    case 'ai-profiles':
      return chat.profiles();
    case 'ai-save-profile':
      return chat.saveProfile(message.input);
    case 'ai-delete-profile':
      await chat.deleteProfile(message.id, message.revision);
      return null;
    case 'ai-conversations':
      return chat.conversations();
    case 'ai-conversation':
      return chat.conversation(message.conversationId);
    case 'ai-send':
      return chat.send(message.input);
    case 'ai-cancel':
      await chat.cancel(message.conversationId, message.turnId);
      return null;
    case 'ai-delete-turn':
      await chat.deleteTurn(message.conversationId, message.turnId);
      return null;
    case 'ai-delete-conversation':
      await chat.deleteConversation(message.conversationId);
      return null;
    case 'ai-clear-history':
      await chat.clearHistory();
      return null;
  }
}
