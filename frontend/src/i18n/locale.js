// Filled at start-up, and only for that language, so Vietnamese users never download it.
const catalogues = {};

export function registerCatalogue(locale, entries) {
  catalogues[locale] = entries;
}

/**
 * Vietnamese is the source language: messages are written in Vietnamese and used
 * as lookup keys. English is offered while every message is translated, which
 * `npm run i18n:coverage` and the tests check.
 */
export const EN_RELEASED = true;
export const LOCALE_STORAGE_KEY = 'learnloop.locale';

function storedLocale() {
  try {
    return globalThis.localStorage?.getItem(LOCALE_STORAGE_KEY) === 'en' ? 'en' : 'vi';
  } catch {
    return 'vi';
  }
}

export function getLocale() {
  return EN_RELEASED ? storedLocale() : 'vi';
}

/**
 * `{name}` placeholders are filled from `values`, so word order can differ per language.
 * A catalogue entry may be `{ one, other }`; it is chosen by the first numeric value.
 */
export function translate(locale, message, values) {
  let text = catalogues[locale]?.[message] || message;
  if (typeof text === 'object') {
    const count = Number(values?.count ?? Object.values(values ?? {}).find((value) => Number.isFinite(Number(value))));
    text = count === 1 ? text.one : text.other;
  }
  if (!values) return text;
  return text.replace(/\{(\w+)\}/gu, (match, name) => (name in values ? String(values[name]) : match));
}

/** Locale for dates and numbers, matching the interface language. */
export function intlLocale() {
  return getLocale() === 'en' ? 'en-GB' : 'vi-VN';
}

/** A calendar day in the interface language; a plain "YYYY-MM-DD" is that day in every time zone. */
export function formatDay(value) {
  if (!value) return '';
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/u.test(value) ? `${value}T00:00:00` : value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString(intlLocale());
}

/** A stretch of days in words: a bare dash between two dates reads like one long number. */
export function formatRange(start, end) {
  const from = formatDay(start);
  const to = formatDay(end);
  if (!from || !to || from === to) return from || to;
  return t('Từ {from} đến {to}', { from, to });
}

export function t(message, values) {
  return translate(getLocale(), message, values);
}

/** Module constants read the locale once, so a change reloads the page. */
export function setLocale(locale) {
  globalThis.localStorage?.setItem(LOCALE_STORAGE_KEY, locale === 'en' ? 'en' : 'vi');
  globalThis.location?.reload();
}
