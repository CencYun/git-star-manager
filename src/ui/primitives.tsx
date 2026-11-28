import {
  BookMarked,
  ExternalLink,
  HardDrive,
  LoaderCircle,
  X,
} from 'lucide-react';
import { useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import type { Preferences } from '../application/types';
import { applicationClient } from '../runtime/client';
import { errorKey, type TranslationKey } from './i18n';
import { useUI } from './provider';

export function Button({
  variant = 'secondary',
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'quiet' | 'danger';
}) {
  return (
    <button
      type="button"
      className={`sm-button sm-button-${variant} ${className}`}
      {...props}
    />
  );
}

export function Notice({
  children,
  danger = false,
}: {
  children: ReactNode;
  danger?: boolean;
}) {
  return (
    <div
      className={`sm-notice ${danger ? 'sm-notice-danger' : ''}`}
      role={danger ? 'alert' : 'status'}
    >
      {children}
    </div>
  );
}

export function Loading() {
  const { t } = useUI();
  return (
    <div className="sm-loading" role="status">
      <LoaderCircle aria-hidden="true" className="sm-spin" size={20} />
      <span>{t.loading}</span>
    </div>
  );
}

export function PreferencesControls() {
  const { t, preferences } = useUI();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<TranslationKey | null>(null);
  async function change(next: Preferences) {
    setBusy(true);
    setError(null);
    try {
      await applicationClient.setPreferences(next);
    } catch (cause) {
      setError(errorKey(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="sm-preferences">
      <label className="sm-preference">
        <span>{t.language}</span>
        <select
          disabled={busy}
          value={preferences.locale}
          onChange={(event) =>
            void change({
              ...preferences,
              locale: event.target.value as Preferences['locale'],
            })
          }
        >
          <option value="zh-CN">中文</option>
          <option value="en">English</option>
        </select>
      </label>
      <label className="sm-preference">
        <span>{t.theme}</span>
        <select
          disabled={busy}
          value={preferences.theme}
          onChange={(event) =>
            void change({
              ...preferences,
              theme: event.target.value as Preferences['theme'],
            })
          }
        >
          <option value="system">{t.system}</option>
          <option value="light">{t.light}</option>
          <option value="dark">{t.dark}</option>
        </select>
      </label>
      {error && (
        <span className="sm-error-text" role="alert">
          {t.preferencesError} {t[error]}
        </span>
      )}
    </div>
  );
}

export function Header({
  compact = false,
  onClose,
}: {
  compact?: boolean;
  onClose?: () => void;
}) {
  const { t } = useUI();
  return (
    <header className={`sm-header ${compact ? 'sm-header-compact' : ''}`}>
      <div className="sm-brand">
        <span className="sm-brand-mark">
          <BookMarked aria-hidden="true" size={22} />
        </span>
        <div>
          <div className="sm-brand-name">{t.appName}</div>
          {!compact && <p className="sm-muted">{t.tagline}</p>}
        </div>
      </div>
      <div className="sm-header-actions">
        <PreferencesControls />
        {onClose && (
          <Button
            variant="quiet"
            className="sm-icon-button"
            aria-label={t.closeEditor}
            onClick={onClose}
          >
            <X aria-hidden="true" size={19} />
          </Button>
        )}
      </div>
    </header>
  );
}

export function PrivacyFooter() {
  const { t } = useUI();
  return (
    <footer className="sm-footer">
      <HardDrive aria-hidden="true" size={14} />
      <span>{t.localPrivacy}</span>
    </footer>
  );
}

export function RepositoryLink({
  url,
  children,
}: {
  url: string;
  children: string;
}) {
  const { t } = useUI();
  // Repository identities come from the application; still refuse non-GitHub links at the rendering seam.
  let safe = false;
  try {
    const parsed = new URL(url);
    safe =
      parsed.protocol === 'https:' &&
      parsed.hostname === 'github.com' &&
      !parsed.username &&
      !parsed.password;
  } catch {
    /* Render text only for an invalid stored identity. */
  }
  return safe ? (
    <a
      className="sm-repository-link"
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`${children} — ${t.openRepository}`}
    >
      {children}
      <ExternalLink size={14} aria-hidden="true" />
    </a>
  ) : (
    <span>{children}</span>
  );
}
