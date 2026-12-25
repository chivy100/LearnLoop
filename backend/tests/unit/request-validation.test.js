import { test } from 'node:test';
import assert from 'node:assert/strict';

import { validate } from '../../src/http/middleware/validate.js';
import { communityRequests } from '../../src/modules/community/community.requests.js';
import { educationRequests } from '../../src/modules/education/education.requests.js';
import { learningPulseRequest } from '../../src/modules/support/learning-pulse.requests.js';
import { supportCaseRequests } from '../../src/modules/support/support-case.requests.js';
import { onboardingRequests } from '../../src/modules/onboarding/onboarding.requests.js';

const run = (schema, body) => {
  const req = { body };
  let passed = 'not called';
  validate({ body: schema })(req, {}, (error) => { passed = error; });
  return { error: passed, req };
};

test('a valid body passes and is left as the client sent it', () => {
  const body = { name: ' Nhóm SQL ', topic: 'SQL', visibility: 'public', charterAcknowledged: true };
  const { error, req } = run(communityRequests.createGroup, body);
  assert.equal(error, undefined);
  assert.equal(req.body, body);
});

test('a wrong type or an unknown field is 422 VALIDATION_ERROR with details', () => {
  for (const [schema, body] of [
    [communityRequests.post, { title: 42, body: 'x', postType: 'discussion', charterAcknowledged: true }],
    [communityRequests.createGroup, { name: 'a', ownerUserId: 9 }],
    [educationRequests.unit, { code: 'A', name: 'B', organizationId: 2 }],
    [educationRequests.cohort, { name: ['x'] }],
    [supportCaseRequests.assign, { handlerUserId: 9 }],
    [supportCaseRequests.transition, { nextStatus: 5 }],
    [learningPulseRequest, { confidenceLevel: '3' }],
    [onboardingRequests.progress, { action: 'start_tour', userId: 1 }],
    [onboardingRequests.contextualDismissal, []],
  ]) {
    const { error } = run(schema, body);
    assert.equal(error.statusCode, 422, JSON.stringify(body));
    assert.equal(error.code, 'VALIDATION_ERROR');
    assert.ok(error.details.length > 0);
  }
});

test('an empty body is checked as an empty object', () => {
  assert.equal(run(supportCaseRequests.assign, undefined).error, undefined);
});

test('values with their own error codes are left to the service', () => {
  assert.equal(run(communityRequests.reaction, { reactionType: 'BOO', charterAcknowledged: true }).error, undefined);
  assert.equal(run(onboardingRequests.progress, { programVersion: 'old', action: 'start_tour' }).error, undefined);
  assert.equal(run(educationRequests.proposalCreate, { title: 'x', extra: 1 }).error, undefined);
});
