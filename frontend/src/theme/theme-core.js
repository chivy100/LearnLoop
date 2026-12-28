export const THEME_STORAGE_KEY = 'learnloop.theme';
export const THEME_PREFERENCES = Object.freeze(['light', 'dark', 'system']);

/**
 * Normalize persisted or user-provided theme preference.
 * Unknown or missing values fall back to 'light'; following the device is a choice the user makes.
 */
export function normalizeThemePreference(value) {
  const normalized = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return THEME_PREFERENCES.includes(normalized) ? normalized : 'light';
}

/**
 * Resolve effective theme ('light' | 'dark') from preference and OS prefers-color-scheme.
 */
export function resolveTheme(preference, prefersDark = false) {
  const normalized = normalizeThemePreference(preference);
  if (normalized === 'light' || normalized === 'dark') return normalized;
  return prefersDark ? 'dark' : 'light';
}

/**
 * Read UI theme preference safely from browser storage (never stores auth credentials).
 */
export function readStoredTheme(storage) {
  try {
    return normalizeThemePreference(storage?.getItem?.(THEME_STORAGE_KEY));
  } catch {
    return 'light';
  }
}

/**
 * Persist UI theme preference safely.
 */
export function writeStoredTheme(storage, preference) {
  const normalized = normalizeThemePreference(preference);
  try {
    storage?.setItem?.(THEME_STORAGE_KEY, normalized);
  } catch {
    // Ignore quota or private-browsing storage errors.
  }
  return normalized;
}
