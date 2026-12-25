import { randomUUID } from 'node:crypto';
import { assertSafeDbTarget } from '../../../db/seeds/env-guard.js';
import { cleanupTrackedFixtures } from './fixture-cleanup.js';

const FIXTURE_OWNER = Symbol('tsk008.mysql.fixture.owner');
const FIXTURE_EMAIL_DOMAIN = 'example.invalid';

function requireGateway(dbGateway) {
  if (!dbGateway || typeof dbGateway.withTransaction !== 'function') {
    throw new TypeError('fixture setup requires a transactional DB gateway');
  }
}

function validateRunId(runId) {
  if (typeof runId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(runId)) {
    const error = new Error('fixture run ID must be a UUID');
    error.code = 'INVALID_TSK008_FIXTURE_RUN_ID';
    throw error;
  }
}

function freezeTrackedIds(trackedIdsByTable) {
  return Object.freeze(Object.fromEntries(
    Object.entries(trackedIdsByTable).map(([table, ids]) => [table, Object.freeze([...ids])]),
  ));
}

/**
 * Creates only synthetic rows for the gated duplicate-assignment test.
 * All writes are one transaction and every created primary key is retained for
 * exact-ID cleanup. The caller must pass a parsed learnloop_test configuration.
 */
export async function createTsk008Fixtures({
  dbGateway,
  appEnv,
  nodeEnv,
  databaseName,
  runId = randomUUID(),
} = {}) {
  requireGateway(dbGateway);
  assertSafeDbTarget({ appEnv, nodeEnv, databaseName, operation: 'test_run' });
  validateRunId(runId);

  const actorEmail = 'g5-tsk008-admin-' + runId + '@' + FIXTURE_EMAIL_DOMAIN;
  const targetEmail = 'g5-tsk008-learner-' + runId + '@' + FIXTURE_EMAIL_DOMAIN;
  const organizationPublicId = runId;
  const organizationSlug = 'g5-tsk008-' + runId;
  const tracked = {
    users: [],
    organizations: [],
    org_memberships: [],
    membership_roles: [],
  };

  const fixtureValues = await dbGateway.withTransaction(async (tx) => {
    const insertUser = async (email, displayName) => {
      const [result] = await tx.execute(
        "INSERT INTO users (public_id, email_normalized, email_display, display_name, status, email_verified_at) " +
          "VALUES (?, ?, ?, ?, 'active', UTC_TIMESTAMP(3))",
        [randomUUID(), email, email, displayName],
      );
      const userId = Number(result?.insertId);
      if (!Number.isSafeInteger(userId) || userId <= 0) {
        const error = new Error('fixture user insert did not return a valid ID');
        error.code = 'INVALID_TSK008_FIXTURE_INSERT_RESULT';
        throw error;
      }
      tracked.users.push(userId);
      return userId;
    };

    const actorUserId = await insertUser(actorEmail, 'Synthetic G5 Org Admin');
    const targetUserId = await insertUser(targetEmail, 'Synthetic G5 Learner');
    const [organizationResult] = await tx.execute(
      "INSERT INTO organizations " +
        "(public_id, slug, name, status, created_by_user_id, verified_by_user_id, verified_at) " +
        "VALUES (?, ?, ?, 'approved', ?, ?, UTC_TIMESTAMP(3))",
      [organizationPublicId, organizationSlug, 'Synthetic G5 ' + runId, actorUserId, actorUserId],
    );
    const organizationId = Number(organizationResult?.insertId);
    if (!Number.isSafeInteger(organizationId) || organizationId <= 0) {
      const error = new Error('fixture organization insert did not return a valid ID');
      error.code = 'INVALID_TSK008_FIXTURE_INSERT_RESULT';
      throw error;
    }
    tracked.organizations.push(organizationId);

    const insertMembership = async (userId) => {
      const [result] = await tx.execute(
        "INSERT INTO org_memberships " +
          "(user_id, organization_id, status, assigned_by_user_id) " +
          "VALUES (?, ?, 'active', ?)",
        [userId, organizationId, actorUserId],
      );
      const membershipId = Number(result?.insertId);
      if (!Number.isSafeInteger(membershipId) || membershipId <= 0) {
        const error = new Error('fixture membership insert did not return a valid ID');
        error.code = 'INVALID_TSK008_FIXTURE_INSERT_RESULT';
        throw error;
      }
      tracked.org_memberships.push(membershipId);
      return membershipId;
    };

    const actorMembershipId = await insertMembership(actorUserId);
    const targetMembershipId = await insertMembership(targetUserId);
    const insertRole = async (membershipId, roleCode) => {
      const [result] = await tx.execute(
        "INSERT INTO membership_roles " +
          "(org_membership_id, role_code, status, assigned_by_user_id) " +
          "VALUES (?, ?, 'active', ?)",
        [membershipId, roleCode, actorUserId],
      );
      const roleId = Number(result?.insertId);
      if (!Number.isSafeInteger(roleId) || roleId <= 0) {
        const error = new Error('fixture role insert did not return a valid ID');
        error.code = 'INVALID_TSK008_FIXTURE_INSERT_RESULT';
        throw error;
      }
      tracked.membership_roles.push(roleId);
    };
    await insertRole(actorMembershipId, 'org_admin');
    await insertRole(targetMembershipId, 'learner');

    const [actorRows] = await tx.execute(
      'SELECT CAST(token_version AS CHAR) AS tokenVersion FROM users WHERE id = ?',
      [actorUserId],
    );
    const actorTokenVersion = actorRows?.[0]?.tokenVersion;
    if (typeof actorTokenVersion !== 'string' || !/^\d+$/.test(actorTokenVersion)) {
      const error = new Error('fixture actor token version could not be verified');
      error.code = 'INVALID_TSK008_FIXTURE_INSERT_RESULT';
      throw error;
    }

    return { actorUserId, actorTokenVersion };
  });

  const fixture = {
    runId,
    actorUserId: fixtureValues.actorUserId,
    actorTokenVersion: fixtureValues.actorTokenVersion,
    organizationPublicId,
    targetEmail,
    trackedIdsByTable: freezeTrackedIds(tracked),
    expectedAffectedByTable: Object.freeze({
      membership_roles: 2,
      org_memberships: 2,
      organizations: 1,
      users: 2,
    }),
  };
  Object.defineProperty(fixture, FIXTURE_OWNER, { value: true });
  return Object.freeze(fixture);
}

/**
 * Removes only the exact IDs returned by createTsk008Fixtures, using the
 * existing child-first, allowlisted, transaction-scoped cleanup helper.
 */
export async function cleanupTsk008Fixtures({
  dbGateway,
  appEnv,
  nodeEnv,
  databaseName,
  fixture,
} = {}) {
  if (!fixture || fixture[FIXTURE_OWNER] !== true) {
    const error = new Error('cleanup requires fixture ownership returned by createTsk008Fixtures');
    error.code = 'UNOWNED_TSK008_FIXTURE';
    throw error;
  }
  return cleanupTrackedFixtures({
    dbGateway,
    appEnv,
    nodeEnv,
    databaseName,
    trackedIdsByTable: fixture.trackedIdsByTable,
    expectedAffectedByTable: fixture.expectedAffectedByTable,
  });
}
