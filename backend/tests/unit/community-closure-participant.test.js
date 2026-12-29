import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COMMUNITY_CLOSURE_PARTICIPANT_NAME,
  createCommunityClosureParticipant,
} from '../../src/modules/community/community-closure.participant.js';
import { createCommunityService } from '../../src/modules/community/community.service.js';
import { createAuditWriter } from '../../src/modules/trust-governance/audit-writer.js';
import { createFakeNotifier } from '../helpers/fake-notifier.js';

const EVENT_ID = '11111111-1111-4111-8111-111111111111';
const GROUP_1_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const GROUP_2_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
const GROUP_3_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3';
const GROUP_4_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4';
const GROUP_UNKNOWN_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaa999';

const USER_CLOSING_PUBLIC_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
const USER_COOWNER_PUBLIC_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2';
const USER_MOD_PUBLIC_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3';
const USER_MEMBER_PUBLIC_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb4';
const USER_PENDING_PUBLIC_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb5';
const USER_UNVERIFIED_PUBLIC_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb6';
const USER_SUSPENDED_PUBLIC_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb7';
const USER_OTHER_ORG_PUBLIC_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb8';
const USER_NONMEMBER_PUBLIC_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb9';
const VERIFIED_AT = '2026-01-01T00:00:00.000Z';

function createFakeCommunityDb({
  users = [],
  organizations = [],
  orgMemberships = [],
  studyGroups = [],
  groupMemberships = [],
  posts = [],
  comments = [],
  reports = [],
  moderationActions = [],
  failOnSql = null,
} = {}) {
  const state = {
    users: structuredClone(users),
    organizations: structuredClone(organizations),
    orgMemberships: structuredClone(orgMemberships),
    studyGroups: structuredClone(studyGroups),
    groupMemberships: structuredClone(groupMemberships),
    posts: structuredClone(posts),
    comments: structuredClone(comments),
    reports: structuredClone(reports),
    moderationActions: structuredClone(moderationActions),
    auditLogs: [],
  };

  function makeExecutor(targetState, trace) {
    const tx = {
      async execute(sql, params = []) {
        trace.push({ sql, params, txRef: tx });

        if (typeof failOnSql === 'function') {
          const maybeErr = failOnSql(sql, params, trace.length);
          if (maybeErr) throw maybeErr;
        }

        // Step 1: lock closing user's pending/active memberships joined to study_groups
        if (sql.includes('FROM group_memberships gm') && sql.includes("gm.status IN ('pending', 'active')") && sql.includes('FOR UPDATE')) {
          const closingUserId = String(params[0]);
          const rows = targetState.groupMemberships
            .filter((gm) => String(gm.user_id) === closingUserId && (gm.status === 'pending' || gm.status === 'active'))
            .map((gm) => {
              const sg = targetState.studyGroups.find((g) => String(g.id) === String(gm.study_group_id));
              return {
                membership_id: gm.id,
                study_group_id: gm.study_group_id,
                user_id: gm.user_id,
                role_code: gm.role_code,
                membership_status: gm.status,
                group_public_id: sg.public_id,
                group_name: 'Nhóm học A',
                visibility: sg.visibility,
                organization_id: sg.organization_id,
                group_status: sg.status,
              };
            })
            .sort((a, b) => (BigInt(a.study_group_id) < BigInt(b.study_group_id) ? -1 : BigInt(a.study_group_id) > BigInt(b.study_group_id) ? 1 : 0));
          return [rows, []];
        }

        // Step 2: lock all active memberships of a study group joined to study_groups, users, org_memberships, organizations
        if (sql.includes('FROM group_memberships gm') && sql.includes('LEFT JOIN org_memberships om') && sql.includes('FOR UPDATE')) {
          const groupId = String(params[0]);
          const sg = targetState.studyGroups.find((g) => String(g.id) === groupId);
          const org = sg?.organization_id ? targetState.organizations.find((o) => String(o.id) === String(sg.organization_id)) : null;
          const rows = targetState.groupMemberships
            .filter((gm) => String(gm.study_group_id) === groupId && gm.status === 'active')
            .map((gm) => {
              const u = targetState.users.find((user) => String(user.id) === String(gm.user_id));
              const om = sg?.organization_id
                ? targetState.orgMemberships.find(
                  (m) => String(m.organization_id) === String(sg.organization_id) && String(m.user_id) === String(gm.user_id),
                )
                : null;
              return {
                membership_id: gm.id,
                user_id: gm.user_id,
                role_code: gm.role_code,
                membership_status: gm.status,
                user_public_id: u.public_id,
                user_status: u.status,
                email_verified_at: u.email_verified_at,
                org_membership_status: om ? om.status : null,
                has_internal_org_role: om && om.internal !== false ? 1 : 0,
                organization_status: org ? org.status : null,
              };
            })
            .sort((a, b) => (BigInt(a.user_id) < BigInt(b.user_id) ? -1 : BigInt(a.user_id) > BigInt(b.user_id) ? 1 : 0));
          return [rows, []];
        }

        // UPDATE group_memberships SET status = 'removed', role_code = 'member'
        if (sql.includes('UPDATE group_memberships') && sql.includes("SET status = 'removed', role_code = 'member'")) {
          const gm = targetState.groupMemberships.find((row) => String(row.id) === String(params[0]));
          assert.ok(gm, `group_membership ${params[0]} must exist`);
          gm.status = 'removed';
          gm.role_code = 'member';
          return [{ affectedRows: 1 }, []];
        }

        // UPDATE group_memberships SET role_code = 'group_owner'
        if (sql.includes('UPDATE group_memberships') && sql.includes("SET role_code = 'group_owner'")) {
          const gm = targetState.groupMemberships.find((row) => String(row.id) === String(params[0]));
          assert.ok(gm, `group_membership ${params[0]} must exist`);
          gm.role_code = 'group_owner';
          return [{ affectedRows: 1 }, []];
        }

        // UPDATE study_groups SET status = 'archived'
        if (sql.includes('UPDATE study_groups') && sql.includes("SET status = 'archived'")) {
          const sg = targetState.studyGroups.find((row) => String(row.id) === String(params[0]));
          assert.ok(sg, `study_group ${params[0]} must exist`);
          sg.status = 'archived';
          return [{ affectedRows: 1 }, []];
        }

        // A pending offer from or to the leaving person ends with the membership.
        if (sql.startsWith('UPDATE group_owner_offers')) return [{ affectedRows: 0 }, []];

        // INSERT INTO audit_logs
        if (sql.startsWith('INSERT INTO audit_logs')) {
          targetState.auditLogs.push({
            requestId: params[0],
            actorUserId: params[1],
            organizationId: params[2],
            actionCode: params[3],
            targetType: params[4],
            targetRef: params[5],
            outcome: params[6],
            reasonText: params[7],
            metadataJson: params[8],
          });
          return [{ insertId: targetState.auditLogs.length }, []];
        }

        throw new Error(`Unexpected SQL in fake DB: ${sql}`);
      },
    };
    return tx;
  }

  return {
    state,
    async runInTransaction(fn) {
      const staged = structuredClone(state);
      const trace = [];
      const tx = makeExecutor(staged, trace);
      try {
        const result = await fn({ tx, trace });
        Object.assign(state, staged);
        return { result, trace, tx, rolledBack: false };
      } catch (error) {
        return { error, trace, tx, rolledBack: true };
      }
    },
    getMembership(groupId, userId) {
      return state.groupMemberships.find(
        (m) => String(m.study_group_id) === String(groupId) && String(m.user_id) === String(userId),
      );
    },
    getGroup(groupId) {
      return state.studyGroups.find((g) => String(g.id) === String(groupId));
    },
  };
}

function baseUsers() {
  return [
    { id: 1, public_id: USER_CLOSING_PUBLIC_ID, status: 'active', email_verified_at: VERIFIED_AT, display_name: 'Closing User' },
    { id: 2, public_id: USER_COOWNER_PUBLIC_ID, status: 'active', email_verified_at: VERIFIED_AT, display_name: 'Co Owner' },
    { id: 3, public_id: USER_MOD_PUBLIC_ID, status: 'active', email_verified_at: VERIFIED_AT, display_name: 'Senior Mod' },
    { id: 4, public_id: USER_MEMBER_PUBLIC_ID, status: 'active', email_verified_at: VERIFIED_AT, display_name: 'Regular Member' },
    { id: 5, public_id: USER_PENDING_PUBLIC_ID, status: 'active', email_verified_at: VERIFIED_AT, display_name: 'Pending Member' },
    { id: 6, public_id: USER_UNVERIFIED_PUBLIC_ID, status: 'active', email_verified_at: null, display_name: 'Unverified Member' },
    { id: 7, public_id: USER_SUSPENDED_PUBLIC_ID, status: 'suspended', email_verified_at: VERIFIED_AT, display_name: 'Suspended Member' },
    { id: 8, public_id: USER_OTHER_ORG_PUBLIC_ID, status: 'active', email_verified_at: VERIFIED_AT, display_name: 'Other Org Member' },
    { id: 9, public_id: USER_NONMEMBER_PUBLIC_ID, status: 'active', email_verified_at: VERIFIED_AT, display_name: 'Outsider' },
  ];
}

function closurePayload({
  eventId = EVENT_ID,
  userId = '1',
  source = 'platform_admin',
  communityOwnerSuccessors = [],
} = {}) {
  return Object.freeze({
    eventId,
    userId,
    source,
    communityOwnerSuccessors: Array.isArray(communityOwnerSuccessors)
      ? Object.freeze(communityOwnerSuccessors.map((entry) => (entry && typeof entry === 'object' ? Object.freeze(entry) : entry)))
      : communityOwnerSuccessors,
  });
}

function assertNoDecPo07Mutations(trace) {
  for (const { sql } of trace) {
    assert.doesNotMatch(
      sql,
      /\b(UPDATE|DELETE)\s+(?:FROM\s+)?(community_posts|post_comments|content_reports|moderation_actions)\b/iu,
      `closure forbids mutating community content/moderation tables: ${sql}`,
    );
  }
}

test('participant exports canonical name and validates inputs fail-closed', async () => {
  const participant = createCommunityClosureParticipant();
  assert.equal(COMMUNITY_CLOSURE_PARTICIPANT_NAME, 'ep06-community-closure');
  assert.equal(participant.name, 'ep06-community-closure');
  assert.equal(Object.isFrozen(participant), true);
  assert.throws(() => createCommunityClosureParticipant({ auditWriter: {} }), TypeError);

  const tx = { execute: async () => [[], []] };
  await assert.rejects(
    participant.execute({ tx: null, closure: closurePayload() }),
    (err) => err.statusCode === 500 && err.code === 'INTERNAL_ERROR',
  );
  await assert.rejects(
    participant.execute({ tx, closure: closurePayload({ eventId: 'not-a-uuid' }) }),
    (err) => err.statusCode === 422 && err.code === 'VALIDATION_ERROR',
  );
  await assert.rejects(
    participant.execute({ tx, closure: closurePayload({ userId: '0' }) }),
    (err) => err.statusCode === 422 && err.code === 'VALIDATION_ERROR',
  );
  await assert.rejects(
    participant.execute({ tx, closure: closurePayload({ userId: 1 }) }),
    (err) => err.statusCode === 422 && err.code === 'VALIDATION_ERROR',
  );
  await assert.rejects(
    participant.execute({ tx, closure: closurePayload({ source: 'system_purge' }) }),
    (err) => err.statusCode === 422 && err.code === 'VALIDATION_ERROR',
  );
  await assert.rejects(
    participant.execute({ tx, closure: closurePayload({ communityOwnerSuccessors: 'invalid' }) }),
    (err) => err.statusCode === 422 && err.code === 'INVALID_GROUP_OWNER_SUCCESSOR',
  );
});

test('scenario 1: non-owner, pending, and archived-group memberships are soft-removed without archiving active groups', async () => {
  const db = createFakeCommunityDb({
    users: baseUsers(),
    studyGroups: [
      { id: 10, public_id: GROUP_1_ID, visibility: 'public', organization_id: null, status: 'active' },
      { id: 20, public_id: GROUP_2_ID, visibility: 'public', organization_id: null, status: 'active' },
      { id: 30, public_id: GROUP_3_ID, visibility: 'restricted', organization_id: null, status: 'active' },
      { id: 40, public_id: GROUP_4_ID, visibility: 'public', organization_id: null, status: 'archived' },
    ],
    groupMemberships: [
      { id: 101, study_group_id: 10, user_id: 1, role_code: 'member', status: 'active' },
      { id: 102, study_group_id: 10, user_id: 2, role_code: 'group_owner', status: 'active' },
      { id: 103, study_group_id: 20, user_id: 1, role_code: 'group_moderator', status: 'active' },
      { id: 104, study_group_id: 20, user_id: 2, role_code: 'group_owner', status: 'active' },
      { id: 105, study_group_id: 30, user_id: 1, role_code: 'member', status: 'pending' },
      { id: 106, study_group_id: 40, user_id: 1, role_code: 'group_owner', status: 'active' },
    ],
  });

  const participant = createCommunityClosureParticipant({ auditWriter: createAuditWriter(), notifier: createFakeNotifier() });
  const outcome = await db.runInTransaction(({ tx }) =>
    participant.execute({ tx, closure: closurePayload({ source: 'self_delete' }), actorUserId: 1 }),
  );

  assert.equal(outcome.rolledBack, false);
  assert.equal(Object.isFrozen(outcome.result), true);
  assert.deepEqual(outcome.result, {
    archivedGroups: [],
    transferredGroups: [],
    removedMemberships: [GROUP_1_ID, GROUP_2_ID, GROUP_3_ID, GROUP_4_ID],
  });
  for (const [groupId, userId] of [[10, 1], [20, 1], [30, 1], [40, 1]]) {
    const gm = db.getMembership(groupId, userId);
    assert.equal(gm.status, 'removed');
    assert.equal(gm.role_code, 'member');
  }
  assert.equal(db.getGroup(10).status, 'active');
  assert.equal(db.getGroup(20).status, 'active');
  assert.equal(db.getGroup(30).status, 'active');
  assert.equal(db.getGroup(40).status, 'archived');
  assert.equal(db.state.auditLogs.length, 0);
  assertNoDecPo07Mutations(outcome.trace);
});

test('scenario 2: co-owner closure keeps group active and soft-removes only the closing co-owner', async () => {
  const db = createFakeCommunityDb({
    users: baseUsers(),
    studyGroups: [
      { id: 10, public_id: GROUP_1_ID, visibility: 'public', organization_id: null, status: 'active' },
    ],
    groupMemberships: [
      { id: 101, study_group_id: 10, user_id: 1, role_code: 'group_owner', status: 'active' },
      { id: 102, study_group_id: 10, user_id: 2, role_code: 'group_owner', status: 'active' },
      { id: 103, study_group_id: 10, user_id: 4, role_code: 'member', status: 'active' },
    ],
  });

  const participant = createCommunityClosureParticipant({ auditWriter: createAuditWriter(), notifier: createFakeNotifier() });
  const outcome = await db.runInTransaction(({ tx }) =>
    participant.execute({ tx, closure: closurePayload({ source: 'self_delete' }), actorUserId: 1 }),
  );

  assert.equal(outcome.rolledBack, false);
  assert.deepEqual(outcome.result, {
    archivedGroups: [],
    transferredGroups: [],
    removedMemberships: [GROUP_1_ID],
  });
  assert.equal(db.getGroup(10).status, 'active');
  assert.equal(db.getMembership(10, 1).status, 'removed');
  assert.equal(db.getMembership(10, 1).role_code, 'member');
  assert.equal(db.getMembership(10, 2).status, 'active');
  assert.equal(db.getMembership(10, 2).role_code, 'group_owner');
  assert.equal(db.getMembership(10, 4).role_code, 'member');
  assert.equal(db.state.auditLogs.length, 0);
  assertNoDecPo07Mutations(outcome.trace);
});

test('scenario 2b: ineligible co-owner does not satisfy co-owner requirement; closing user is sole owner', async () => {
  const db = createFakeCommunityDb({
    users: baseUsers(),
    studyGroups: [
      { id: 10, public_id: GROUP_1_ID, visibility: 'public', organization_id: null, status: 'active' },
    ],
    groupMemberships: [
      { id: 101, study_group_id: 10, user_id: 1, role_code: 'group_owner', status: 'active' },
      { id: 102, study_group_id: 10, user_id: 7, role_code: 'group_owner', status: 'active' }, // suspended
      { id: 103, study_group_id: 10, user_id: 4, role_code: 'member', status: 'active' },
    ],
  });

  const participant = createCommunityClosureParticipant({ auditWriter: createAuditWriter(), notifier: createFakeNotifier() });
  const outcome = await db.runInTransaction(({ tx }) =>
    participant.execute({ tx, closure: closurePayload({ source: 'platform_admin' }), actorUserId: 99 }),
  );

  assert.equal(outcome.rolledBack, true);
  assert.equal(outcome.error.statusCode, 409);
  assert.equal(outcome.error.code, 'GROUP_OWNER_SUCCESSOR_REQUIRED');
  assert.match(outcome.error.message, new RegExp(GROUP_1_ID, 'u'));
});

test('scenario 3: sole owner transfers only to designated eligible successor (including org_restricted & case-insensitive UUID)', async () => {
  const db = createFakeCommunityDb({
    users: baseUsers(),
    organizations: [{ id: 500, public_id: '55555555-5555-4555-8555-555555555555', status: 'approved' }],
    orgMemberships: [
      { id: 601, organization_id: 500, user_id: 1, status: 'active' },
      { id: 602, organization_id: 500, user_id: 4, status: 'active' },
    ],
    studyGroups: [
      { id: 10, public_id: GROUP_1_ID, visibility: 'org_restricted', organization_id: 500, status: 'active' },
    ],
    groupMemberships: [
      { id: 101, study_group_id: 10, user_id: 1, role_code: 'group_owner', status: 'active' },
      { id: 102, study_group_id: 10, user_id: 3, role_code: 'group_moderator', status: 'active' },
      { id: 103, study_group_id: 10, user_id: 4, role_code: 'member', status: 'active' },
    ],
  });

  const participant = createCommunityClosureParticipant({ auditWriter: createAuditWriter(), notifier: createFakeNotifier() });
  const outcome = await db.runInTransaction(({ tx }) =>
    participant.execute({
      tx,
      closure: closurePayload({
        source: 'platform_admin',
        communityOwnerSuccessors: [
          {
            groupPublicId: GROUP_1_ID.toUpperCase(),
            successorUserPublicId: USER_MEMBER_PUBLIC_ID.toUpperCase(),
          },
        ],
      }),
      actorUserId: 99,
      actionResult: { status: 'closed' },
    }),
  );

  assert.equal(outcome.rolledBack, false);
  assert.deepEqual(outcome.result, {
    archivedGroups: [],
    transferredGroups: [{ groupPublicId: GROUP_1_ID, successorUserPublicId: USER_MEMBER_PUBLIC_ID }],
    removedMemberships: [GROUP_1_ID],
  });
  assert.equal(db.getGroup(10).status, 'active');
  assert.equal(db.getMembership(10, 1).status, 'removed');
  assert.equal(db.getMembership(10, 1).role_code, 'member');
  assert.equal(db.getMembership(10, 4).status, 'active');
  assert.equal(db.getMembership(10, 4).role_code, 'group_owner');
  // Senior group_moderator was NOT auto-promoted or altered.
  assert.equal(db.getMembership(10, 3).status, 'active');
  assert.equal(db.getMembership(10, 3).role_code, 'group_moderator');

  assert.equal(db.state.auditLogs.length, 1);
  assert.equal(db.state.auditLogs[0].actionCode, 'COMMUNITY_GROUP_OWNERSHIP_TRANSFERRED_ON_CLOSURE');
  assert.equal(db.state.auditLogs[0].requestId, EVENT_ID);
  assert.equal(db.state.auditLogs[0].actorUserId, 99);
  assert.equal(db.state.auditLogs[0].organizationId, 500);
  assert.equal(db.state.auditLogs[0].targetType, 'study_group');
  assert.equal(db.state.auditLogs[0].targetRef, GROUP_1_ID);
  assert.equal(db.state.auditLogs[0].outcome, 'success');
  assert.equal(db.state.auditLogs[0].reasonText, null);
  assertNoDecPo07Mutations(outcome.trace);
});

test('scenario 4: rejects all invalid, ineligible, cross-org, unknown, unused, and duplicate successors with 422', async () => {
  const cases = [
    { name: 'non-member', successor: USER_NONMEMBER_PUBLIC_ID },
    { name: 'self (closing user)', successor: USER_CLOSING_PUBLIC_ID },
    { name: 'inactive/suspended user', successor: USER_SUSPENDED_PUBLIC_ID },
    { name: 'unverified user', successor: USER_UNVERIFIED_PUBLIC_ID },
    { name: 'pending membership', successor: USER_PENDING_PUBLIC_ID },
    { name: 'left membership', successor: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb10' },
    { name: 'removed membership', successor: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb11' },
  ];

  for (const tc of cases) {
    const db = createFakeCommunityDb({
      users: [
        ...baseUsers(),
        { id: 10, public_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb10', status: 'active', email_verified_at: VERIFIED_AT },
        { id: 11, public_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb11', status: 'active', email_verified_at: VERIFIED_AT },
      ],
      studyGroups: [
        { id: 10, public_id: GROUP_1_ID, visibility: 'public', organization_id: null, status: 'active' },
      ],
      groupMemberships: [
        { id: 101, study_group_id: 10, user_id: 1, role_code: 'group_owner', status: 'active' },
        { id: 102, study_group_id: 10, user_id: 4, role_code: 'member', status: 'active' },
        { id: 103, study_group_id: 10, user_id: 5, role_code: 'member', status: 'pending' },
        { id: 104, study_group_id: 10, user_id: 6, role_code: 'member', status: 'active' },
        { id: 105, study_group_id: 10, user_id: 7, role_code: 'member', status: 'active' },
        { id: 106, study_group_id: 10, user_id: 10, role_code: 'member', status: 'left' },
        { id: 107, study_group_id: 10, user_id: 11, role_code: 'member', status: 'removed' },
      ],
    });
    const participant = createCommunityClosureParticipant();
    const outcome = await db.runInTransaction(({ tx }) =>
      participant.execute({
        tx,
        closure: closurePayload({
          communityOwnerSuccessors: [{ groupPublicId: GROUP_1_ID, successorUserPublicId: tc.successor }],
        }),
      }),
    );
    assert.equal(outcome.rolledBack, true, tc.name);
    assert.equal(outcome.error.statusCode, 422, tc.name);
    assert.equal(outcome.error.code, 'INVALID_GROUP_OWNER_SUCCESSOR', tc.name);
  }

  // Cross-org in org_restricted group
  const crossOrgDb = createFakeCommunityDb({
    users: baseUsers(),
    organizations: [{ id: 500, public_id: '55555555-5555-4555-8555-555555555555', status: 'approved' }],
    orgMemberships: [
      { id: 601, organization_id: 500, user_id: 1, status: 'active' },
      { id: 602, organization_id: 500, user_id: 4, status: 'active' },
      { id: 603, organization_id: 500, user_id: 8, status: 'revoked' },
    ],
    studyGroups: [
      { id: 10, public_id: GROUP_1_ID, visibility: 'org_restricted', organization_id: 500, status: 'active' },
    ],
    groupMemberships: [
      { id: 101, study_group_id: 10, user_id: 1, role_code: 'group_owner', status: 'active' },
      { id: 102, study_group_id: 10, user_id: 4, role_code: 'member', status: 'active' },
      { id: 103, study_group_id: 10, user_id: 8, role_code: 'member', status: 'active' },
    ],
  });
  const crossOrgOutcome = await crossOrgDb.runInTransaction(({ tx }) =>
    createCommunityClosureParticipant().execute({
      tx,
      closure: closurePayload({
        communityOwnerSuccessors: [{ groupPublicId: GROUP_1_ID, successorUserPublicId: USER_OTHER_ORG_PUBLIC_ID }],
      }),
    }),
  );
  assert.equal(crossOrgOutcome.rolledBack, true);
  assert.equal(crossOrgOutcome.error.statusCode, 422);
  assert.equal(crossOrgOutcome.error.code, 'INVALID_GROUP_OWNER_SUCCESSOR');

  // Unknown group, co-owned group, archived group, member-only group, and duplicate groupPublicId
  const extraDb = createFakeCommunityDb({
    users: baseUsers(),
    studyGroups: [
      { id: 10, public_id: GROUP_1_ID, visibility: 'public', organization_id: null, status: 'active' },
      { id: 20, public_id: GROUP_2_ID, visibility: 'public', organization_id: null, status: 'active' },
      { id: 30, public_id: GROUP_3_ID, visibility: 'public', organization_id: null, status: 'archived' },
    ],
    groupMemberships: [
      { id: 101, study_group_id: 10, user_id: 1, role_code: 'group_owner', status: 'active' },
      { id: 102, study_group_id: 10, user_id: 2, role_code: 'group_owner', status: 'active' }, // co-owned
      { id: 103, study_group_id: 20, user_id: 1, role_code: 'member', status: 'active' }, // not owner
      { id: 104, study_group_id: 30, user_id: 1, role_code: 'group_owner', status: 'active' }, // archived
    ],
  });
  for (const invalidList of [
    [{ groupPublicId: GROUP_UNKNOWN_ID, successorUserPublicId: USER_MEMBER_PUBLIC_ID }],
    [{ groupPublicId: GROUP_1_ID, successorUserPublicId: USER_MEMBER_PUBLIC_ID }],
    [{ groupPublicId: GROUP_2_ID, successorUserPublicId: USER_MEMBER_PUBLIC_ID }],
    [{ groupPublicId: GROUP_3_ID, successorUserPublicId: USER_MEMBER_PUBLIC_ID }],
    [
      { groupPublicId: GROUP_1_ID, successorUserPublicId: USER_MEMBER_PUBLIC_ID },
      { groupPublicId: GROUP_1_ID.toUpperCase(), successorUserPublicId: USER_MOD_PUBLIC_ID },
    ],
  ]) {
    const out = await extraDb.runInTransaction(({ tx }) =>
      createCommunityClosureParticipant().execute({
        tx,
        closure: closurePayload({ communityOwnerSuccessors: invalidList }),
      }),
    );
    assert.equal(out.rolledBack, true);
    assert.equal(out.error.statusCode, 422);
    assert.equal(out.error.code, 'INVALID_GROUP_OWNER_SUCCESSOR');
    // Verify nothing was persisted across rolled-back calls
    assert.equal(extraDb.getMembership(10, 1).status, 'active');
    assert.equal(extraDb.getMembership(20, 1).status, 'active');
    assert.equal(extraDb.getMembership(30, 1).status, 'active');
  }
});

test('scenario 5: sole owner with no eligible members archives the group and removes closing membership', async () => {
  const db = createFakeCommunityDb({
    users: baseUsers(),
    organizations: [{ id: 500, public_id: '55555555-5555-4555-8555-555555555555', status: 'approved' }],
    orgMemberships: [
      { id: 601, organization_id: 500, user_id: 1, status: 'active' },
      { id: 602, organization_id: 500, user_id: 8, status: 'revoked' },
    ],
    studyGroups: [
      { id: 10, public_id: GROUP_1_ID, visibility: 'public', organization_id: null, status: 'active' },
      { id: 20, public_id: GROUP_2_ID, visibility: 'org_restricted', organization_id: 500, status: 'active' },
    ],
    groupMemberships: [
      { id: 101, study_group_id: 10, user_id: 1, role_code: 'group_owner', status: 'active' },
      { id: 102, study_group_id: 10, user_id: 5, role_code: 'member', status: 'pending' },
      { id: 103, study_group_id: 10, user_id: 6, role_code: 'member', status: 'active' }, // unverified
      { id: 104, study_group_id: 10, user_id: 7, role_code: 'group_moderator', status: 'active' }, // suspended
      { id: 105, study_group_id: 20, user_id: 1, role_code: 'group_owner', status: 'active' },
      { id: 106, study_group_id: 20, user_id: 8, role_code: 'member', status: 'active' }, // revoked org membership
    ],
  });

  const participant = createCommunityClosureParticipant({ auditWriter: createAuditWriter(), notifier: createFakeNotifier() });
  const outcome = await db.runInTransaction(({ tx }) =>
    participant.execute({ tx, closure: closurePayload({ source: 'self_delete' }), actorUserId: 1 }),
  );

  assert.equal(outcome.rolledBack, false);
  assert.deepEqual(outcome.result, {
    archivedGroups: [GROUP_1_ID, GROUP_2_ID],
    transferredGroups: [],
    removedMemberships: [GROUP_1_ID, GROUP_2_ID],
  });
  assert.equal(db.getGroup(10).status, 'archived');
  assert.equal(db.getGroup(20).status, 'archived');
  assert.equal(db.getMembership(10, 1).status, 'removed');
  assert.equal(db.getMembership(20, 1).status, 'removed');
  assert.equal(db.getMembership(10, 6).role_code, 'member'); // unverified never promoted
  assert.equal(db.getMembership(10, 7).role_code, 'group_moderator'); // suspended never promoted
  assert.equal(db.state.auditLogs.length, 2);
  assert.equal(db.state.auditLogs[0].actionCode, 'COMMUNITY_GROUP_ARCHIVED_ON_OWNER_CLOSURE');
  assert.equal(db.state.auditLogs[0].targetRef, GROUP_1_ID);
  assert.equal(db.state.auditLogs[0].reasonText, null);
  assert.equal(db.state.auditLogs[1].actionCode, 'COMMUNITY_GROUP_ARCHIVED_ON_OWNER_CLOSURE');
  assert.equal(db.state.auditLogs[1].targetRef, GROUP_2_ID);
  assert.equal(db.state.auditLogs[1].organizationId, 500);
  assert.equal(db.state.auditLogs[1].reasonText, null);
  assertNoDecPo07Mutations(outcome.trace);
});

test('scenario 6: sole owner with eligible members requires successor (409 on platform_admin and self_delete)', async () => {
  for (const closure of [
    closurePayload({ source: 'platform_admin', communityOwnerSuccessors: [] }),
    closurePayload({ source: 'self_delete', communityOwnerSuccessors: [] }),
    closurePayload({
      source: 'self_delete',
      communityOwnerSuccessors: [{ groupPublicId: GROUP_1_ID, successorUserPublicId: USER_MEMBER_PUBLIC_ID }],
    }),
  ]) {
    const db = createFakeCommunityDb({
      users: baseUsers(),
      studyGroups: [
        { id: 10, public_id: GROUP_1_ID, visibility: 'public', organization_id: null, status: 'active' },
      ],
      groupMemberships: [
        { id: 101, study_group_id: 10, user_id: 1, role_code: 'group_owner', status: 'active' },
        { id: 102, study_group_id: 10, user_id: 4, role_code: 'member', status: 'active' },
      ],
    });
    const outcome = await db.runInTransaction(({ tx }) =>
      createCommunityClosureParticipant({ auditWriter: createAuditWriter(), notifier: createFakeNotifier() }).execute({ tx, closure }),
    );
    assert.equal(outcome.rolledBack, true);
    assert.equal(outcome.error.statusCode, 409);
    assert.equal(outcome.error.code, 'GROUP_OWNER_SUCCESSOR_REQUIRED');
    assert.equal(outcome.error.details[0].issue, closure.source === 'self_delete' ? 'TRANSFER_GROUP_FIRST' : 'GROUP_OWNER_SUCCESSOR_REQUIRED');
    assert.equal(outcome.error.details[0].message, 'Nhóm học A', 'the refusal names the group');
    assert.equal(db.getGroup(10).status, 'active');
    assert.equal(db.getMembership(10, 1).role_code, 'group_owner');
    assert.equal(db.getMembership(10, 4).role_code, 'member');
  }
});

test('scenario 7 & 8: multi-group mixed transfer/archive succeeds atomically in sg.id ASC order and rolls back when 2nd group fails', async () => {
  const buildDb = () => createFakeCommunityDb({
    users: baseUsers(),
    studyGroups: [
      { id: 30, public_id: GROUP_3_ID, visibility: 'public', organization_id: null, status: 'active' },
      { id: 10, public_id: GROUP_1_ID, visibility: 'public', organization_id: null, status: 'active' },
      { id: 20, public_id: GROUP_2_ID, visibility: 'public', organization_id: null, status: 'active' },
    ],
    groupMemberships: [
      { id: 101, study_group_id: 10, user_id: 1, role_code: 'group_owner', status: 'active' },
      { id: 102, study_group_id: 20, user_id: 1, role_code: 'group_owner', status: 'active' },
      { id: 103, study_group_id: 20, user_id: 4, role_code: 'member', status: 'active' },
      { id: 104, study_group_id: 30, user_id: 1, role_code: 'member', status: 'active' },
    ],
  });

  // Success path
  const okDb = buildDb();
  const okOutcome = await okDb.runInTransaction(({ tx }) =>
    createCommunityClosureParticipant({ auditWriter: createAuditWriter(), notifier: createFakeNotifier() }).execute({
      tx,
      closure: closurePayload({
        communityOwnerSuccessors: [{ groupPublicId: GROUP_2_ID, successorUserPublicId: USER_MEMBER_PUBLIC_ID }],
      }),
      actorUserId: 99,
    }),
  );
  assert.equal(okOutcome.rolledBack, false);
  assert.deepEqual(okOutcome.result, {
    archivedGroups: [GROUP_1_ID],
    transferredGroups: [{ groupPublicId: GROUP_2_ID, successorUserPublicId: USER_MEMBER_PUBLIC_ID }],
    removedMemberships: [GROUP_1_ID, GROUP_2_ID, GROUP_3_ID],
  });
  const lockCalls = okOutcome.trace.filter((t) => t.sql.includes('LEFT JOIN org_memberships om'));
  assert.deepEqual(lockCalls.map((c) => c.params[0]), [10, 20]); // ascending sg.id order

  // Failure on 2nd group (missing successor) rolls back group 1 archive & audit log
  const failMissingDb = buildDb();
  const failMissing = await failMissingDb.runInTransaction(({ tx }) =>
    createCommunityClosureParticipant({ auditWriter: createAuditWriter(), notifier: createFakeNotifier() }).execute({
      tx,
      closure: closurePayload({ communityOwnerSuccessors: [] }),
      actorUserId: 99,
    }),
  );
  assert.equal(failMissing.rolledBack, true);
  assert.equal(failMissing.error.statusCode, 409);
  assert.equal(failMissing.error.code, 'GROUP_OWNER_SUCCESSOR_REQUIRED');
  assert.equal(failMissingDb.getGroup(10).status, 'active');
  assert.equal(failMissingDb.getMembership(10, 1).status, 'active');
  assert.equal(failMissingDb.getMembership(10, 1).role_code, 'group_owner');
  assert.equal(failMissingDb.state.auditLogs.length, 0);

  // Mid-transaction DB failure rolls back everything
  const dbErrorDb = createFakeCommunityDb({
    users: baseUsers(),
    studyGroups: [
      { id: 10, public_id: GROUP_1_ID, visibility: 'public', organization_id: null, status: 'active' },
      { id: 20, public_id: GROUP_2_ID, visibility: 'public', organization_id: null, status: 'active' },
    ],
    groupMemberships: [
      { id: 101, study_group_id: 10, user_id: 1, role_code: 'group_owner', status: 'active' },
      { id: 102, study_group_id: 20, user_id: 1, role_code: 'group_owner', status: 'active' },
      { id: 103, study_group_id: 20, user_id: 4, role_code: 'member', status: 'active' },
    ],
    failOnSql: (sql, params) => {
      if (sql.includes("SET role_code = 'group_owner'") && params[0] === 103) {
        return new Error('Simulated DB write error during transfer');
      }
      return null;
    },
  });
  const dbErrorOutcome = await dbErrorDb.runInTransaction(({ tx }) =>
    createCommunityClosureParticipant({ auditWriter: createAuditWriter(), notifier: createFakeNotifier() }).execute({
      tx,
      closure: closurePayload({
        communityOwnerSuccessors: [{ groupPublicId: GROUP_2_ID, successorUserPublicId: USER_MEMBER_PUBLIC_ID }],
      }),
      actorUserId: 99,
    }),
  );
  assert.equal(dbErrorOutcome.rolledBack, true);
  assert.match(dbErrorOutcome.error.message, /Simulated DB write error/u);
  assert.equal(dbErrorDb.getGroup(10).status, 'active');
  assert.equal(dbErrorDb.getMembership(10, 1).status, 'active');
  assert.equal(dbErrorDb.state.auditLogs.length, 0);
});

test('scenario 9: exact caller tx is propagated to every SQL query and audit write (no extra connections)', async () => {
  const db = createFakeCommunityDb({
    users: baseUsers(),
    studyGroups: [
      { id: 10, public_id: GROUP_1_ID, visibility: 'public', organization_id: null, status: 'active' },
    ],
    groupMemberships: [
      { id: 101, study_group_id: 10, user_id: 1, role_code: 'group_owner', status: 'active' },
      { id: 102, study_group_id: 10, user_id: 4, role_code: 'member', status: 'active' },
    ],
  });

  const auditCalls = [];
  const auditWriter = {
    async record(event) {
      auditCalls.push(event);
    },
  };
  const participant = createCommunityClosureParticipant({ auditWriter, notifier: createFakeNotifier() });
  const outcome = await db.runInTransaction(({ tx }) =>
    participant.execute({
      tx,
      closure: closurePayload({
        communityOwnerSuccessors: [{ groupPublicId: GROUP_1_ID, successorUserPublicId: USER_MEMBER_PUBLIC_ID }],
      }),
      actorUserId: 99,
    }),
  );

  assert.equal(outcome.rolledBack, false);
  assert.ok(outcome.trace.length > 0);
  for (const call of outcome.trace) {
    assert.equal(call.txRef, outcome.tx);
  }
  assert.equal(auditCalls.length, 1);
  assert.equal(auditCalls[0].tx, outcome.tx);
  assert.equal(auditCalls[0].reasonText, null);
});

test('scenario 10: preserves posts, comments, reports, and moderation_actions and renders [Deleted User]', async () => {
  const posts = [{ id: 501, study_group_id: 10, author_user_id: 1, title: 'Keep me', body: 'Preserved post body', visibility_status: 'visible' }];
  const comments = [{ id: 601, community_post_id: 501, author_user_id: 1, depth: 1, body: 'Preserved comment body', visibility_status: 'visible' }];
  const reports = [{ id: 701, reporter_user_id: 4, study_group_id: 10, post_id: 501, comment_id: null, status: 'open' }];
  const moderationActions = [{ id: 801, content_report_id: 701, study_group_id: 10, post_id: 501, moderator_user_id: 3, action_type: 'warn_author' }];

  const db = createFakeCommunityDb({
    users: baseUsers(),
    studyGroups: [{ id: 10, public_id: GROUP_1_ID, visibility: 'public', organization_id: null, status: 'active' }],
    groupMemberships: [
      { id: 101, study_group_id: 10, user_id: 1, role_code: 'group_owner', status: 'active' },
      { id: 102, study_group_id: 10, user_id: 4, role_code: 'member', status: 'active' },
    ],
    posts,
    comments,
    reports,
    moderationActions,
  });

  const outcome = await db.runInTransaction(({ tx }) =>
    createCommunityClosureParticipant({ auditWriter: createAuditWriter(), notifier: createFakeNotifier() }).execute({
      tx,
      closure: closurePayload({
        communityOwnerSuccessors: [{ groupPublicId: GROUP_1_ID, successorUserPublicId: USER_MEMBER_PUBLIC_ID }],
      }),
      actorUserId: 99,
    }),
  );

  assert.equal(outcome.rolledBack, false);
  assertNoDecPo07Mutations(outcome.trace);
  assert.deepEqual(db.state.posts, posts);
  assert.deepEqual(db.state.comments, comments);
  assert.deepEqual(db.state.reports, reports);
  assert.deepEqual(db.state.moderationActions, moderationActions);

  // Verify read-time [Deleted User] projection in community service once Identity pseudonymizes user 1.
  const readQueries = [];
  const readTx = {
    async execute(sql) {
      readQueries.push(sql);
      if (sql.includes('FROM study_groups WHERE public_id = ?')) {
        return [[{ id: 10, public_id: GROUP_1_ID, visibility: 'public', status: 'active', name: 'Study', topic: 'SQL', description: null }], []];
      }
      if (sql.includes('FROM community_posts p JOIN users u')) {
        return [[{ id: 501, title: 'Keep me', body: 'Preserved post body', authorDisplayName: '[Deleted User]' }], []];
      }
      if (sql.includes('FROM ranked_comments c JOIN users u')) {
        return [[{ id: 601, postId: 501, body: 'Preserved comment body', authorDisplayName: '[Deleted User]' }], []];
      }
      return [[], []];
    },
  };
  const communityService = createCommunityService({
    dbGateway: { withConnection: async (fn) => fn(readTx), withTransaction: async (fn) => fn(readTx) },
    coordinator: { runAuthorizedTransaction: async (opts) => opts.action({ tx: readTx, liveContext: { community: {
      group: { id: 10, public_id: GROUP_1_ID, visibility: 'public', status: 'active', name: 'Study', topic: 'SQL', description: null }, groupMembership: null,
    } } }) },
    auditWriter: { record: async () => {} },
  });
  const thread = await communityService.listThreads({ authContext: { userId: 2 }, groupPublicId: GROUP_1_ID });
  assert.equal(thread.posts[0].authorDisplayName, '[Deleted User]');
  assert.equal(thread.comments[0].authorDisplayName, '[Deleted User]');
  assert.ok(readQueries.some((sql) => sql.includes("u.status = 'disabled_pseudonymized' THEN '[Deleted User]'")));
});

test('scenario 11 & 12: zero auto-promotion and audit writer failure rolls back transaction fail-closed', async () => {
  // Without explicit successor, senior group_moderator is NOT auto-promoted.
  const noAutoDb = createFakeCommunityDb({
    users: baseUsers(),
    studyGroups: [{ id: 10, public_id: GROUP_1_ID, visibility: 'public', organization_id: null, status: 'active' }],
    groupMemberships: [
      { id: 101, study_group_id: 10, user_id: 1, role_code: 'group_owner', status: 'active' },
      { id: 102, study_group_id: 10, user_id: 3, role_code: 'group_moderator', status: 'active' },
    ],
  });
  const noAutoOutcome = await noAutoDb.runInTransaction(({ tx }) =>
    createCommunityClosureParticipant().execute({ tx, closure: closurePayload() }),
  );
  assert.equal(noAutoOutcome.rolledBack, true);
  assert.equal(noAutoOutcome.error.statusCode, 409);
  assert.equal(noAutoDb.getMembership(10, 3).role_code, 'group_moderator');
  assert.equal(noAutoDb.getMembership(10, 1).role_code, 'group_owner');

  // Audit writer failure rolls back archive / transfer mutations fail-closed.
  const auditFailDb = createFakeCommunityDb({
    users: baseUsers(),
    studyGroups: [{ id: 10, public_id: GROUP_1_ID, visibility: 'public', organization_id: null, status: 'active' }],
    groupMemberships: [
      { id: 101, study_group_id: 10, user_id: 1, role_code: 'group_owner', status: 'active' },
      { id: 102, study_group_id: 10, user_id: 4, role_code: 'member', status: 'active' },
    ],
  });
  const failingAuditWriter = {
    async record() {
      throw new Error('Audit storage unavailable');
    },
  };
  const auditFailOutcome = await auditFailDb.runInTransaction(({ tx }) =>
    createCommunityClosureParticipant({ auditWriter: failingAuditWriter }).execute({
      tx,
      closure: closurePayload({
        communityOwnerSuccessors: [{ groupPublicId: GROUP_1_ID, successorUserPublicId: USER_MEMBER_PUBLIC_ID }],
      }),
      actorUserId: 99,
    }),
  );
  assert.equal(auditFailOutcome.rolledBack, true);
  assert.match(auditFailOutcome.error.message, /Audit storage unavailable/u);
  assert.equal(auditFailDb.getMembership(10, 1).status, 'active');
  assert.equal(auditFailDb.getMembership(10, 1).role_code, 'group_owner');
  assert.equal(auditFailDb.getMembership(10, 4).role_code, 'member');
});
