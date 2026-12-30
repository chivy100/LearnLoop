import assert from 'node:assert/strict';
import test from 'node:test';
import { screenOf } from '../src/components/screen-of.js';

test('tabs, drawers and picked rows stay on one screen', () => {
  assert.equal(screenOf('/growth/goals'), screenOf('/growth/skills'));
  assert.equal(screenOf('/market/jobs/abc'), screenOf('/market/jobs'));
  assert.equal(screenOf('/community/charter'), screenOf('/community'));
  assert.equal(screenOf('/orgs/1/support/cases/9'), screenOf('/orgs/1/support/cases'));
});

test('a different page is a different screen', () => {
  assert.notEqual(screenOf('/growth/pulses'), screenOf('/growth/goals'));
  assert.notEqual(screenOf('/community/groups/1'), screenOf('/community'));
  assert.notEqual(screenOf('/orgs/1/support/cases'), screenOf('/orgs/2/support/cases'));
  assert.notEqual(screenOf('/orgs/1/shared-journals/2'), screenOf('/orgs/1/shared-journals'));
});
