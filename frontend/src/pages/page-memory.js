/**
 * What a home page last showed, kept while the tab is open so coming back paints at once and then refreshes.
 * Held in memory only, and dropped as soon as the signed-in person changes.
 */
let owner = null;
const pages = new Map();

export function recallPage(person, key) {
  return person && person === owner ? pages.get(key) ?? null : null;
}

export function rememberPage(person, key, data) {
  if (!person) return;
  if (person !== owner) {
    pages.clear();
    owner = person;
  }
  pages.set(key, data);
}

export function forgetPages() {
  pages.clear();
  owner = null;
}
