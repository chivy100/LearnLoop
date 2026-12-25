import assert from 'node:assert/strict';
import test from 'node:test';
import { createFeedbackApi } from '../src/api/feedback-api-core.js';

test('Feedback API maps submit, queue pagination, detail, transitions, responses and sender cases', async () => {
  const calls = [];
  const client = {
    async get(path, config) { calls.push({ method: 'get', path, config }); return { data: { data: path.includes('support-cases') ? [{ caseRef: 'case' }] : [], pagination: { hasMore: false, nextCursor: null } } }; },
    async post(path, body) { calls.push({ method: 'post', path, body }); return { data: { data: { caseRef: 'case' } } }; },
    async patch(path, body) { calls.push({ method: 'patch', path, body }); return { data: { data: { caseRef: 'case' } } }; },
  };
  const api = createFeedbackApi(client);
  const submission = { audienceScope: 'anonymous_mode', targetRecipientId: 'recipient', topic: 'Help', body: 'Feedback', disclosureConfirmed: true, cohortId: null };
  await api.submit('org/one', submission);
  const page = await api.listHandlerCases('org/one', { cursor: 'cursor-ref', limit: 10 });
  await api.getHandlerCase('org/one', 'case/ref');
  await api.transition('org/one', 'case/ref', 'rejected', 'Reason');
  await api.respond('org/one', 'case/ref', 'Reply');
  await api.listSenderCases();
  await api.verifyOrClose('case/ref', { action: 'verify', rating: 4 });
  assert.equal(page.items[0].caseRef, 'case');
  assert.deepEqual(calls.map(({ method, path }) => [method, path]), [
    ['post', '/orgs/org%2Fone/feedback'],
    ['get', '/orgs/org%2Fone/support-cases'],
    ['get', '/orgs/org%2Fone/support-cases/case%2Fref'],
    ['post', '/orgs/org%2Fone/support-cases/case%2Fref/transition'],
    ['post', '/orgs/org%2Fone/support-cases/case%2Fref/responses'],
    ['get', '/me/feedback-cases'],
    ['post', '/me/feedback-cases/case%2Fref/verify-rate'],
  ]);
  assert.deepEqual(calls[1].config.params, { cursor: 'cursor-ref', limit: 10 });
  assert.equal(calls[0].body, submission);
});
