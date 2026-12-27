/**
 * Deterministic skill matching: only terms a platform admin approved (skill names and aliases) are
 * looked for, as whole terms. Nothing is inferred and no skill is created here.
 * A one-letter skill (C, R) would match initials and plain words in a sentence, so it counts only when
 * the source lists it as a tag of its own.
 */
// These are also ordinary English words, so they count only when written as the product name.
const CASE_SENSITIVE_TERMS = new Set(['React', 'Swift', 'Rust', 'Spring', 'Express', 'Go']);
const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

export function buildSkillMatcher(terms) {
  const patterns = terms
    .filter(({ term }) => typeof term === 'string' && term.trim().length > 1)
    .map(({ id, term }) => ({
      id,
      pattern: new RegExp(
        // A leading dot belongs to the term (".NET"), so "ASP.NET" must not count as ".NET".
        `(?<![\\p{L}\\p{N}_])${escapeRegExp(term.trim())}(?![\\p{L}\\p{N}_+#])`,
        CASE_SENSITIVE_TERMS.has(term.trim()) ? 'u' : 'iu',
      ),
    }));
  const singleLetters = terms
    .filter(({ term }) => typeof term === 'string' && [...term.trim()].length === 1)
    .map(({ id, term }) => ({ id, letter: term.trim().toUpperCase() }));
  return (text, tags = []) => {
    const found = new Set();
    if (typeof text === 'string' && text) {
      for (const { id, pattern } of patterns) if (pattern.test(text)) found.add(id);
    }
    const listed = new Set((Array.isArray(tags) ? tags : []).map((tag) => String(tag).trim().toUpperCase()));
    for (const { id, letter } of singleLetters) if (listed.has(letter)) found.add(id);
    return found;
  };
}
