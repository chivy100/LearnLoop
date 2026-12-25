import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getOrganizationContextGeneration,
  getOrganizationRequestSignal,
  invalidateOrganizationRequests,
} from '../src/api/context-scope.js';

test('switching organization context cancels old requests and advances its generation', () => {
  const oldSignal = getOrganizationRequestSignal();
  const oldGeneration = getOrganizationContextGeneration();
  const nextGeneration = invalidateOrganizationRequests();

  assert.equal(oldSignal.aborted, true);
  assert.equal(nextGeneration, oldGeneration + 1);
  assert.notEqual(getOrganizationRequestSignal(), oldSignal);
  assert.equal(getOrganizationRequestSignal().aborted, false);
});
