import { z } from 'zod';
import { ApplicationError } from './validation';

export const aiImageTypes = ['image/png', 'image/jpeg', 'image/webp'] as const;
// shortcut: one image per request, revisit limits if per-provider uploads are added.
export const maxAiInputImageBytes = 3 * 1024 * 1024;
export const maxAiCardBytes = 12 * 1024 * 1024;

export const aiImageSchema = z.strictObject({
  mimeType: z.enum(aiImageTypes),
  base64: z
    .string()
    .min(1)
    .max(4 * Math.ceil(maxAiInputImageBytes / 3)),
});
export type AiImage = z.infer<typeof aiImageSchema>;

export function checkAiImage(image: AiImage, maxBytes = maxAiInputImageBytes) {
  const { mimeType, base64 } = image;
  if (base64.length > 4 * Math.ceil(maxBytes / 3))
    throw new ApplicationError('ai-image-size');
  if (base64.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64))
    throw new ApplicationError('ai-image-invalid');
  const size =
    (base64.length / 4) * 3 -
    (base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0);
  if (size > maxBytes) throw new ApplicationError('ai-image-size');
  const header = atob(base64.slice(0, 16));
  const matches = {
    'image/png': header.startsWith('\x89PNG\r\n\x1a\n'),
    'image/jpeg': header.startsWith('\xff\xd8\xff'),
    'image/webp': header.startsWith('RIFF') && header.slice(8) === 'WEBP',
  };
  if (!matches[mimeType]) throw new ApplicationError('ai-image-invalid');
}

export function aiImageBlob({ mimeType, base64 }: AiImage) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++)
    bytes[index] = binary.charCodeAt(index);
  return new Blob([bytes], { type: mimeType });
}

export function aiImageUrl({ mimeType, base64 }: AiImage) {
  return `data:${mimeType};base64,${base64}`;
}
