import assert from 'node:assert/strict';
import test from 'node:test';
import { validateAiUc01Output } from '../../src/modules/ai-governance-gateway/uc01-taxonomy-output.js';

const input = {
  requestId: '9b0ac53d-8d0d-4e9a-8f34-4a91890421fc',
  terms: ['React.js', 'Cloud engineer'],
  canonicalCatalog: [
    { id: 12, code: 'react', name: 'React', kind: 'SKILL', itDomain: 'ai_data' },
    { id: 19, code: 'cloud_engineer', name: 'Cloud Engineer', kind: 'ROLE', itDomain: 'cloud_infrastructure' },
  ],
};

function validSuggestion(overrides = {}) {
  return {
    rawTerm: 'React.js',
    suggestedAction: 'MAP_ALIAS',
    targetCanonicalId: 12,
    proposedName: null,
    itDomain: 'AI_DATA',
    confidenceTier: 'HIGH',
    rationale: 'The target is present in the supplied canonical catalog.',
    ...overrides,
  };
}

test('accepts strict taxonomy-suggestion AI output grounded in request terms and canonical IDs', () => {
  const result = validateAiUc01Output({ input, output: { items: [
    validSuggestion(),
    validSuggestion({ rawTerm: 'Cloud engineer', targetCanonicalId: 19, itDomain: 'CLOUD' }),
  ] } });
  assert.equal(result.ok, true);
  assert.deepEqual(result.data.items.map((item) => item.rawTerm), ['React.js', 'Cloud engineer']);
});

test('rejects a canonical ID not present in the input catalog', () => {
  const result = validateAiUc01Output({
    input,
    output: { items: [validSuggestion({ targetCanonicalId: 999 })] },
  });
  assert.deepEqual(result, { ok: false, reason: 'GROUNDING_FAILED' });
});

test('rejects invented or repeated raw terms', () => {
  const invented = validateAiUc01Output({
    input,
    output: { items: [validSuggestion({ rawTerm: 'Kubernetes' })] },
  });
  const repeated = validateAiUc01Output({
    input,
    output: { items: [validSuggestion(), validSuggestion()] },
  });
  assert.deepEqual(invented, { ok: false, reason: 'GROUNDING_FAILED' });
  assert.deepEqual(repeated, { ok: false, reason: 'GROUNDING_FAILED' });
});

test('requires exactly one suggestion for every requested term', () => {
  const omitted = validateAiUc01Output({ input, output: { items: [validSuggestion()] } });
  const complete = validateAiUc01Output({
    input,
    output: { items: [validSuggestion(), validSuggestion({
      rawTerm: 'Cloud engineer',
      targetCanonicalId: 19,
      itDomain: 'CLOUD',
    })] },
  });
  assert.deepEqual(omitted, { ok: false, reason: 'GROUNDING_FAILED' });
  assert.equal(complete.ok, true);
});

test('rejects duplicate catalog IDs and action/output fields that do not match', () => {
  const duplicateCatalog = validateAiUc01Output({
    input: { ...input, canonicalCatalog: [...input.canonicalCatalog, input.canonicalCatalog[0]] },
    output: { items: [validSuggestion(), validSuggestion({ rawTerm: 'Cloud engineer', targetCanonicalId: 19 })] },
  });
  const noProposedName = validateAiUc01Output({
    input,
    output: { items: [
      validSuggestion(),
      validSuggestion({ rawTerm: 'Cloud engineer', suggestedAction: 'NEW_CANONICAL_IT', targetCanonicalId: null }),
    ] },
  });
  const mapWithProposal = validateAiUc01Output({
    input,
    output: { items: [validSuggestion({ proposedName: 'React' }), validSuggestion({
      rawTerm: 'Cloud engineer', targetCanonicalId: 19,
    })] },
  });
  assert.deepEqual(duplicateCatalog, { ok: false, reason: 'INPUT_SCHEMA_REJECTED' });
  assert.deepEqual(noProposedName, { ok: false, reason: 'GROUNDING_FAILED' });
  assert.deepEqual(mapWithProposal, { ok: false, reason: 'GROUNDING_FAILED' });
});

test('binds mapped domain to the canonical target and keeps non-IT classification explicit', () => {
  const wrongMappedDomain = validateAiUc01Output({
    input,
    output: { items: [
      validSuggestion({ itDomain: 'CLOUD' }),
      validSuggestion({ rawTerm: 'Cloud engineer', targetCanonicalId: 19, itDomain: 'CLOUD' }),
    ] },
  });
  const newCanonicalMarkedNonIt = validateAiUc01Output({
    input,
    output: { items: [
      validSuggestion({ suggestedAction: 'NEW_CANONICAL_IT', targetCanonicalId: null, proposedName: 'React', itDomain: 'NON_IT' }),
      validSuggestion({ rawTerm: 'Cloud engineer', targetCanonicalId: 19, itDomain: 'CLOUD' }),
    ] },
  });
  const outOfScopeMarkedIt = validateAiUc01Output({
    input,
    output: { items: [
      validSuggestion({ suggestedAction: 'OUT_OF_IT_SCOPE', targetCanonicalId: null, proposedName: null, itDomain: 'AI_DATA' }),
      validSuggestion({ rawTerm: 'Cloud engineer', targetCanonicalId: 19, itDomain: 'CLOUD' }),
    ] },
  });
  assert.deepEqual(wrongMappedDomain, { ok: false, reason: 'GROUNDING_FAILED' });
  assert.deepEqual(newCanonicalMarkedNonIt, { ok: false, reason: 'GROUNDING_FAILED' });
  assert.deepEqual(outOfScopeMarkedIt, { ok: false, reason: 'GROUNDING_FAILED' });
});

test('rejects non-strict mutation fields and output longer than requested terms', () => {
  const mutation = validateAiUc01Output({
    input,
    output: { items: [validSuggestion({ isApproved: true })] },
  });
  const tooMany = validateAiUc01Output({
    input,
    output: { items: [validSuggestion(), { ...validSuggestion(), rawTerm: 'Cloud engineer' }, validSuggestion({ rawTerm: 'extra' })] },
  });
  assert.deepEqual(mutation, { ok: false, reason: 'SCHEMA_REJECTED' });
  assert.deepEqual(tooMany, { ok: false, reason: 'SCHEMA_REJECTED' });
});
