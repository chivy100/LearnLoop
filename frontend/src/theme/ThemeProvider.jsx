import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  normalizeThemePreference,
  readStoredTheme,
  resolveTheme,
  writeStoredTheme,
} from './theme-core.js';

const ThemeContext = createContext({
  preference: 'system',
  resolvedTheme: 'light',
  setPreference: () => {},
});

const THEME_META_COLOR = Object.freeze({
  light: '#faf9f6',
  dark: '#141716',
});

function getSystemPrefersDark() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function applyResolvedTheme(resolved) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.dataset.theme = resolved;
  root.style.colorScheme = resolved;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', THEME_META_COLOR[resolved] || THEME_META_COLOR.light);
  }
}

export function ThemeProvider({ children }) {
  const [preference, setPreferenceState] = useState(() => (
    typeof window !== 'undefined' ? readStoredTheme(window.localStorage) : 'system'
  ));
  const [systemDark, setSystemDark] = useState(() => getSystemPrefersDark());

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = (event) => setSystemDark(event.matches);
    setSystemDark(media.matches);
    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', handleChange);
      return () => media.removeEventListener('change', handleChange);
    }
    media.addListener?.(handleChange);
    return () => media.removeListener?.(handleChange);
  }, []);

  const resolvedTheme = resolveTheme(preference, systemDark);

  useEffect(() => {
    applyResolvedTheme(resolvedTheme);
  }, [resolvedTheme]);

  const setPreference = useCallback((next) => {
    const normalized = normalizeThemePreference(next);
    setPreferenceState(normalized);
    if (typeof window !== 'undefined') {
      writeStoredTheme(window.localStorage, normalized);
    }
  }, []);

  const value = useMemo(() => ({
    preference,
    resolvedTheme,
    setPreference,
  }), [preference, resolvedTheme, setPreference]);

  return (
    <ThemeContext.Provider value={value}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}
