import { useState, type FormEvent } from 'react';
import {
  aiProtocols,
  type AiProfile,
  type AiProfileInput,
  type AiProtocol,
} from '../application/ai-chat-types';
import { applicationClient } from '../runtime/client';
import { useConfirmation } from './confirmation';
import { aiErrorKey, aiProtocolKeys, type TranslationKey } from './i18n';
import { Button, Notice } from './primitives';
import { useUI } from './provider';

const suggestedEndpoints: Record<AiProtocol, string> = {
  'openai-chat': 'https://api.openai.com/v1/chat/completions',
  'openai-responses': 'https://api.openai.com/v1/responses',
  'anthropic-messages': 'https://api.anthropic.com/v1/messages',
  'openai-images': 'https://api.openai.com/v1/images',
};

export function AiProfileEditor({
  profile,
  initialProtocol = 'openai-chat',
  onSaved,
  onClose,
}: {
  profile?: AiProfile;
  initialProtocol?: AiProtocol;
  onSaved(saved: AiProfile): void;
  onClose(): void;
}) {
  const { t } = useUI();
  const { confirm, confirmation } = useConfirmation();
  const [name, setName] = useState(profile?.name ?? '');
  const [protocol, setProtocol] = useState<AiProtocol>(
    profile?.protocol ?? initialProtocol,
  );
  const [endpoint, setEndpoint] = useState(
    profile?.endpoint ?? suggestedEndpoints[initialProtocol],
  );
  const [model, setModel] = useState(profile?.model ?? '');
  const [streaming, setStreaming] = useState(profile?.streaming ?? false);
  const [imageInput, setImageInput] = useState(profile?.imageInput ?? false);
  const images = protocol === 'openai-images';
  const [apiKey, setApiKey] = useState('');
  const [removeKey, setRemoveKey] = useState(false);
  const [allowHttp, setAllowHttp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<TranslationKey | null>(null);
  const dirty =
    name !== (profile?.name ?? '') ||
    protocol !== (profile?.protocol ?? initialProtocol) ||
    endpoint !== (profile?.endpoint ?? suggestedEndpoints[initialProtocol]) ||
    model !== (profile?.model ?? '') ||
    streaming !== (profile?.streaming ?? false) ||
    imageInput !== (profile?.imageInput ?? false) ||
    Boolean(apiKey) ||
    removeKey;
  const http = /^http:\/\//i.test(endpoint.trim());

  function changeProtocol(value: AiProtocol) {
    if (!profile && endpoint === suggestedEndpoints[protocol])
      setEndpoint(suggestedEndpoints[value]);
    setProtocol(value);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    const credential: AiProfileInput['credential'] = removeKey
      ? { action: 'remove' }
      : apiKey.trim()
        ? { action: 'replace', apiKey }
        : { action: 'keep' };
    try {
      const saved = await applicationClient.aiChat.saveProfile({
        edit: profile && { id: profile.id, revision: profile.revision },
        name,
        protocol,
        endpoint,
        model,
        streaming: !images && streaming,
        imageInput: !images && imageInput,
        credential,
        allowInsecureHttp: http && allowHttp,
      });
      setApiKey('');
      onSaved(saved);
    } catch (cause) {
      setError(aiErrorKey(cause));
    } finally {
      setBusy(false);
    }
  }

  async function closeEditor() {
    if (!dirty || (await confirm(t.aiDiscardProfile))) onClose();
  }

  return (
    <section className="sm-ai-panel" aria-labelledby="ai-profile-form-title">
      <h2 id="ai-profile-form-title">
        {profile ? t.aiEditProfile : t.aiNewProfile}
      </h2>
      {confirmation}
      <form
        className="sm-ai-stack"
        noValidate
        onSubmit={(event) => void save(event)}
      >
        <fieldset className="sm-ai-stack" disabled={busy}>
          <div className="sm-ai-form-grid">
            <label className="sm-field">
              {t.aiProfileName}
              <input
                autoFocus
                required
                maxLength={80}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <label className="sm-field">
              {t.aiProtocol}
              <select
                value={protocol}
                onChange={(event) => {
                  const value = aiProtocols.find(
                    (protocol) => protocol === event.target.value,
                  );
                  if (value) changeProtocol(value);
                }}
              >
                {aiProtocols.map((option) => (
                  <option key={option} value={option}>
                    {t[aiProtocolKeys[option]]}
                  </option>
                ))}
              </select>
            </label>
            <label className="sm-field sm-ai-full">
              {t.aiEndpoint}
              <input
                type="url"
                required
                maxLength={2048}
                value={endpoint}
                autoComplete="off"
                spellCheck={false}
                aria-describedby="ai-endpoint-help"
                onChange={(event) => {
                  setEndpoint(event.target.value);
                  setAllowHttp(false);
                }}
              />
            </label>
            <p id="ai-endpoint-help" className="sm-help sm-ai-full">
              {images ? t.aiImagesEndpointHelp : t.aiEndpointHelp}
            </p>
            {http && (
              <label className="sm-ai-check sm-ai-full">
                <input
                  type="checkbox"
                  checked={allowHttp}
                  onChange={(event) => setAllowHttp(event.target.checked)}
                />
                <span>{t.aiHttpWarning}</span>
              </label>
            )}
            <label className="sm-field">
              {t.aiModel}
              <input
                required
                maxLength={200}
                value={model}
                onChange={(event) => setModel(event.target.value)}
              />
            </label>
            <label className="sm-field">
              {t.aiApiKey}
              <input
                type="password"
                autoComplete="off"
                spellCheck={false}
                maxLength={512}
                disabled={removeKey}
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                aria-describedby="ai-key-help"
              />
            </label>
            <p id="ai-key-help" className="sm-help sm-ai-full">
              {profile?.hasApiKey ? t.aiKeyStored : t.aiKeyHelp}
            </p>
            {profile?.hasApiKey && (
              <label className="sm-ai-check">
                <input
                  type="checkbox"
                  checked={removeKey}
                  onChange={(event) => {
                    setRemoveKey(event.target.checked);
                    setApiKey('');
                  }}
                />
                {t.aiRemoveKey}
              </label>
            )}
            {!images && (
              <>
                <label className="sm-ai-check">
                  <input
                    type="checkbox"
                    checked={streaming}
                    onChange={(event) => setStreaming(event.target.checked)}
                  />
                  {t.aiStreamingCapability}
                </label>
                <label className="sm-ai-check">
                  <input
                    type="checkbox"
                    checked={imageInput}
                    onChange={(event) => setImageInput(event.target.checked)}
                  />
                  {t.aiImageCapability}
                </label>
              </>
            )}
          </div>
        </fieldset>
        {error && <Notice danger>{t[error]}</Notice>}
        <div className="sm-button-row">
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? t.aiSavingProfile : t.aiSaveProfile}
          </Button>
          <Button disabled={busy} onClick={() => void closeEditor()}>
            {t.cancel}
          </Button>
        </div>
      </form>
    </section>
  );
}
