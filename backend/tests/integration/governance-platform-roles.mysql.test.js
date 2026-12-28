/**
 * Adversarial tests for platform power against a real, disposable MySQL schema.
 * Real services, transactions, locks and constraints. Only the password check is replaced.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { parseEnv } from '../../src/config/env.js';
import { createDbGateway } from '../../src/db/gateway.js';
import { describeOperatorRequest, operatorApprove } from '../../src/cli/platform-operator.js';
import { createAccountLifecycleService } from '../../src/modules/identity/account-lifecycle.service.js';
import { createAuthRepository } from '../../src/modules/identity/auth.repository.js';
import { createAuditWriter } from '../../src/modules/trust-governance/audit-writer.js';
import { createAuthzTransactionCoordinator } from '../../src/modules/trust-governance/authz-tx.js';
import { evaluateAuthorization } from '../../src/modules/trust-governance/permission-policy.js';
import { createPlatformGovernanceService } from '../../src/modules/trust-governance/platform-governance.service.js';
import { createPlatformModeratorService } from '../../src/modules/trust-governance/platform-moderator.service.js';

const optedIn = process.env.LEARNLOOP_MYSQL_INTEGRATION === '1';

test('[GATED MYSQL INTEGRATION] platform roles need independent approvals', {
  skip: optedIn ? false : 'Requires explicit LEARNLOOP_MYSQL_INTEGRATION=1; default suite never connects to MySQL',
}, async (t) => {
  assert.equal(process.env.LEARNLOOP_MYSQL_INTEGRATION_CONFIRM, 'learnloop_test');
  const config = parseEnv(process.env);
  assert.equal(config.MYSQL_DATABASE, 'learnloop_test');
  assert.equal(config.MYSQL_HOST, '127.0.0.1');
  assert.ok(![3307, 3308].includes(config.MYSQL_PORT), 'never the maintainer or UAT databases');

  const db = createDbGateway({ config });
  t.after(() => db.close());
  const auditWriter = createAuditWriter();
  const coordinator = createAuthzTransactionCoordinator({ dbGateway: db, auditWriter, policyEvaluator: evaluateAuthorization });
  const stepUp = async ({ password }) => password === 'ok';
  const governance = createPlatformGovernanceService({ coordinator, verifyStepUp: stepUp });
  const moderators = createPlatformModeratorService({ coordinator, verifyStepUp: stepUp });
  const lifecycle = createAccountLifecycleService({ coordinator, verifyStepUp: stepUp });
  const q = async (sql, params = []) => (await db.withConnection((c) => c.execute(sql, params)))[0];

  const user = async (label, { status = 'active', verified = true } = {}) => {
    const publicId = randomUUID();
    const email = `d4-${label}-${publicId}@example.invalid`;
    const result = await q(
      `INSERT INTO users (public_id, email_normalized, email_display, display_name, status, email_verified_at)
       VALUES (?, ?, ?, ?, ?, ${verified ? 'UTC_TIMESTAMP(3)' : 'NULL'})`,
      [publicId, email, email, label, status],
    );
    return { id: result.insertId, publicId };
  };
  const seat = (who, role = 'platform_admin') => q("INSERT INTO platform_role_grants (user_id, role_code, status) VALUES (?, ?, 'active')", [who.id, role]);
  const auth = async (who) => ({ userId: who.id, tokenVersion: String((await q('SELECT CAST(token_version AS CHAR) v FROM users WHERE id = ?', [who.id]))[0].v) });
  const roles = async (who) => (await q("SELECT role_code FROM platform_role_grants WHERE user_id = ? AND status = 'active' ORDER BY role_code", [who.id])).map((r) => r.role_code);
  const statusOf = async (requestId) => (await q('SELECT status FROM platform_role_requests WHERE public_id = ?', [requestId]))[0].status;
  const decisionsOf = async (requestId) => q('SELECT a.approver_user_id AS approver, a.operator_ref AS operator, a.decision FROM platform_role_request_approvals a JOIN platform_role_requests r ON r.id = a.request_id WHERE r.public_id = ? ORDER BY a.id', [requestId]);
  const ask = async (who, target, { role = 'PLATFORM_ADMIN', action = 'grant' } = {}) => (await governance.createRequest({
    authContext: await auth(who), targetUserPublicId: target.publicId, roleCode: role, action, reason: 'governance test', evidenceRef: 'test-evidence', stepUpPassword: 'ok',
  })).data.requestId;
  const decide = async (who, requestId, decision = 'approve') => (await governance.decideRequest({ authContext: await auth(who), requestPublicId: requestId, decision, stepUpPassword: 'ok' })).data;
  const operator = (requestId) => db.withTransaction((tx) => operatorApprove(tx, { auditWriter, operatorRef: 'Operator One | TICKET-7', requestPublicId: requestId }));
  const refuses = (promise, code) => assert.rejects(promise, (error) => { assert.equal(error.code, code, `${error.code}: ${error.message}`); return true; });
  const lock = async (actor, target, status, extra = {}) => lifecycle.changeStatus({ authContext: await auth(actor), targetUserPublicId: target.publicId, status, reason: 'governance test', stepUpPassword: 'ok', ...extra });

  const askClose = async (actor, target) => (await lifecycle.requestClosure({ authContext: await auth(actor), targetUserPublicId: target.publicId, reason: 'governance test', stepUpPassword: 'ok' })).data.requestId;
  const decideClose = async (actor, id, decision = 'approve') => (await lifecycle.decideClosure({ authContext: await auth(actor), requestPublicId: id, decision, stepUpPassword: 'ok' })).data;

  // Start every scenario from a system whose only platform roles are the ones it seats.
  const reset = async () => {
    await q("UPDATE platform_role_grants SET status = 'revoked' WHERE status = 'active'");
    await q("UPDATE platform_role_requests SET status = 'cancelled' WHERE status = 'pending'");
  };
  const system = async (adminCount) => {
    await reset();
    const admins = [];
    for (let i = 0; i < adminCount; i += 1) { const admin = await user(`admin${i}`); await seat(admin); admins.push(admin); }
    return admins;
  };

  try {

    await t.test('bootstrap is refused once any Platform Admin row exists, whatever its status', async () => {
      const bootstrap = () => createAuthRepository({ dbGateway: db, auditWriter }).bootstrapInitialPlatformAdmin({
        publicId: randomUUID(), emailNormalized: `boot-${randomUUID()}@example.invalid`, emailDisplay: 'boot@example.invalid', displayName: 'Boot', passwordHash: 'x', reason: 'governance bootstrap check', requestId: randomUUID(), now: new Date(),
      });
      const revoked = await user('former');
      await q("INSERT INTO platform_role_grants (user_id, role_code, status) VALUES (?, 'platform_admin', 'revoked')", [revoked.id]);
      await refuses(bootstrap(), 'BOOTSTRAP_ALREADY_COMPLETED');
    });

    await t.test('1-3: the person who asks is never one of the two approvals', async () => {
      const [a, b] = await system(3);
      const target = await user('candidate');
      const id = await ask(a, target);
      await refuses(decide(a, id), 'RECUSAL_REQUIRED');
      const first = await decide(b, id);
      assert.deepEqual([first.status, first.approvalsReceived, first.approvalsRequired], ['pending', 1, 2]);
      assert.deepEqual(await roles(target), [], 'one approval gives nothing');
    });

    await t.test('2 and 8: two independent approvals, each recorded, give the role', async () => {
      const [a, b, c] = await system(3);
      const target = await user('candidate');
      const id = await ask(a, target);
      assert.equal((await decide(b, id)).status, 'pending');
      assert.equal((await decide(c, id)).status, 'approved');
      assert.deepEqual(await roles(target), ['platform_admin']);
      const rows = await decisionsOf(id);
      assert.deepEqual(rows.map((r) => [String(r.approver), r.decision]), [[String(b.id), 'approve'], [String(c.id), 'approve']]);
      const audits = await q("SELECT actor_user_id AS actor FROM audit_logs WHERE action_code = 'PLATFORM_ROLE_APPROVAL_RECORDED' AND target_ref = ? ORDER BY id", [id]);
      assert.deepEqual(audits.map((r) => String(r.actor)), [String(b.id), String(c.id)]);
    });

    await t.test('4: the person receiving the role cannot approve it', async () => {
      const [a, b] = await system(3);
      await refuses(decide(b, await ask(a, b, { action: 'revoke' })), 'RECUSAL_REQUIRED');
    });

    await t.test('5 and 27: one person cannot count twice', async () => {
      const [a, b] = await system(3);
      const id = await ask(a, await user('candidate'));
      await decide(b, id);
      await refuses(decide(b, id), 'ALREADY_DECIDED');
      assert.equal((await decisionsOf(id)).length, 1);
      assert.equal(await statusOf(id), 'pending');
    });

    await t.test('6 and 7: a conflicted or recused admin does not count', async () => {
      const [a, b, c, d] = await system(4);
      // b received their own admin role from a, so b does not decide about a.
      await q("UPDATE platform_role_grants SET granted_by_user_id = ? WHERE user_id = ? AND status = 'active'", [a.id, b.id]);
      const about = await ask(c, a, { action: 'revoke' });
      await refuses(decide(b, about), 'RECUSAL_REQUIRED');
      assert.equal((await decide(d, about)).status, 'approved');

      const [p, r, s, u] = await system(4);
      const id = await ask(p, await user('candidate'));
      assert.equal((await decide(r, id, 'recuse')).status, 'pending');
      await refuses(decide(r, id), 'ALREADY_DECIDED');
      await decide(s, id);
      assert.equal((await decide(u, id)).status, 'approved');
    });

    await t.test('exactly two admins: only the operator can appoint the third, then two admins approve', async () => {
      const [a, b] = await system(2);
      await refuses(ask(a, await user('mod'), { role: 'PLATFORM_MODERATOR' }), 'QUORUM_UNAVAILABLE');
      const third = await user('third');
      const id = await ask(a, third);
      await refuses(decide(a, id), 'RECUSAL_REQUIRED');
      await refuses(decide(b, id), 'OPERATOR_APPROVAL_REQUIRED');
      assert.deepEqual(await roles(third), []);
      const concerned = await db.withTransaction((tx) => describeOperatorRequest(tx, id));
      const [account] = await q('SELECT display_name AS name, email_display AS email FROM users WHERE id = ?', [third.id]);
      assert.deepEqual(concerned, { roleCode: 'platform_admin', action: 'grant', targetName: account.name, targetEmail: account.email });
      const done = await operator(id);
      assert.deepEqual([done.status, done.approvalsRequired], ['approved', 1]);
      assert.deepEqual(await roles(third), ['platform_admin']);
      // With three, the ordinary rule applies again: two other admins, and no operator.
      const fourth = await ask(a, await user('fourth'));
      await refuses(operator(fourth), 'PROVISIONING_NOT_APPLICABLE');
      assert.equal((await decide(b, fourth)).status, 'pending');
      assert.equal((await decide(third, fourth)).status, 'approved');
    });

    await t.test('the other of two admins can still reject the appointment', async () => {
      const [a, b] = await system(2);
      const target = await user('vetoed');
      const id = await ask(a, target);
      assert.equal((await decide(b, id, 'reject')).status, 'rejected');
      await refuses(operator(id), 'STATE_CONFLICT');
      assert.deepEqual(await roles(target), []);
    });

    await t.test('17: the operator command cannot act when admins can decide, or without a request', async () => {
      const [a] = await system(3);
      await refuses(operator(await ask(a, await user('candidate'))), 'PROVISIONING_NOT_APPLICABLE');
      await refuses(operator(randomUUID()), 'STATE_CONFLICT');
    });

    await t.test('9 and 15: locking the other admin opens a numbered incident and no shortcut', async () => {
      const [a, b] = await system(2);
      const { data } = await lock(a, b, 'suspended', { externalRef: 'HD-1' });
      assert.match(data.incidentCode, /^SC-\d{8}-/u);
      const friend = await user('friend');
      await refuses(ask(a, friend, { role: 'PLATFORM_MODERATOR' }), 'QUORUM_UNAVAILABLE');
      await refuses(moderators.grantModerator({ authContext: await auth(a), targetUserPublicId: friend.publicId, roleCode: 'PLATFORM_MODERATOR', reason: 'x', stepUpPassword: 'ok' }), 'APPROVAL_REQUIRED');
      const second = await ask(a, friend);
      await refuses(decide(a, second), 'RECUSAL_REQUIRED');
      assert.deepEqual(await roles(friend), []);
      const [incident] = await q('SELECT public_id, incident_ref, external_ref, reviewed_at FROM account_security_incidents WHERE user_id = ?', [b.id]);
      assert.deepEqual([incident.incident_ref, incident.external_ref, incident.reviewed_at], [data.incidentCode, 'HD-1', null]);
      await refuses(governance.reviewIncident({ authContext: await auth(a), incidentPublicId: incident.public_id, note: 'self review', stepUpPassword: 'ok' }), 'RECUSAL_REQUIRED');
    });

    await t.test('10 and 11: one admin cannot revoke the other alone', async () => {
      const [a, b] = await system(2);
      await refuses(ask(a, b, { action: 'revoke' }), 'QUORUM_UNAVAILABLE');
      assert.deepEqual(await roles(b), ['platform_admin']);
      await refuses(askClose(a, b), 'PLATFORM_ROLE_MUST_BE_REVOKED');
      await refuses(lifecycle.selfDelete({ authContext: await auth(b), confirmation: true, currentPassword: 'ok' }), 'PLATFORM_ROLE_MUST_BE_REVOKED');
    });

    await t.test('12 and 13: resigning from two to one is allowed, then nothing can be given alone', async () => {
      const [a, b] = await system(2);
      const id = await ask(b, b, { action: 'resign' });
      await refuses(decide(b, id), 'RECUSAL_REQUIRED');
      assert.equal((await decide(a, id)).status, 'approved');
      assert.deepEqual(await roles(b), []);
      await refuses(ask(a, await user('candidate'), { role: 'PLATFORM_MODERATOR' }), 'QUORUM_UNAVAILABLE');
      await refuses(ask(a, a, { action: 'resign' }), 'LAST_PLATFORM_ADMIN_PROTECTED');
    });

    await t.test('14 and 16: with one admin, only the operator can restore a second one', async () => {
      const [a] = await system(1);
      const target = await user('second');
      const id = await ask(a, target);
      await refuses(decide(a, id), 'RECUSAL_REQUIRED');
      assert.deepEqual(await roles(target), []);
      const done = await operator(id);
      assert.deepEqual([done.status, done.approvalsRequired], ['approved', 1]);
      assert.deepEqual(await roles(target), ['platform_admin']);
      const [row] = await q('SELECT operator_ref, decided_by_user_id FROM platform_role_requests WHERE public_id = ?', [id]);
      assert.deepEqual([row.operator_ref, row.decided_by_user_id], ['Operator One | TICKET-7', null]);
    });

    await t.test('pausing a role is gone: an old request can only be rejected', async () => {
      const [a, b, c] = await system(3);
      await refuses(ask(a, c, { action: 'suspend' }), 'VALIDATION_ERROR');
      const old = await ask(a, c, { action: 'revoke' });
      await q("UPDATE platform_role_requests SET action = 'suspend' WHERE public_id = ?", [old]);
      const { requests } = await governance.overview({ authContext: await auth(b) });
      assert.deepEqual(requests.filter((one) => one.requestId === old).map((one) => [one.action, one.blocked]), [['suspend', true]]);
      await assert.rejects(decide(b, old));
      assert.deepEqual(await roles(c), ['platform_admin']);
      assert.equal((await decide(b, old, 'reject')).status, 'rejected');
    });

    await t.test('closing an account takes two admins, and everything is checked again at the end', async () => {
      const [a, b, c] = await system(3);
      const target = await user('leaver');
      const id = await askClose(a, target);
      await refuses(askClose(b, target), 'CLOSURE_ALREADY_REQUESTED');
      await refuses(decideClose(a, id), 'RECUSAL_REQUIRED');
      await refuses(decideClose(b, id, 'cancel'), 'RECUSAL_REQUIRED');
      const { closureRequests } = await governance.overview({ authContext: await auth(b) });
      assert.deepEqual(closureRequests.filter((one) => one.requestId === id).map((one) => [one.mine, one.canDecide, one.requesterLeft]), [[false, true, false]]);
      assert.equal((await decideClose(b, id, 'reject')).status, 'rejected');

      const again = await askClose(a, target);
      await seat(target);
      await refuses(decideClose(b, again), 'PLATFORM_ROLE_MUST_BE_REVOKED');
      await q("UPDATE platform_role_grants SET status = 'revoked' WHERE user_id = ?", [target.id]);
      await lock(b, a, 'suspended');
      await refuses(decideClose(c, again), 'REQUESTER_NOT_ADMIN');
      await lock(b, a, 'active');
      const together = await Promise.all([decideClose(b, again), decideClose(c, again)].map((p) => p.then((r) => r.status, (error) => error.code)));
      assert.equal(together.filter((one) => one === 'approved').length, 1, together.join());
      assert.equal((await q('SELECT status FROM users WHERE id = ?', [target.id]))[0].status, 'disabled_pseudonymized');

      const late = await user('late');
      const expired = await askClose(a, late);
      await q('UPDATE account_closure_requests SET expires_at = UTC_TIMESTAMP(3) - INTERVAL 1 DAY WHERE public_id = ?', [expired]);
      await refuses(decideClose(b, expired), 'STATE_CONFLICT');
      const fresh = await askClose(b, late);
      await lifecycle.selfDelete({ authContext: await auth(late), confirmation: true, currentPassword: 'ok' });
      const states = await q('SELECT public_id, status FROM account_closure_requests WHERE target_user_id = ? ORDER BY id', [late.id]);
      assert.deepEqual(states.map((row) => row.status), ['cancelled', 'cancelled'], 'closing it yourself ends the waiting request');
      assert.ok(fresh);

      const [only] = await system(1);
      await refuses(askClose(only, await user('nobody')), 'QUORUM_UNAVAILABLE');
    });

    await t.test('a revoked role stops working and needs two approvals to come back', async () => {
      const [a, b, c, d] = await system(4);
      const before = await auth(c);
      assert.equal((await decide(b, await ask(a, c, { action: 'revoke' }))).status, 'approved');
      await refuses(governance.overview({ authContext: before }), 'TOKEN_VERSION_STALE');
      await refuses(governance.overview({ authContext: await auth(c) }), 'FORBIDDEN');
      const back = await ask(a, c);
      assert.equal((await decide(b, back)).status, 'pending');
      await refuses(operator(back), 'PROVISIONING_NOT_APPLICABLE');
      assert.equal((await decide(d, back)).status, 'approved');
      assert.deepEqual(await roles(c), ['platform_admin']);
    });

    await t.test('18: two appointment requests are decided independently', async () => {
      const [a, b, c] = await system(3);
      const [x, y] = [await user('x'), await user('y')];
      const [first, second] = await Promise.all([ask(a, x), ask(b, y)]);
      await decide(b, first);
      await decide(a, second);
      await Promise.all([decide(c, first), decide(c, second)].map((p) => p.catch((error) => error)));
      assert.deepEqual(await roles(x), ['platform_admin']);
      assert.deepEqual(await roles(y), ['platform_admin']);
    });

    await t.test('two approvals arriving together both count and the role is given once', async () => {
      for (let round = 0; round < 5; round += 1) {
        const [a, b, c] = await system(3);
        const target = await user('together');
        const id = await ask(a, target);
        const results = await Promise.all([decide(b, id), decide(c, id)]);
        assert.deepEqual(results.map((r) => r.status).sort(), ['approved', 'pending']);
        assert.deepEqual(await roles(target), ['platform_admin']);
        assert.equal((await decisionsOf(id)).length, 2);
      }
    });

    await t.test('19 and 20: approval racing a removal leaves a consistent system with an admin', async () => {
      for (let round = 0; round < 5; round += 1) {
        const [a, b, c] = await system(3);
        const target = await user('racer');
        const appoint = await ask(a, target);
        await decide(b, appoint);
        const remove = await ask(a, c, { action: 'revoke' });
        await Promise.all([decide(c, appoint), decide(b, remove)].map((p) => p.catch((error) => error)));
        const granted = (await roles(target)).length === 1;
        assert.equal(granted, (await statusOf(appoint)) === 'approved');
        if (granted) assert.equal((await decisionsOf(appoint)).length, 2);
        const [{ admins }] = await q("SELECT COUNT(*) AS admins FROM platform_role_grants WHERE role_code = 'platform_admin' AND status = 'active'");
        assert.ok(Number(admins) >= 1);
      }
      // Two admins removing each other at once: one of them always stays.
      const [a, b, c] = await system(3);
      const [ofB, ofA] = [await ask(a, b, { action: 'revoke' }), await ask(b, a, { action: 'revoke' })];
      await Promise.all([decide(c, ofB), decide(c, ofA)].map((p) => p.catch((error) => error)));
      assert.ok((await roles(c)).includes('platform_admin'));
    });

    await t.test('21-24: an approval stops counting when its author is no longer a valid admin', async () => {
      const changes = {
        inactive: (who) => q("UPDATE users SET status = 'suspended' WHERE id = ?", [who.id]),
        unverified: (who) => q('UPDATE users SET email_verified_at = NULL WHERE id = ?', [who.id]),
        'grant revoked': (who) => q("UPDATE platform_role_grants SET status = 'revoked' WHERE user_id = ? AND status = 'active'", [who.id]),
      };
      for (const [label, change] of Object.entries(changes)) {
        const [a, b, c, d] = await system(4);
        const target = await user(`stale-${label.replace(' ', '-')}`);
        const id = await ask(a, target);
        await decide(b, id);
        await change(b);
        const next = await decide(c, id);
        assert.deepEqual([next.status, next.approvalsReceived], ['pending', 1], label);
        assert.deepEqual(await roles(target), [], label);
        assert.equal((await decide(d, id)).status, 'approved', label);
      }
      const [a, b] = await system(4);
      await refuses(ask(a, await user('asleep', { status: 'suspended' })), 'RESOURCE_NOT_FOUND');
      await refuses(ask(a, await user('unproven', { verified: false })), 'RESOURCE_NOT_FOUND');
      await q('UPDATE users SET email_verified_at = NULL WHERE id = ?', [b.id]);
      await refuses(decide(b, await ask(a, await user('candidate'))), 'RECUSAL_REQUIRED');
    });

    await t.test('25 and 26: a failing last step rolls the approval back', async () => {
      const [a, b, c] = await system(3);
      const target = await user('rollback');
      const id = await ask(a, target);
      await decide(b, id);
      // The account becomes a moderator in between: inconsistent with becoming an admin.
      await seat(target, 'platform_moderator');
      await refuses(decide(c, id), 'PLATFORM_ROLE_CONFLICT');
      assert.equal(await statusOf(id), 'pending');
      assert.equal((await decisionsOf(id)).length, 1, 'the second approval was not kept');
      assert.deepEqual(await roles(target), ['platform_moderator']);
    });

    await t.test('the database itself refuses a self grant and two approvals from one person', async () => {
      const [a] = await system(1);
      await assert.rejects(q(
        "INSERT INTO platform_role_requests (public_id, target_user_id, role_code, action, status, requested_by_user_id, reason, evidence_ref, requested_at, expires_at) VALUES (?, ?, 'platform_admin', 'grant', 'pending', ?, 'x', 'x', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))",
        [randomUUID(), a.id, a.id],
      ), /chk_prr_self/);
      const [used] = await q('SELECT request_id, approver_user_id FROM platform_role_request_approvals WHERE approver_user_id IS NOT NULL LIMIT 1');
      await assert.rejects(q("INSERT INTO platform_role_request_approvals (request_id, approver_user_id, decision, decided_at) VALUES (?, ?, 'approve', UTC_TIMESTAMP(3))", [used.request_id, used.approver_user_id]), /uq_prra_person/);
    });
  } finally {
    await reset().catch(() => {});
  }
});
