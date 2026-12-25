import { z } from 'zod';

const CatalogEntrySchema = z.object({
  id: z.number().int().positive().safe(),
  code: z.string().min(1),
  name: z.string().min(1),
  kind: z.enum(['ROLE', 'SKILL']),
  itDomain: z.string().min(1),
}).strict();

const TaxonomySuggestionSchema = z.object({
  rawTerm: z.string(),
  suggestedAction: z.enum(['MAP_ALIAS', 'NEW_CANONICAL_IT', 'OUT_OF_IT_SCOPE']),
  targetCanonicalId: z.number().int().positive().safe().nullable(),
  proposedName: z.string().trim().min(1).max(150).nullable(),
  itDomain: z.enum(['SE', 'AI_DATA', 'CLOUD', 'CYBER_QA', 'NON_IT']),
  confidenceTier: z.enum(['HIGH', 'MEDIUM', 'LOW']),
  rationale: z.string().trim().min(1).max(500),
}).strict();

export const AiUc01InputSchema = z.object({
  requestId: z.string().uuid(),
  terms: z.array(z.string().min(1).max(120)).min(1).max(50),
  canonicalCatalog: z.array(CatalogEntrySchema),
}).strict();

export const AiUc01OutputSchema = z.object({
  items: z.array(TaxonomySuggestionSchema),
}).strict();

function toAiDomain(value) {
  return ({
    software_engineering: 'SE',
    ai_data: 'AI_DATA',
    cloud_infrastructure: 'CLOUD',
    cybersecurity_conditional: 'CYBER_QA',
    qa_conditional: 'CYBER_QA',
  })[value] ?? null;
}

/**
 * Validate a provider or mock taxonomy-suggestion AI response and enforce grounding against
 * the exact request. Failures return a safe reason code so callers can retain
 * the manual review path without exposing provider output or validation detail.
 */
export function validateAiUc01Output({ input, output }) {
  const inputResult = AiUc01InputSchema.safeParse(input);
  if (!inputResult.success) {
    return Object.freeze({ ok: false, reason: 'INPUT_SCHEMA_REJECTED' });
  }

  const outputResult = AiUc01OutputSchema.safeParse(output);
  if (!outputResult.success || outputResult.data.items.length > inputResult.data.terms.length) {
    return Object.freeze({ ok: false, reason: 'SCHEMA_REJECTED' });
  }

  const allowedTerms = new Set(inputResult.data.terms);
  if (allowedTerms.size !== inputResult.data.terms.length) {
    return Object.freeze({ ok: false, reason: 'INPUT_SCHEMA_REJECTED' });
  }
  const catalogById = new Map(inputResult.data.canonicalCatalog.map((item) => [item.id, item]));
  if (catalogById.size !== inputResult.data.canonicalCatalog.length) {
    return Object.freeze({ ok: false, reason: 'INPUT_SCHEMA_REJECTED' });
  }
  const seenTerms = new Set();

  for (const item of outputResult.data.items) {
    if (!allowedTerms.has(item.rawTerm) || seenTerms.has(item.rawTerm)) {
      return Object.freeze({ ok: false, reason: 'GROUNDING_FAILED' });
    }
    seenTerms.add(item.rawTerm);

    if (item.suggestedAction === 'MAP_ALIAS') {
      const target = item.targetCanonicalId === null ? null : catalogById.get(item.targetCanonicalId);
      if (!target || item.proposedName !== null || toAiDomain(target.itDomain) !== item.itDomain) {
        return Object.freeze({ ok: false, reason: 'GROUNDING_FAILED' });
      }
    } else if (item.targetCanonicalId !== null) {
      return Object.freeze({ ok: false, reason: 'GROUNDING_FAILED' });
    } else if (item.suggestedAction === 'NEW_CANONICAL_IT') {
      if (!item.proposedName?.trim() || item.itDomain === 'NON_IT') {
        return Object.freeze({ ok: false, reason: 'GROUNDING_FAILED' });
      }
    } else if (item.proposedName !== null || item.itDomain !== 'NON_IT') {
      return Object.freeze({ ok: false, reason: 'GROUNDING_FAILED' });
    }
  }

  if (seenTerms.size !== allowedTerms.size) {
    return Object.freeze({ ok: false, reason: 'GROUNDING_FAILED' });
  }

  return Object.freeze({ ok: true, data: outputResult.data });
}
