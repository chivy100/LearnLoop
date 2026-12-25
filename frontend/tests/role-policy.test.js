import assert from 'node:assert/strict';
import test from 'node:test';
import * as screen from '../src/features/roles-policy.js';
import * as server from '../../backend/src/modules/trust-governance/role-policy.js';

test('the screens and the server agree on which roles can sit together', () => {
  assert.deepEqual(screen.ORG_ROLES, server.ORG_ROLES);
  for (let bits = 0; bits < 2 ** server.ORG_ROLES.length; bits += 1) {
    const roles = server.ORG_ROLES.filter((_, index) => bits & (1 << index));
    assert.equal(screen.isAllowedOrgRoleSet(roles), server.isAllowedOrgRoleSet(roles), roles.join('+'));
  }
});

test('ticking an incompatible role replaces the others, and Instructor with Mentor is kept', () => {
  assert.deepEqual(screen.nextRoleSelection(['learner'], 'mentor', true), ['mentor']);
  assert.deepEqual(screen.nextRoleSelection(['instructor'], 'mentor', true), ['instructor', 'mentor']);
  assert.deepEqual(screen.nextRoleSelection(['instructor', 'mentor'], 'employer', true), ['employer']);
  assert.deepEqual(screen.nextRoleSelection(['instructor', 'mentor'], 'mentor', false), ['instructor']);
});
