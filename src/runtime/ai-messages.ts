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
  candidateConfirmationSchema,
  candidateEditSchema,
  candidatePromotionSchema,
  candidateRemoveSchema,
  candidateSaveSchema,
  type CandidatePromotionPreview,
  type CandidatePromotionResult,
  type CandidateList,
  type ProjectCandidate,
} from '../application/candidates';
import { aiImageSchema, type AiImage } from '../application/ai-image';
import {
  aiVisualImageSchema,
  aiVisualRequestSchema,
  type AiVisualCard,
  type AiVisualFields,
  type AiVisualOutcome,
  type AiVisualJob,
  type DetachedVisualCard,
} from '../application/ai-visual-types';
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
  z.strictObject({ channel, type: z.literal('ai-candidates') }),
  z.strictObject({
    channel,
    type: z.literal('ai-candidate-save'),
    input: candidateSaveSchema,
  }),
  z.strictObject({
    channel,
    type: z.literal('ai-candidate-edit'),
    input: candidateEditSchema,
  }),
  z.strictObject({
    channel,
    type: z.literal('ai-candidate-remove'),
    input: candidateRemoveSchema,
  }),
  z.strictObject({
    channel,
    type: z.literal('ai-candidate-preview'),
    input: candidatePromotionSchema,
  }),
  z.strictObject({
    channel,
    type: z.literal('ai-candidate-confirm'),
    input: candidateConfirmationSchema,
  }),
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
  z.strictObject({ channel, type: z.literal('ai-detached-cards') }),
  z.strictObject({
    channel,
    type: z.literal('ai-visual-job'),
    projectId: aiId,
  }),
  z.strictObject({
    channel,
    type: z.literal('ai-visual-fields'),
    projectId: aiId,
  }),
  z.strictObject({
    channel,
    type: z.literal('ai-visual-request'),
    input: aiVisualRequestSchema,
  }),
  z.strictObject({
    channel,
    type: z.literal('ai-visual-cancel'),
    requestId: aiId,
  }),
  z.strictObject({
    channel,
    type: z.literal('ai-visual-card'),
    projectId: aiId,
  }),
  z.strictObject({
    channel,
    type: z.literal('ai-visual-save'),
    projectId: aiId,
    image: aiVisualImageSchema,
    expectedRevision: aiId.nullable(),
  }),
  z.strictObject({
    channel,
    type: z.literal('ai-visual-delete'),
    projectId: aiId,
    expectedRevision: aiId,
  }),
  z.strictObject({
    channel,
    type: z.literal('ai-chat-image'),
    conversationId,
    turnId,
  }),
  z.strictObject({
    channel,
    type: z.literal('ai-chat-image-save'),
    conversationId,
    turnId,
    image: aiImageSchema,
  }),
  z.strictObject({
    channel,
    type: z.literal('ai-chat-image-delete'),
    conversationId,
    turnId,
  }),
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
  'ai-candidates': CandidateList;
  'ai-candidate-save': ProjectCandidate;
  'ai-candidate-edit': ProjectCandidate;
  'ai-candidate-remove': null;
  'ai-candidate-preview': CandidatePromotionPreview;
  'ai-candidate-confirm': CandidatePromotionResult;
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
  'ai-visual-fields': AiVisualFields;
  'ai-detached-cards': DetachedVisualCard[];
  'ai-visual-job': AiVisualJob | null;
  'ai-visual-request': AiVisualOutcome;
  'ai-visual-cancel': null;
  'ai-visual-card': AiVisualCard | null;
  'ai-visual-save': AiVisualCard;
  'ai-visual-delete': null;
  'ai-chat-image': AiImage | null;
  'ai-chat-image-save': null;
  'ai-chat-image-delete': null;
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
    case 'ai-candidates':
      return chat.candidates.list();
    case 'ai-candidate-save':
      return chat.saveCandidate(message.input);
    case 'ai-candidate-edit':
      return chat.candidates.edit(message.input);
    case 'ai-candidate-remove':
      await chat.candidates.remove(message.input);
      return null;
    case 'ai-candidate-preview':
      return chat.candidates.preview(message.input);
    case 'ai-candidate-confirm':
      return chat.candidates.confirm(message.input);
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
    case 'ai-detached-cards':
      return chat.detachedVisualCards();
    case 'ai-visual-job':
      return chat.visualJob(message.projectId);
    case 'ai-visual-fields':
      return chat.visualCardFields(message.projectId);
    case 'ai-visual-request':
      return chat.requestVisualCard(message.input);
    case 'ai-visual-cancel':
      await chat.cancelVisualCard(message.requestId);
      return null;
    case 'ai-visual-card':
      return chat.visualCard(message.projectId);
    case 'ai-visual-save':
      return chat.saveVisualCard(
        message.projectId,
        message.image,
        message.expectedRevision,
      );
    case 'ai-visual-delete':
      await chat.deleteVisualCard(message.projectId, message.expectedRevision);
      return null;
    case 'ai-chat-image':
      return chat.chatImage(message.conversationId, message.turnId);
    case 'ai-chat-image-save':
      await chat.saveChatImage(
        message.conversationId,
        message.turnId,
        message.image,
      );
      return null;
    case 'ai-chat-image-delete':
      await chat.deleteChatImage(message.conversationId, message.turnId);
      return null;
    case 'ai-clear-history':
      await chat.clearHistory();
      return null;
  }
}
