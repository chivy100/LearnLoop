/**
 * Deterministic skill matching: only terms a platform admin approved (skill names and aliases) are
 * looked for, as whole terms. Nothing is inferred and no skill is created here.
 */
// These are also ordinary English words, so they count only when written as the product name.
const CASE_SENSITIVE_TERMS = new Set(['React', 'Swift', 'Rust', 'Spring', 'Express']);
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
  return (text) => {
    if (typeof text !== 'string' || !text) return new Set();
    return new Set(patterns.filter(({ pattern }) => pattern.test(text)).map(({ id }) => id));
  };
}
