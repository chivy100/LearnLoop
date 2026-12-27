import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { parseEnv } from '../../src/config/env.js';
import { createDbGateway } from '../../src/db/gateway.js';
import { createAuditWriter } from '../../src/modules/trust-governance/audit-writer.js';
import { createAuthzTransactionCoordinator } from '../../src/modules/trust-governance/authz-tx.js';
import { evaluateAuthorization } from '../../src/modules/trust-governance/permission-policy.js';
import { createOrgAssignmentService } from '../../src/modules/trust-governance/org-assignment.service.js';
import { createAccountLifecycleService } from '../../src/modules/identity/account-lifecycle.service.js';
import { createAuthRepository } from '../../src/modules/identity/auth.repository.js';
import { createAuthService } from '../../src/modules/identity/auth.service.js';
import { createMailDispatcher } from '../../src/modules/identity/mail-dispatcher.js';
import { createMailOutboxRepository } from '../../src/modules/identity/mail-outbox.repository.js';
import { generateOpaqueRefreshToken, hashOpaqueTokenSha256 } from '../../src/shared/security/opaque-token.js';
import { AppError } from '../../src/shared/errors/app-error.js';

const optedIn = process.env.LEARNLOOP_MYSQL_INTEGRATION === '1';

test('[GATED MYSQL INTEGRATION] race & token revocation', {
  skip: optedIn ? false : 'Requires explicit LEARNLOOP_MYSQL_INTEGRATION=1; default suite never connects to MySQL',
}, async (t) => {
  assert.equal(process.env.LEARNLOOP_MYSQL_INTEGRATION_CONFIRM, 'learnloop_test');
  const config = parseEnv(process.env);
  assert.equal(config.MYSQL_DATABASE, 'learnloop_test');
  assert.equal(config.MYSQL_USER.toLowerCase(), 'learnloop_app');
  assert.ok(![3307, 3308].includes(config.MYSQL_PORT));

  const gatewayA = createDbGateway({ config });
  const gatewayB = createDbGateway({ config });
  t.after(async () => {
    await Promise.allSettled([gatewayA.close(), gatewayB.close()]);
  });

  const makeServices = (gateway) => {
    const auditWriter = createAuditWriter();
    const coordinator = createAuthzTransactionCoordinator({
      dbGateway: gateway,
      auditWriter,
      policyEvaluator: evaluateAuthorization,
      accountClosureParticipants: [],
    });
    return {
      orgService: createOrgAssignmentService({ dbGateway: gateway, coordinator }),
      lifecycleService: createAccountLifecycleService({ coordinator, verifyStepUp: async () => true }),
      authService: createAuthService({
        authRepository: createAuthRepository({ dbGateway: gateway, auditWriter }),
        jwtService: {},
        mailer: {},
        config: {
          APP_BASE_URL: 'http://localhost:5173',
          EMAIL_VERIFY_TTL_MINUTES: 60,
          PASSWORD_RESET_TTL_MINUTES: 30,
          REFRESH_IDLE_TTL_SECONDS: 3600,
          REFRESH_ABSOLUTE_TTL_SECONDS: 86400,
        },
      }),
    };
  };

  const exec = (gateway, sql, params = []) => gateway.withConnection((conn) => conn.execute(sql, params));

  const insertUser = async (label, { verified = true } = {}) => {
    const publicId = randomUUID();
    const email = `b1-${label}-${publicId}@example.invalid`;
    const [res] = await exec(
      gatewayA,
      `INSERT INTO users (public_id, email_normalized, email_display, display_name, status, email_verified_at, token_version, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'active', ${verified ? 'UTC_TIMESTAMP(3)' : 'NULL'}, 1, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
      [publicId, email, email, `Hardening ${label}`],
    );
    return { id: String(res.insertId), publicId, email };
  };

  const grantPlatformAdmin = async (userId) => {
    await exec(
      gatewayA,
      "INSERT INTO platform_role_grants (user_id, role_code, status, granted_at, created_at, updated_at) VALUES (?, 'platform_admin', 'active', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))",
      [userId],
    );
  };

  const createOrgWithAdmins = async (creatorId, adminIds) => {
    const publicId = randomUUID();
    const [orgRes] = await exec(
      gatewayA,
      "INSERT INTO organizations (public_id, slug, name, status, created_by_user_id, verified_by_user_id, verified_at, created_at, updated_at) VALUES (?, ?, 'B1 Race Org', 'approved', ?, ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))",
      [publicId, `b1-org-${publicId}`, creatorId, creatorId],
    );
    const orgId = String(orgRes.insertId);
    for (const adminId of adminIds) {
      const [memRes] = await exec(
        gatewayA,
        "INSERT INTO org_memberships (user_id, organization_id, status, permission_version, assigned_by_user_id, created_at, updated_at) VALUES (?, ?, 'active', 1, ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))",
        [adminId, orgId, creatorId],
      );
      await exec(
        gatewayA,
        "INSERT INTO membership_roles (org_membership_id, role_code, status, assigned_by_user_id, created_at, updated_at) VALUES (?, 'org_admin', 'active', ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))",
        [memRes.insertId, creatorId],
      );
    }
    return { orgId, publicId };
  };

  await t.test('two-connection race: leaveOrganization vs account suspend never leaves 0 active+verified Org Admins', async () => {
    const platformAdmin = await insertUser('pa');
    await grantPlatformAdmin(platformAdmin.id);
    const svcA = makeServices(gatewayA);
    const svcB = makeServices(gatewayB);

    for (let round = 0; round < 3; round += 1) {
      const admin1 = await insertUser(`admin1-r${round}`);
      const admin2 = await insertUser(`admin2-r${round}`);
      const org = await createOrgWithAdmins(platformAdmin.id, [admin1.id, admin2.id]);

      // Confirm separate physical MySQL sessions across the two pools.
      const [[idA], [idB]] = await Promise.all([
        exec(gatewayA, 'SELECT CONNECTION_ID() AS cid'),
        exec(gatewayB, 'SELECT CONNECTION_ID() AS cid'),
      ]);
      assert.notEqual(String(idA[0].cid), String(idB[0].cid), 'must use distinct MySQL connections');

      const [leaveResult, suspendResult] = await Promise.allSettled([
        svcA.orgService.leaveOrganization({
          authContext: { userId: admin1.id, tokenVersion: '1' },
          organizationPublicId: org.publicId,
          payload: { reason: 'Leaving org during concurrency test' },
          requestId: randomUUID(),
        }),
        svcB.lifecycleService.changeStatus({
          authContext: { userId: platformAdmin.id, tokenVersion: '1' },
          targetUserPublicId: admin2.publicId,
          status: 'suspended',
          reason: 'Suspending second admin during concurrency test',
          stepUpPassword: 'unused-mocked-step-up',
          requestId: randomUUID(),
        }),
      ]);

      const fulfilled = [leaveResult, suspendResult].filter((r) => r.status === 'fulfilled').length;
      const rejected = [leaveResult, suspendResult].filter((r) => r.status === 'rejected');
      assert.equal(fulfilled, 1, `round ${round}: exactly one mutation must succeed, got leave=${leaveResult.status}, suspend=${suspendResult.status}`);
      assert.equal(rejected.length, 1);
      assert.equal(rejected[0].reason?.code, 'LAST_ORG_ADMIN_PROTECTED', `unexpected rejection: ${rejected[0].reason?.code} ${rejected[0].reason?.message}`);

      const [remainingRows] = await exec(
        gatewayA,
        `SELECT COUNT(DISTINCT om.user_id) AS cnt
         FROM org_memberships om
         JOIN membership_roles mr ON mr.org_membership_id = om.id AND mr.status = 'active' AND mr.role_code = 'org_admin'
         JOIN users u ON u.id = om.user_id
         WHERE om.organization_id = ? AND om.status = 'active' AND u.status = 'active' AND u.email_verified_at IS NOT NULL`,
        [org.orgId],
      );
      assert.equal(Number(remainingRows[0].cnt), 1, `round ${round}: org must retain exactly 1 active+verified Org Admin`);
    }
  });

  await t.test('live MySQL: suspend revokes user_security_tokens and confirmPasswordReset returns uniform 401 INVALID_RESET_TOKEN', async () => {
    const platformAdmin = await insertUser('pa-audit011');
    await grantPlatformAdmin(platformAdmin.id);
    const victim = await insertUser('victim-audit011');
    const rawToken = generateOpaqueRefreshToken();
    const tokenHash = hashOpaqueTokenSha256(rawToken);
    await exec(
      gatewayA,
      `INSERT INTO user_security_tokens (user_id, token_purpose, token_hash, expires_at, created_at)
       VALUES (?, 'password_reset', ?, DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 30 MINUTE), UTC_TIMESTAMP(3))`,
      [victim.id, tokenHash],
    );

    const { lifecycleService, authService } = makeServices(gatewayA);
    await lifecycleService.changeStatus({
      authContext: { userId: platformAdmin.id, tokenVersion: '1' },
      targetUserPublicId: victim.publicId,
      status: 'suspended',
      reason: 'Compromised account reset check',
      stepUpPassword: 'unused-mocked-step-up',
      requestId: randomUUID(),
    });

    const [tokenRows] = await exec(
      gatewayA,
      'SELECT revoked_at, consumed_at FROM user_security_tokens WHERE token_hash = ? LIMIT 1',
      [tokenHash],
    );
    assert.equal(tokenRows.length, 1);
    assert.ok(tokenRows[0].revoked_at !== null, 'password reset token must be revoked on suspension');
    assert.equal(tokenRows[0].consumed_at, null);

    await assert.rejects(
      authService.confirmPasswordReset({
        payload: { token: rawToken, newPassword: 'ValidNewPassword!2026' },
        requestId: randomUUID(),
      }),
      (err) => err instanceof AppError && err.statusCode === 401 && err.code === 'INVALID_RESET_TOKEN',
    );
  });

  for (const mode of ['immediate', 'queued']) {
    await t.test(`a stranger who registers someone else's address first never gets the account (${mode} mail)`, async () => {
      const auditWriter = createAuditWriter();
      const authRepository = createAuthRepository({ dbGateway: gatewayA, auditWriter });
      const inbox = [];
      const mailer = {
        mode: 'test',
        sendVerificationEmail: async (mail) => { inbox.push({ kind: 'verify', to: mail.toEmail, token: mail.oneTimeToken }); },
        sendPasswordResetEmail: async (mail) => { inbox.push({ kind: 'reset', to: mail.toEmail, token: mail.oneTimeToken }); },
      };
      // A moving clock steps over the pause between two messages of the same kind.
      let offset = 0;
      const now = () => new Date(Date.now() + offset);
      const outbox = mode === 'queued' ? createMailOutboxRepository({ dbGateway: gatewayA, auditWriter }) : null;
      const dispatcher = outbox ? createMailDispatcher({ outbox, authRepository, mailer, now }) : null;
      const auth = createAuthService({ config: {}, jwtService: {}, mailer, authRepository, outbox, dispatcher, now });
      const settle = async () => { await dispatcher?.kick(); offset += 61_000; };
      const email = `b1-takeover-${mode}-${randomUUID()}@example.invalid`;
      const mine = (kind) => inbox.filter((mail) => mail.to === email && mail.kind === kind);

      const first = await auth.register({ payload: { email, password: 'Stranger-Chosen-Secret-1', displayName: 'Stranger' }, requestId: randomUUID() });
      await settle();
      assert.equal(mine('verify').length, 1);

      const second = await auth.register({ payload: { email, password: 'Owner-Typed-Secret-22', displayName: 'Owner' }, requestId: randomUUID() });
      assert.deepEqual(Object.keys(second).sort(), Object.keys(first).sort());
      assert.equal(second.verificationEmail, first.verificationEmail);
      await settle();
      assert.equal(mine('reset').length, 1);

      // Neither the first link nor a requested new one can activate the stranger's password.
      await assert.rejects(auth.verifyEmail({ payload: { token: mine('verify')[0].token }, requestId: randomUUID() }), { code: 'TOKEN_INVALID_OR_EXPIRED' });
      await auth.resendEmailVerification({ payload: { email }, requestId: randomUUID() });
      await settle();
      assert.equal(mine('verify').length, 1, 'no further verification link is sent');
      assert.equal(mine('reset').length, 2, 'the owner gets a set-password link instead');
      await assert.rejects(auth.login({ payload: { email, password: 'Stranger-Chosen-Secret-1' }, requestId: randomUUID() }), { code: 'INVALID_CREDENTIALS' });

      await auth.confirmPasswordReset({ payload: { token: mine('reset')[1].token, newPassword: 'Owner-Final-Secret-333' }, requestId: randomUUID() });
      const [[account]] = await exec(gatewayA, 'SELECT u.status, u.email_verified_at, c.hash_algorithm FROM users u JOIN credentials c ON c.user_id = u.id WHERE u.email_normalized = ?', [email]);
      assert.equal(account.status, 'active');
      assert.ok(account.email_verified_at);
      assert.equal(account.hash_algorithm, 'argon2id');
      await assert.rejects(auth.login({ payload: { email, password: 'Stranger-Chosen-Secret-1' }, requestId: randomUUID() }), { code: 'INVALID_CREDENTIALS' });
    });
  }
});
