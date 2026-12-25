import assert from 'node:assert/strict';
import test from 'node:test';
import { readPolicyParameters } from '../../src/config/policy-parameters.js';

test('unapproved limits have defaults and can be changed from the environment', () => {
  assert.deepEqual(readPolicyParameters({}), {
    ledgerRetentionHours: 24, ledgerMaxPerActor: 60, ledgerMaxPerScope: 500, reportOverdueHighHours: 24, reportOverdueNormalHours: 72,
  });
  assert.equal(readPolicyParameters({ ANALYTICS_LEDGER_RETENTION_HOURS: '48' }).ledgerRetentionHours, 48);
  assert.equal(readPolicyParameters({ MODERATION_OVERDUE_HIGH_HOURS: '8' }).reportOverdueHighHours, 8);
});

test('a limit that is not a whole number in range is refused instead of being ignored', () => {
  for (const bad of ['0', '-1', '1.5', 'soon', '100000000']) {
    assert.throws(() => readPolicyParameters({ ANALYTICS_LEDGER_MAX_PER_ACTOR: bad }), /ANALYTICS_LEDGER_MAX_PER_ACTOR/);
  }
});
