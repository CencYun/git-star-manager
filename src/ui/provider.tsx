import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import type { AppSnapshot, Preferences } from '../application/types';
import { applicationClient } from '../runtime/client';
import { errorKey, messages, type TranslationKey } from './i18n';

const subscribe = (listener: () => void) =>
  applicationClient.subscribe(listener);
const getSnapshot = () => applicationClient.getSnapshot();
const getPreferences = () => applicationClient.getPreferences();
const defaultPreferences: Preferences = {
  locale: 'zh-CN',
  theme: 'system',
  pageEnhancements: { github: true, gitee: false },
};

type UIContextValue = {
  snapshot: AppSnapshot | null;
  preferences: Preferences;
  t: Record<TranslationKey, string>;
  error: TranslationKey | null;
  refreshing: boolean;
  refresh: () => Promise<void>;
};
const UIContext = createContext<UIContextValue | null>(null);

export function UIProvider({ children }: { children: ReactNode }) {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const [error, setError] = useState<TranslationKey | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const preferences =
    useSyncExternalStore(subscribe, getPreferences, getPreferences) ??
    defaultPreferences;
  const t = messages(preferences.locale);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    setError(null);
    try {
      await applicationClient.refresh();
    } catch (cause) {
      setError(errorKey(cause));
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);
  useEffect(() => {
    document.documentElement.dataset.theme = preferences.theme;
    document.documentElement.lang = preferences.locale;
    document.title = t.appName;
  }, [preferences.locale, preferences.theme, t.appName]);

  return (
    <UIContext.Provider
      value={{ snapshot, preferences, t, error, refreshing, refresh }}
    >
      {children}
    </UIContext.Provider>
  );
}

export function useUI() {
  const value = useContext(UIContext);
  if (!value) throw new Error('UIProvider required');
  return value;
}
