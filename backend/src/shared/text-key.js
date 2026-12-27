/**
 * One way to decide whether two pieces of user text mean the same thing.
 * Accents and letters outside a-z are part of the text: "Lớp" and "Lợp" stay two words.
 */
const tidy = (value) => String(value ?? '').normalize('NFKC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('en-US');

/** For names that must stay apart by their symbols too, such as C, C++ and C#. */
export function nameKey(value) {
  return tidy(value);
}

/** For free text such as a topic, where punctuation and spacing do not matter. */
export function wordsKey(value, separator = ' ') {
  return tidy(value).replace(/[^\p{L}\p{M}\p{N}]+/gu, separator)
    .replace(new RegExp(`^${separator}+|${separator}+$`, 'gu'), '');
}

/** A code made of a-z, digits and hyphens; empty when the name has too few Latin characters for one. */
export function codeFromName(name, limit = 80) {
  const code = tidy(name).replace(/đ/gu, 'd').normalize('NFKD').replace(/[\u0300-\u036f]/gu, '')
    .replace(/[^a-z0-9]+/gu, '-').replace(/^-+|-+$/gu, '').slice(0, limit).replace(/-+$/u, '');
  return code.length >= 2 ? code : '';
}
