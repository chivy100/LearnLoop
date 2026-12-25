import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { parseEnv } from '../../src/config/env.js';
import { createDbGateway } from '../../src/db/gateway.js';
import { createAuthzTransactionCoordinator } from '../../src/modules/trust-governance/authz-tx.js';
import { createOrgAssignmentService } from '../../src/modules/trust-governance/org-assignment.service.js';
import { createAuditWriter } from '../../src/modules/trust-governance/audit-writer.js';
import { evaluateAuthorization } from '../../src/modules/trust-governance/permission-policy.js';
import { cleanupTsk008Fixtures, createTsk008Fixtures } from '../helpers/mysql-fixtures.js';

const optedIn = process.env.LEARNLOOP_MYSQL_INTEGRATION === '1';

test('[GATED MYSQL INTEGRATION] L3 duplicate assignment uses separate connections and preserves state', {
  skip: optedIn ? false : 'Requires explicit LEARNLOOP_MYSQL_INTEGRATION=1; default suite never connects to MySQL',
}, async (t) => {
  assert.equal(process.env.LEARNLOOP_MYSQL_INTEGRATION_CONFIRM, 'learnloop_test', 'explicit test-schema confirmation is required');
  assert.equal(process.env.NODE_ENV, 'test');
  assert.equal(process.env.APP_ENV, 'test');

  const config = parseEnv(process.env);
  assert.equal(config.MYSQL_DATABASE, 'learnloop_test');
  assert.equal(config.MYSQL_USER.toLowerCase(), 'learnloop_app', 'integration DML must use the runtime app identity');
  assert.equal(config.MYSQL_HOST, '127.0.0.1', 'integration test is restricted to the approved local TCP endpoint');
  assert.notEqual(config.MYSQL_PORT, 3308, 'integration tests must never target UAT');
  assert.ok(config.MYSQL_TLS_SERVER_NAME, 'strict TLS identity is required');
  assert.ok(config.MYSQL_SSL_CA, 'strict TLS CA path is required');

  const gateway = createDbGateway({ config });
  let fixture;
  try {
    fixture = await createTsk008Fixtures({
      dbGateway: gateway,
      appEnv: config.APP_ENV,
      nodeEnv: config.NODE_ENV,
      databaseName: config.MYSQL_DATABASE,
    });
    t.diagnostic('Synthetic fixture run ID: ' + fixture.runId);

    const identity = await gateway.withConnection(async (conn) => {
      const [rows] = await conn.query('SELECT DATABASE() AS databaseName, CURRENT_USER() AS currentUser');
      return rows[0];
    });
    assert.equal(identity.databaseName, 'learnloop_test');
    assert.equal(String(identity.currentUser).toLowerCase(), 'learnloop_app@localhost');

    const connectionIds = new Set();
    let readyCount = 0;
    let releaseBoth;
    const bothAcquired = new Promise((resolve) => { releaseBoth = resolve; });
    const holdTwoConnections = async () => gateway.withConnection(async (conn) => {
      const [rows] = await conn.query('SELECT CONNECTION_ID() AS connectionId');
      connectionIds.add(String(rows[0].connectionId));
      readyCount += 1;
      if (readyCount === 2) releaseBoth();
      await bothAcquired;
    });
    await Promise.all([holdTwoConnections(), holdTwoConnections()]);
    assert.equal(connectionIds.size, 2, 'pool must provide two distinct MySQL sessions for this concurrency check');

    const coordinator = createAuthzTransactionCoordinator({
      dbGateway: gateway,
      auditWriter: createAuditWriter(),
      policyEvaluator: evaluateAuthorization,
    });
    const service = createOrgAssignmentService({ dbGateway: gateway, coordinator });
    const authContext = { userId: fixture.actorUserId, tokenVersion: fixture.actorTokenVersion };
    const organizationPublicId = fixture.organizationPublicId;
    const targetEmail = fixture.targetEmail;
    const authz = await service.authorizeOrgAdminForDirectAssignment({ authContext, organizationPublicId });

    const requestIds = [randomUUID(), randomUUID()];
    const before = await gateway.withConnection(async (conn) => {
      const [targetRows] = await conn.execute(
        `SELECT u.id AS targetUserId, om.id AS membershipId, om.status AS membershipStatus,
                CAST(om.permission_version AS CHAR) AS permissionVersion
         FROM users u
         INNER JOIN org_memberships om ON om.user_id = u.id AND om.organization_id = ?
         WHERE u.email_normalized = ? AND u.status = 'active' AND u.email_verified_at IS NOT NULL`,
        [authz.organizationId, targetEmail.trim().toLowerCase()],
      );
      assert.equal(targetRows.length, 1, 'fixture must be an existing active organization member');
      const [roleRows] = await conn.execute(
        "SELECT id, status FROM membership_roles WHERE org_membership_id = ? AND role_code = 'learner'",
        [targetRows[0].membershipId],
      );
      assert.equal(roleRows.length, 1);
      assert.equal(roleRows[0].status, 'active');
      const [auditRows] = await conn.execute(
        'SELECT COUNT(*) AS auditCount FROM audit_logs WHERE request_id IN (?, ?)',
        requestIds,
      );
      return { target: targetRows[0], role: roleRows[0], auditCount: Number(auditRows[0].auditCount) };
    });

    const requests = requestIds.map((requestId) => service.assignMember({
      authContext,
      organizationPublicId,
      payload: {
        email: targetEmail,
        roles: ['LEARNER'],
        reason: 'Gated synthetic duplicate-assignment lock verification.',
      },
      requestId,
    }));
    const results = await Promise.allSettled(requests);
    for (const result of results) {
      assert.equal(result.status, 'rejected');
      assert.equal(result.reason?.code, 'DUPLICATE_MEMBERSHIP');
    }

    const after = await gateway.withConnection(async (conn) => {
      const [membershipRows] = await conn.execute(
        `SELECT id AS membershipId, status AS membershipStatus,
                CAST(permission_version AS CHAR) AS permissionVersion
         FROM org_memberships WHERE id = ? AND organization_id = ?`,
        [before.target.membershipId, authz.organizationId],
      );
      const [roleRows] = await conn.execute(
        "SELECT id, status FROM membership_roles WHERE org_membership_id = ? AND role_code = 'learner'",
        [before.target.membershipId],
      );
      const [auditRows] = await conn.execute(
        'SELECT COUNT(*) AS auditCount FROM audit_logs WHERE request_id IN (?, ?)',
        requestIds,
      );
      return { membership: membershipRows[0], roles: roleRows, auditCount: Number(auditRows[0].auditCount) };
    });
    assert.equal(after.membership.membershipStatus, before.target.membershipStatus);
    assert.equal(after.membership.permissionVersion, before.target.permissionVersion);
    assert.equal(after.roles.length, 1);
    assert.equal(after.roles[0].id, before.role.id);
    assert.equal(after.roles[0].status, before.role.status);
    assert.equal(before.auditCount, 0, 'request IDs must be unique before the test');
    assert.equal(after.auditCount, before.auditCount, 'rejected duplicate assignments must not add success audit rows');
  } finally {
    try {
      if (fixture) {
        await cleanupTsk008Fixtures({
          dbGateway: gateway,
          appEnv: config.APP_ENV,
          nodeEnv: config.NODE_ENV,
          databaseName: config.MYSQL_DATABASE,
          fixture,
        });
      }
    } finally {
      await gateway.close();
    }
  }
});
