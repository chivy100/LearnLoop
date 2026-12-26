/**
 * Grounded deterministic IT taxonomy alias fixtures for taxonomy-suggestion AI.
 * - Resolves strictly against the runtime canonicalCatalog supplied after Platform Admin authz.
 * - Never invents canonical IDs or mutates canonical taxonomy tables.
 * - Explicitly rejects generic/ambiguous terms and unknown terms so callers fall back
 *   to MANUAL_REVIEW_REQUIRED for human review.
 */

const AMBIGUOUS_TERMS = Object.freeze(new Set([
  'lead',
  'manager',
  'dev',
  'engineer',
  'ai',
  'intern',
  'senior',
  'junior',
  'developer',
  'analyst',
  'specialist',
  'architect',
  'consultant',
  'staff',
  'principal',
  'it',
  'tech',
  'technical',
]));

const DEFAULT_SYNONYM_MAP = Object.freeze([
  // Roles
  { aliases: ['swe', 'software developer', 'software dev', 'sde'], codes: ['software-engineer', 'software_engineer', 'demo-software-engineer'], kind: 'ROLE', rationale: 'Deterministic IT synonym mapped to an active canonical Software Engineer role.' },
  { aliases: ['data eng', 'data engineering specialist'], codes: ['data-engineer', 'data_engineer', 'demo-data-engineer'], kind: 'ROLE', rationale: 'Deterministic IT synonym mapped to an active canonical Data Engineer role.' },
  { aliases: ['cloud eng', 'cloud infrastructure engineer', 'cloud infra engineer'], codes: ['cloud-engineer', 'cloud_engineer', 'demo-cloud-engineer'], kind: 'ROLE', rationale: 'Deterministic IT synonym mapped to an active canonical Cloud Engineer role.' },
  // Skills
  { aliases: ['js', 'ecmascript', 'vanilla js', 'javascript es6'], codes: ['javascript', 'demo-javascript'], kind: 'SKILL', rationale: 'Deterministic IT synonym mapped to an active canonical JavaScript skill.' },
  { aliases: ['ts'], codes: ['typescript', 'demo-typescript'], kind: 'SKILL', rationale: 'Deterministic IT synonym mapped to an active canonical TypeScript skill.' },
  { aliases: ['react.js', 'reactjs', 'react js'], codes: ['react', 'demo-react'], kind: 'SKILL', rationale: 'Deterministic IT synonym mapped to an active canonical React skill.' },
  { aliases: ['structured query language', 'sql querying', 'ansi sql'], codes: ['sql', 'demo-sql'], kind: 'SKILL', rationale: 'Deterministic IT synonym mapped to an active canonical SQL skill.' },
  { aliases: ['automated test', 'test automation', 'qa automation'], codes: ['automated-testing', 'automated_testing', 'demo-testing'], kind: 'SKILL', rationale: 'Deterministic IT synonym mapped to an active canonical Automated Testing skill.' },
  { aliases: ['node.js', 'nodejs', 'node js'], codes: ['nodejs', 'node-js', 'node_js', 'demo-nodejs'], kind: 'SKILL', rationale: 'Deterministic IT synonym mapped to an active canonical Node.js skill.' },
  { aliases: ['k8s'], codes: ['kubernetes', 'demo-kubernetes'], kind: 'SKILL', rationale: 'Deterministic IT synonym mapped to an active canonical Kubernetes skill.' },
  { aliases: ['py', 'python3', 'python 3'], codes: ['python', 'demo-python'], kind: 'SKILL', rationale: 'Deterministic IT synonym mapped to an active canonical Python skill.' },
  { aliases: ['postgres', 'psql', 'postgresql db'], codes: ['postgresql', 'postgres', 'demo-postgresql'], kind: 'SKILL', rationale: 'Deterministic IT synonym mapped to an active canonical PostgreSQL skill.' },
]);

const DOMAIN_MAP = Object.freeze({
  software_engineering: 'SE',
  ai_data: 'AI_DATA',
  cloud_infrastructure: 'CLOUD',
  cybersecurity_conditional: 'CYBER_QA',
  qa_conditional: 'CYBER_QA',
  skill: 'IT',
});

export function normalizeTaxonomyTerm(raw) {
  return String(raw ?? '')
    .normalize('NFKC')
    .trim()
    .replace(/\s+/gu, ' ')
    .toLocaleLowerCase('en-US');
}

function buildLookupIndex(extraMappings = []) {
  const index = new Map();
  for (const rule of [...DEFAULT_SYNONYM_MAP, ...extraMappings]) {
    if (!rule || !Array.isArray(rule.aliases) || !Array.isArray(rule.codes)) continue;
    for (const alias of rule.aliases) {
      const key = normalizeTaxonomyTerm(alias);
      if (!key || AMBIGUOUS_TERMS.has(key)) continue;
      if (!index.has(key)) {
        index.set(key, rule);
      }
    }
  }
  return index;
}

const compact = (value) => normalizeTaxonomyTerm(value).replace(/[\s._-]+/gu, '');

// A role or skill curated from real sources wins over its demo duplicate.
function preferCurated(entries) {
  return [...entries].sort((a, b) => Number(a.code.startsWith('demo-')) - Number(b.code.startsWith('demo-')) || a.id - b.id)[0] ?? null;
}

function findCatalogTarget(canonicalCatalog, rule) {
  const wanted = new Set(rule.codes.map(compact));
  return preferCurated(canonicalCatalog.filter((entry) => (
    entry.kind === rule.kind
    && (wanted.has(compact(entry.code)) || wanted.has(compact(entry.name)))
    && Boolean(DOMAIN_MAP[entry.itDomain])
  )));
}

/**
 * Answer a term from the catalogue itself (name, code, alternative name) or the synonym table.
 * Returns null for ambiguous or unknown terms, so nothing is guessed here.
 */
export function resolveKnownTerm(canonicalCatalog, rawTerm, lookup = buildLookupIndex()) {
  const normalized = normalizeTaxonomyTerm(rawTerm);
  if (!normalized || AMBIGUOUS_TERMS.has(normalized)) return null;
  const known = canonicalCatalog.filter((entry) => Boolean(DOMAIN_MAP[entry.itDomain])
    && [entry.name, entry.code, ...(entry.aliases ?? [])].some((value) => normalizeTaxonomyTerm(value) === normalized));
  const skills = known.filter((entry) => entry.kind === 'SKILL');
  let target = preferCurated(skills.length ? skills : known);
  let rationale = 'The term is already a name in the catalogue.';
  if (!target) {
    const rule = lookup.get(normalized);
    target = rule ? findCatalogTarget(canonicalCatalog, rule) : null;
    rationale = rule?.rationale;
  }
  if (!target) return null;
  return Object.freeze({
    rawTerm,
    suggestedAction: 'MAP_ALIAS',
    targetCanonicalId: target.id,
    targetKind: target.kind,
    proposedName: null,
    itDomain: DOMAIN_MAP[target.itDomain],
    confidenceTier: 'MEDIUM',
    rationale,
  });
}

export function createGroundedDeterministicAiUc01Adapter({
  extraMappings = [],
  modelName = 'taxonomy-suggest-v1',
} = {}) {
  const lookup = buildLookupIndex(extraMappings);

  return Object.freeze({
    mode: 'mock_deterministic',
    providerName: 'mock_deterministic',
    modelName,
    async generate({ terms, canonicalCatalog } = {}) {
      if (!Array.isArray(terms) || !Array.isArray(canonicalCatalog) || canonicalCatalog.length === 0) {
        return null;
      }

      const items = [];
      for (const rawTerm of terms) {
        const item = resolveKnownTerm(canonicalCatalog, rawTerm, lookup);
        if (!item) {
          return null;
        }
        items.push(item);
      }

      return Object.freeze({
        output: Object.freeze({ items: Object.freeze(items) }),
        telemetry: Object.freeze({
          providerName: 'mock_deterministic',
          modelName,
          promptTokens: null,
          completionTokens: null,
        }),
      });
    },
  });
}
