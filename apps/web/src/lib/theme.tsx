import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { readPref, writePref } from './storage-pref';

export type ThemePreference = 'light' | 'dark' | 'system';
const KEY = 'fs-theme';

type ThemeApi = {
  preference: ThemePreference;
  resolved: 'light' | 'dark';
  setPreference: (preference: ThemePreference) => void;
};

const ThemeContext = createContext<ThemeApi | null>(null);

function systemDark(): boolean {
  return typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)').matches
    : false;
}

function subscribeSystem(onChange: () => void): () => void {
  if (typeof window.matchMedia !== 'function') return () => undefined;
  const query = window.matchMedia('(prefers-color-scheme: dark)');
  query.addEventListener('change', onChange);
  return () => {
    query.removeEventListener('change', onChange);
  };
}

function readPreference(): ThemePreference {
  const saved = readPref(KEY);
  return saved === 'light' || saved === 'dark' ? saved : 'system';
}

/**
 * Light, dark or the system setting. `public/theme-init.js` applies it before the first paint;
 * this keeps it in sync afterwards (and follows the system while set to "system").
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const [preference, setPreferenceState] = useState<ThemePreference>(readPreference);
  const dark = useSyncExternalStore(subscribeSystem, systemDark, () => false);
  const resolved = preference === 'system' ? (dark ? 'dark' : 'light') : preference;

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', resolved);
  }, [resolved]);

  const api = useMemo<ThemeApi>(
    () => ({
      preference,
      resolved,
      setPreference: (next) => {
        writePref(KEY, next);
        setPreferenceState(next);
      },
    }),
    [preference, resolved],
  );

  return <ThemeContext.Provider value={api}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeApi {
  const api = useContext(ThemeContext);
  if (!api) throw new Error('useTheme needs <ThemeProvider>');
  return api;
}
