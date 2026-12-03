import { useEffect, useState } from 'react';
import type { AiImage } from '../application/ai-image';
import { applicationClient } from '../runtime/client';
import { AiImageExport, AiImagePreview } from './ai-image-picker';
import { useConfirmation } from './confirmation';
import { aiErrorKey, type TranslationKey } from './i18n';
import { Button, Notice } from './primitives';
import { useUI } from './provider';

const chat = applicationClient.aiChat;

export function AiChatAttachment({
  conversationId,
  turnId,
  image,
  saved,
  disabled,
  onChange,
}: {
  conversationId: string;
  turnId: string;
  image?: AiImage;
  saved: boolean;
  disabled: boolean;
  onChange(): void;
}) {
  const { t } = useUI();
  const { confirm, confirmation } = useConfirmation();
  const [stored, setStored] = useState<AiImage | null>(null);
  const [error, setError] = useState<TranslationKey | null>(null);
  const [working, setWorking] = useState(false);

  useEffect(() => {
    if (!saved) return;
    let current = true;
    void chat.chatImage(conversationId, turnId).then(
      (value) => {
        if (current) setStored(value);
      },
      (cause: unknown) => {
        if (current) setError(aiErrorKey(cause));
      },
    );
    return () => {
      current = false;
    };
  }, [conversationId, saved, turnId]);

  async function change(next?: AiImage) {
    if (!next && !(await confirm(t.aiImageDeleteConfirm))) return;
    setWorking(true);
    setError(null);
    try {
      if (next) await chat.saveChatImage(conversationId, turnId, next);
      else await chat.deleteChatImage(conversationId, turnId);
      setStored(next ?? null);
      onChange();
    } catch (cause) {
      setError(aiErrorKey(cause));
    } finally {
      setWorking(false);
    }
  }

  const available = saved ? (stored ?? image) : image;
  return (
    <div className="sm-ai-image-picker">
      {confirmation}
      {available && <AiImagePreview image={available} />}
      <p className="sm-help">
        {
          t[
            saved
              ? 'aiImageSaved'
              : available
                ? 'aiImageWorkingCopy'
                : 'aiImageUnavailable'
          ]
        }
      </p>
      {error && <Notice danger>{t[error]}</Notice>}
      {(saved || image) && (
        <div className="sm-button-row">
          {saved && available && (
            <AiImageExport image={available} file="chat-attachment" />
          )}
          <Button
            variant={saved ? 'danger' : 'secondary'}
            disabled={disabled || working}
            onClick={() => void change(saved ? undefined : image)}
          >
            {saved ? t.aiImageDelete : t.aiImageSave}
          </Button>
        </div>
      )}
    </div>
  );
}
