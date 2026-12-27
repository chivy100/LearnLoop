import assert from 'node:assert/strict';
import test from 'node:test';
import {
  allowedMarketSourceTransitions,
  emptyMarketSourceForm,
  isMarketSourceVettingComplete,
  MARKET_SOURCE_CRITERIA,
  validateMarketSourceForm,
} from '../src/api/market-source-model.js';

function completeSourceForm() {
  const form = emptyMarketSourceForm();
  Object.assign(form, { name: 'Source', sourceKind: 'real', geographyScope: 'vn_onsite_hybrid', publisherOwner: 'Publisher', referenceUrl: 'https://example.test', evidenceReferenceUrl: 'https://example.test/evidence', legalBasis: 'Public', tosAndDataRightsNotes: 'Reviewed.' });
  form.rubric = form.rubric.map((item) => ({ ...item, result: 'pass' }));
  return form;
}

test('market source form validates required provenance and rejects credential-bearing URLs', () => {
  const form = emptyMarketSourceForm();
  assert.equal(MARKET_SOURCE_CRITERIA.length, 9);
  assert.ok(validateMarketSourceForm(form).name);
  // Neither is guessed: a real source must not become one because nobody touched the list.
  assert.ok(validateMarketSourceForm(form).sourceKind);
  assert.ok(validateMarketSourceForm(form).geographyScope);
  form.sourceKind = 'real';
  form.geographyScope = 'vn_onsite_hybrid';
  form.name = 'Source';
  form.publisherOwner = 'Publisher';
  form.referenceUrl = 'https://user:password@example.test/source';
  form.evidenceReferenceUrl = 'https://example.test/evidence';
  form.legalBasis = 'Public terms';
  form.tosAndDataRightsNotes = 'Reviewed terms and permitted use.';
  assert.match(validateMarketSourceForm(form).referenceUrl, /không kèm thông tin đăng nhập/);
  form.referenceUrl = 'https://example.test/source';
  form.rubric = form.rubric.map((item) => ({ ...item, result: 'pass' }));
  assert.deepEqual(validateMarketSourceForm(form), {});
});

test('new source rubric starts unreviewed and cannot activate until every criterion is recorded', () => {
  const form = completeSourceForm();
  const unreviewed = emptyMarketSourceForm();
  Object.assign(unreviewed, { name: 'Source', sourceKind: 'real', geographyScope: 'vn_onsite_hybrid', publisherOwner: 'Publisher', referenceUrl: 'https://example.test', evidenceReferenceUrl: 'https://example.test/evidence', legalBasis: 'Public', tosAndDataRightsNotes: 'Reviewed.' });

  assert.ok(unreviewed.rubric.every((item) => item.result === ''));
  assert.match(validateMarketSourceForm(unreviewed).rubric, /Đạt hoặc Không đạt/);
  assert.equal(isMarketSourceVettingComplete({ ...unreviewed, status: 'candidate' }), false);
  assert.ok(!allowedMarketSourceTransitions({ ...unreviewed, status: 'candidate' }).includes('verified_active'));

  assert.equal(isMarketSourceVettingComplete({ ...form, status: 'candidate' }), true);
  assert.ok(allowedMarketSourceTransitions({ ...form, status: 'candidate' }).includes('verified_active'));
});

test('failed rubric findings require notes and rejection is limited to a legal failure', () => {
  const source = { status: 'candidate', rubric: [{ criterion: 'tos_legal', result: 'pass' }] };
  assert.ok(!allowedMarketSourceTransitions(source).includes('rejected'));
  source.rubric[0].result = 'fail';
  assert.ok(allowedMarketSourceTransitions(source).includes('rejected'));
  assert.match(validateMarketSourceForm({ ...emptyMarketSourceForm(), rubric: source.rubric }).rubric, /đủ 9 tiêu chí/);
  const form = emptyMarketSourceForm();
  form.rubric[0].result = 'fail';
  assert.match(validateMarketSourceForm(form)['rubric.0.notes'], /Vui lòng giải thích/);
});

test('client transition choices mirror allowed non-terminal server states', () => {
  assert.deepEqual(allowedMarketSourceTransitions({ status: 'verified_active', rubric: [] }), ['hidden', 'archived']);
  assert.deepEqual(allowedMarketSourceTransitions({ status: 'archived', rubric: [] }), []);
  assert.deepEqual(allowedMarketSourceTransitions({ status: 'candidate', rubric: [] }), ['hidden', 'archived']);
  const complete = completeSourceForm();
  assert.deepEqual(allowedMarketSourceTransitions({ ...complete, status: 'candidate' }), ['verified_active', 'hidden', 'archived']);
});
