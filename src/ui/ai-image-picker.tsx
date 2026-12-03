import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import {
  aiImageBlob,
  aiImageTypes,
  aiImageUrl,
  checkAiImage,
  maxAiInputImageBytes,
  type AiImage,
} from '../application/ai-image';
import { aiErrorKey, type TranslationKey } from './i18n';
import { Button, Notice } from './primitives';
import { useUI } from './provider';

async function readImage(file: File): Promise<AiImage> {
  const mimeType = aiImageTypes.find((type) => type === file.type);
  if (!mimeType) throw new Error('ai-image-invalid');
  if (file.size > maxAiInputImageBytes) throw new Error('ai-image-size');
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 16384)
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 16384));
  const image = { mimeType, base64: btoa(binary) };
  checkAiImage(image);
  try {
    (await createImageBitmap(file)).close();
  } catch {
    throw new Error('ai-image-invalid');
  }
  return image;
}

export async function validateImagePreview(image: AiImage) {
  try {
    (await createImageBitmap(aiImageBlob(image))).close();
  } catch {
    throw new Error('invalid-response');
  }
}

export function AiImagePreview({ image }: { image: AiImage }) {
  const { t } = useUI();
  return (
    <img
      className="sm-ai-image"
      src={aiImageUrl(image)}
      alt={t.aiImagePreview}
    />
  );
}

export function AiImageExport({
  image,
  file,
}: {
  image: AiImage;
  file: string;
}) {
  const { t } = useUI();
  const suffix =
    image.mimeType === 'image/jpeg' ? 'jpg' : image.mimeType.slice(6);
  return (
    <a
      className="sm-button sm-button-secondary"
      href={aiImageUrl(image)}
      download={`${file}.${suffix}`}
    >
      {t.aiImageExport}
    </a>
  );
}

export function AiImagePicker({
  children,
  image,
  onChange,
  onReadingChange,
  disabled,
  unavailable,
}: {
  children: ReactNode;
  image: AiImage | null;
  onChange(image: AiImage | null): void;
  onReadingChange(reading: boolean): void;
  disabled: boolean;
  unavailable?: TranslationKey;
}) {
  const { t } = useUI();
  const help = useId();
  const [error, setError] = useState<TranslationKey | null>(null);
  const [reading, setReading] = useState(false);
  const selection = useRef(0);
  useEffect(
    () => () => {
      selection.current++;
    },
    [],
  );

  async function choose(file: File) {
    if (disabled || unavailable) return;
    const id = ++selection.current;
    onChange(null);
    setReading(true);
    onReadingChange(true);
    setError(null);
    try {
      const image = await readImage(file);
      if (selection.current === id) onChange(image);
    } catch (cause) {
      if (selection.current === id) setError(aiErrorKey(cause));
    } finally {
      if (selection.current === id) {
        setReading(false);
        onReadingChange(false);
      }
    }
  }

  return (
    <div
      className="sm-ai-image-picker"
      onPaste={(event) => {
        const file = Array.from(event.clipboardData.files).find(({ type }) =>
          type.startsWith('image/'),
        );
        if (file) {
          event.preventDefault();
          void choose(file);
        }
      }}
    >
      {children}
      <div
        className="sm-ai-image-drop"
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes('Files'))
            event.preventDefault();
        }}
        onDrop={(event) => {
          const file = event.dataTransfer.files[0];
          if (file) {
            event.preventDefault();
            void choose(file);
          }
        }}
      >
        <label className="sm-field">
          {t.aiImageAttach}
          <input
            type="file"
            accept={aiImageTypes.join(',')}
            disabled={disabled || Boolean(unavailable)}
            aria-describedby={help}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) void choose(file);
            }}
          />
        </label>
        <p className="sm-help" id={help}>
          {t[unavailable ?? 'aiImageAttachHelp']}
        </p>
        {reading && <p role="status">{t.loading}</p>}
        {error && <Notice danger>{t[error]}</Notice>}
        {image && (
          <div className="sm-ai-image-picker">
            <AiImagePreview image={image} />
            <div>
              <Button
                variant="quiet"
                disabled={disabled}
                onClick={() => {
                  selection.current++;
                  setReading(false);
                  onChange(null);
                }}
              >
                {t.aiImageRemove}
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
