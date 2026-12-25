import test from 'node:test';
import assert from 'node:assert/strict';
import axios from 'axios';
import {
  THEME_STORAGE_KEY,
  normalizeThemePreference,
  readStoredTheme,
  resolveTheme,
  writeStoredTheme,
} from '../src/theme/theme-core.js';
import {
  ENGLISH_RELEASE_STATUS,
  ERROR_MESSAGES_VI,
  GLOSSARY_VI,
  LOCALE,
  localizeCanonicalError,
  localizeValidationMessage,
} from '../src/i18n/vi.js';
import { createMockAdapter } from '../src/api/mock-adapter.js';

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
  };
}

test('theme-core normalizes preferences, resolves system mode, and persists safely', () => {
  assert.equal(normalizeThemePreference('LIGHT'), 'light');
  assert.equal(normalizeThemePreference('dark'), 'dark');
  assert.equal(normalizeThemePreference('invalid'), 'system');
  assert.equal(normalizeThemePreference(null), 'system');

  assert.equal(resolveTheme('light', true), 'light');
  assert.equal(resolveTheme('dark', false), 'dark');
  assert.equal(resolveTheme('system', true), 'dark');
  assert.equal(resolveTheme('system', false), 'light');

  const storage = createMemoryStorage();
  assert.equal(readStoredTheme(storage), 'system');
  writeStoredTheme(storage, 'dark');
  assert.equal(storage.getItem(THEME_STORAGE_KEY), 'dark');
  assert.equal(readStoredTheme(storage), 'dark');

  // Invalid stored value falls back to system
  const badStorage = createMemoryStorage({ [THEME_STORAGE_KEY]: 'neon' });
  assert.equal(readStoredTheme(badStorage), 'system');

  // Throwing storage does not crash
  const brokenStorage = {
    getItem: () => { throw new Error('blocked'); },
    setItem: () => { throw new Error('quota'); },
  };
  assert.equal(readStoredTheme(brokenStorage), 'system');
  assert.equal(writeStoredTheme(brokenStorage, 'light'), 'light');
});

test('Vietnamese localization maps PRIVATE_JOURNAL_FORBIDDEN without leaking resource existence and declares ENGLISH_NOT_RELEASED', () => {
  assert.equal(LOCALE, 'vi');
  assert.equal(ENGLISH_RELEASE_STATUS, 'ENGLISH_NOT_RELEASED');
  assert.ok(Object.keys(GLOSSARY_VI).length >= 15);
  assert.ok(ERROR_MESSAGES_VI.PRIVATE_JOURNAL_FORBIDDEN);

  const msg = localizeCanonicalError({
    response: { status: 403, data: { error: { code: 'PRIVATE_JOURNAL_FORBIDDEN' } } },
  });
  assert.equal(msg, 'Bạn không có quyền xem nhật ký này hoặc quyền chia sẻ không còn hiệu lực.');
  assert.doesNotMatch(msg, /Something went wrong|Try again/i);

  assert.equal(
    localizeCanonicalError({ code: 'ERR_NETWORK' }),
    ERROR_MESSAGES_VI.NETWORK_ERROR,
  );
  assert.equal(localizeValidationMessage('Email is required.'), 'Vui lòng nhập địa chỉ email.');
  assert.equal(localizeCanonicalError(null), null);
});

test('mock adapter denies Organization Admin implicit access to learner shared journals', async () => {
  const api = axios.create({ baseURL: '/api/v1', adapter: createMockAdapter(axios, { latencyMs: 0 }) });
  await api.post('/auth/login', { email: 'org-admin@example.test', password: 'mock-password' });

  await assert.rejects(
    api.get('/orgs/mock-org-01/shared-journals/101'),
    (error) => error.response?.status === 403 && error.response?.data?.error?.code === 'PRIVATE_JOURNAL_FORBIDDEN',
  );
});
