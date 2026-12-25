import test from 'node:test';
import assert from 'node:assert/strict';
import { teaches, employerOnly } from '../src/pages/dashboard-model.js';

test('only an instructor is asked for proposals and class reports on the shared teaching dashboard', () => {
  assert.equal(teaches(['mentor']), false);
  assert.equal(teaches(['instructor', 'mentor']), true);
  assert.equal(teaches(undefined), false);
});

test('somebody who is only an employer is not offered gap analysis', () => {
  assert.equal(employerOnly([{ roles: ['employer'] }]), true);
  assert.equal(employerOnly([{ roles: ['employer'] }, { roles: ['learner'] }]), false);
  assert.equal(employerOnly([]), false);
});
