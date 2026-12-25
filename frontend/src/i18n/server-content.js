import { getLocale } from './locale.js';

let content = {};

export function registerContent(entries) {
  content = entries;
}

/** Replaces known system guide texts anywhere in a server payload; other values pass through. */
export function localizeContent(value, locale = getLocale()) {
  if (locale !== 'en') return value;
  if (typeof value === 'string') return Object.hasOwn(content, value) ? content[value] : value;
  if (Array.isArray(value)) return value.map((item) => localizeContent(item, locale));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, localizeContent(item, locale)]));
  }
  return value;
}
