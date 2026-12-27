import assert from 'node:assert/strict';
import test from 'node:test';
import { hasInternalOrgRole } from '../../src/modules/trust-governance/permission-policy.js';
import { ORG_ROLES, isAllowedOrgRoleSet } from '../../src/modules/trust-governance/role-policy.js';
import { createLearningSupportAggregatePort } from '../../src/modules/education/learning-support-aggregate.port.js';
import { REPORT_CODES } from '../../src/modules/education/report-catalogue.js';

test('an employer is an outside partner, not a member of the organisation', () => {
  assert.equal(hasInternalOrgRole(['employer']), false);
  assert.equal(hasInternalOrgRole(['employer', 'learner']), true);
  assert.equal(hasInternalOrgRole([]), false);
});

test('one organization allows a single role, or exactly Instructor and Mentor', () => {
  for (let bits = 0; bits < 2 ** ORG_ROLES.length; bits += 1) {
    const roles = ORG_ROLES.filter((_, index) => bits & (1 << index));
    const expected = roles.length <= 1 || (roles.length === 2 && roles.includes('instructor') && roles.includes('mentor'));
    assert.equal(isAllowedOrgRoleSet(roles), expected, roles.join('+'));
  }
});

test('an employer reads pooled classes without class ids or names', async () => {
  const row = (cohort_id, cohort_label, similarity_pool_key, user_id) => ({ cohort_id, cohort_label, similarity_pool_key, user_id, confidence_score: 4, difficulty_level: 2 });
  const tx = { async execute() { return [[row(1, 'Class A', 'pool-x', 1), row(2, 'Class B', 'pool-x', 2), row(3, 'Class C', null, 3)], []]; } };
  const port = createLearningSupportAggregatePort();
  const query = { tx, organizationId: 1, reportCode: REPORT_CODES.ORG_COMPARABLE_COHORT_PULSE, periodStart: new Date('2026-11-01'), periodEnd: new Date('2026-12-01') };
  const pooled = await port.getAggregateContributorsAndTopics({ ...query, isEmployerOnly: true });
  assert.deepEqual(pooled.cells.map((cell) => [cell.id, cell.label, cell.contributorIds.length]), [['pool-x', 'pool-x', 2]]);
  // A pool holding one class only would be that class under another name.
  const lonely = createLearningSupportAggregatePort();
  const oneClass = { async execute() { return [[row(1, 'Class A', 'pool-y', 1), row(1, 'Class A', 'pool-y', 2)], []]; } };
  assert.deepEqual((await lonely.getAggregateContributorsAndTopics({ ...query, tx: oneClass, isEmployerOnly: true })).cells, []);
  const staff = await port.getAggregateContributorsAndTopics(query);
  assert.equal(staff.cells.length, 3);
  assert.deepEqual([pooled.cells[0].metrics.meanConfidence, pooled.cells[0].metrics.difficultyRate], [4, 0]);
  // Ten people behind the confidence figure say nothing about how many rated the difficulty.
  const partly = { async execute() { return [[row(1, 'Class A', 'pool-x', 1), { ...row(2, 'Class B', 'pool-x', 2), difficulty_level: null }], []]; } };
  const [cell] = (await port.getAggregateContributorsAndTopics({ ...query, tx: partly, isEmployerOnly: true })).cells;
  assert.deepEqual([cell.metrics.meanConfidence, cell.metrics.difficultyRate], [4, null]);
});

