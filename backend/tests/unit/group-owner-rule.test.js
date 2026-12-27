import assert from 'node:assert/strict';
import test from 'node:test';
import { createGroupSuccession } from '../../src/modules/community/group-succession.js';
import { isEligibleOwner } from '../../src/modules/community/group-owner-rule.js';
import { createFakeNotifier } from '../helpers/fake-notifier.js';

const member = (overrides = {}) => ({
  membership_id: 2, user_id: 2, user_public_id: '22222222-2222-4222-8222-222222222222', role_code: 'member', membership_status: 'active',
  user_status: 'active', email_verified_at: '2026-01-01', org_membership_status: 'active', has_internal_org_role: 1, ...overrides,
});

test('an internal group is owned only by someone inside the organization', () => {
  assert.equal(isEligibleOwner(member(), 'org_restricted'), true);
  // An employer is a member of the organization but an outside partner.
  for (const wrong of [{ has_internal_org_role: 0 }, { has_internal_org_role: undefined }, { org_membership_status: 'revoked' }, { user_status: 'suspended' }, { email_verified_at: null }, { membership_status: 'blocked' }]) {
    assert.equal(isEligibleOwner(member(wrong), 'org_restricted'), false, JSON.stringify(wrong));
  }
  assert.equal(isEligibleOwner(member({ has_internal_org_role: 0, org_membership_status: null }), 'public'), true);
});

test('nobody leaves a group with members but without an owner, and the refusal names the group', async () => {
  const GROUP = '11111111-1111-4111-8111-111111111111';
  const writes = [];
  const repository = {
    lockUserMembershipsForClosure: async (_tx, _userId, organizationId) => {
      assert.equal(organizationId, 3);
      return [{ membership_id: 1, study_group_id: 9, role_code: 'group_owner', membership_status: 'active', group_public_id: GROUP, group_name: 'SQL', visibility: 'org_restricted', organization_id: 3, group_status: 'active' }];
    },
    lockActiveGroupMembersForClosure: async () => [member({ membership_id: 1, user_id: 1, role_code: 'group_owner' }), member()],
    ...Object.fromEntries(['cancelPendingOwnerOffers', 'removeMembershipOnClosure', 'promoteSuccessorToOwnerOnClosure', 'archiveGroupOnClosure'].map((name) => [name, async () => { writes.push(name); }])),
  };
  const end = createGroupSuccession({ repository, notifier: createFakeNotifier() });
  const leave = (successors) => end({ tx: {}, userId: 1, organizationId: 3, successors, cause: { cause: 'org_membership_ended' } });
  await assert.rejects(leave([]), (error) => error.statusCode === 409 && error.code === 'GROUP_OWNER_SUCCESSOR_REQUIRED' && error.details[0].message === 'SQL');
  assert.deepEqual(writes, []);
  const result = await leave([{ groupPublicId: GROUP, successorUserPublicId: member().user_public_id }]);
  assert.deepEqual(result.transferredGroups.length, 1);
  assert.deepEqual(writes, ['promoteSuccessorToOwnerOnClosure', 'cancelPendingOwnerOffers', 'removeMembershipOnClosure']);
});
