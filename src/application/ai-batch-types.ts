import { z } from 'zod';
import type { AiTarget } from './ai-chat-types';
import type { AiProjectRef, AiSuggestion } from './ai-tools';
import type { LocalSearchResult, RecordFields } from './types';
import type { ApplicationError } from './validation';

export const aiBatchFields = [
  'note',
  'explanation',
  'tags',
] as const satisfies (keyof RecordFields)[];
export const aiBatchContextFields = [
  'path',
  'platformDescription',
  'topics',
] as const;
export const aiBatchFieldsSchema = z
  .array(z.enum(aiBatchFields))
  .min(1)
  .max(aiBatchFields.length)
  .transform((fields) => [...new Set(fields)]);

export const aiBatchControlSchema = z.strictObject({
  id: z.uuid(),
  scopeRevision: z.uuid(),
  command: z.enum(['start', 'refresh', 'pause', 'resume', 'cancel']),
});
export const aiBatchReviewSchema = z.strictObject({
  id: z.uuid(),
  previewIds: z.array(z.uuid()).min(1),
  decision: z.enum(['apply', 'dismiss']),
});
export type AiBatchControl = z.input<typeof aiBatchControlSchema>;
export type AiBatchReview = z.input<typeof aiBatchReviewSchema>;

export interface AiBatch {
  id: string;
  target: AiTarget;
  profileId: string;
  profileRevision: number;
  instruction: string;
  fields: (typeof aiBatchFields)[number][];
  scopeRevision: string;
  scope: Omit<LocalSearchResult, 'projects' | 'projectIds'>;
  items: AiBatchItem[];
  status:
    | 'awaiting-send'
    | 'running'
    | 'pausing'
    | 'paused'
    | 'interrupted'
    | 'cancelled'
    | 'finished';
  error?: ApplicationError['code'];
}

export type AiBatchItem = { project: AiProjectRef } & (
  | { status: 'queued' | 'running' | 'cancelled' | 'interrupted' }
  | { status: 'generated'; previewId: string; suggestion: AiSuggestion }
  | { status: 'failed'; error: ApplicationError['code'] }
);
