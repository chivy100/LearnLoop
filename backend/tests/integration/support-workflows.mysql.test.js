import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { parseEnv } from '../../src/config/env.js';
import { createDbGateway } from '../../src/db/gateway.js';
import { createAuditWriter } from '../../src/modules/trust-governance/audit-writer.js';
import { createAuthzTransactionCoordinator } from '../../src/modules/trust-governance/authz-tx.js';
import { evaluateAuthorization } from '../../src/modules/trust-governance/permission-policy.js';
import { createSupportCaseService, createSenderFeedbackCaseService } from '../../src/modules/support/support-case.service.js';
import { createSenderRefFactory } from '../../src/modules/support/sender-ref.js';
import { AppError } from '../../src/shared/errors/app-error.js';

const optedIn = process.env.LEARNLOOP_MYSQL_INTEGRATION === '1';

test('[GATED MYSQL INTEGRATION] Support workflows: withdrawal race & org_admin reassignment', {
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

  const senderRef = createSenderRefFactory('s'.repeat(43));
  const exec = (gw, sql, params = []) => gw.withConnection((conn) => conn.execute(sql, params));

  const makeServices = (gw) => {
    const coordinator = createAuthzTransactionCoordinator({
      dbGateway: gw,
      auditWriter: createAuditWriter(),
      policyEvaluator: evaluateAuthorization,
      accountClosureParticipants: [],
    });
    return {
      handlerService: createSupportCaseService({ coordinator, senderRef }),
      senderService: createSenderFeedbackCaseService({ coordinator, senderRef }),
    };
  };

  const insertUser = async (label, { verified = true, status = 'active' } = {}) => {
    const publicId = randomUUID();
    const email = `support-${label}-${publicId}@example.invalid`;
    const [res] = await exec(
      gatewayA,
      `INSERT INTO users (public_id, email_normalized, email_display, display_name, status, email_verified_at, token_version, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ${verified ? 'UTC_TIMESTAMP(3)' : 'NULL'}, 1, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
      [publicId, email, email, `Support ${label}`, status],
    );
    return { id: String(res.insertId), publicId, email };
  };

  const createOrg = async (creatorId, label = 'org') => {
    const publicId = randomUUID();
    const [res] = await exec(
      gatewayA,
      "INSERT INTO organizations (public_id, slug, name, status, created_by_user_id, verified_by_user_id, verified_at, created_at, updated_at) VALUES (?, ?, ?, 'approved', ?, ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))",
      [publicId, `support-${label}-${publicId}`, `Support ${label}`, creatorId, creatorId],
    );
    return { id: String(res.insertId), publicId };
  };

  const addMember = async (orgId, userId, roleCode, creatorId) => {
    const [mem] = await exec(
      gatewayA,
      "INSERT INTO org_memberships (user_id, organization_id, status, permission_version, assigned_by_user_id, created_at, updated_at) VALUES (?, ?, 'active', 1, ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))",
      [userId, orgId, creatorId],
    );
    await exec(
      gatewayA,
      "INSERT INTO membership_roles (org_membership_id, role_code, status, assigned_by_user_id, created_at, updated_at) VALUES (?, ?, 'active', ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))",
      [mem.insertId, roleCode, creatorId],
    );
    return String(mem.insertId);
  };

  const createCase = async ({ orgId, senderId, targetRecipientId, status = 'received', assignedHandlerId = null }) => {
    const feedbackPub = randomUUID();
    const caseRef = randomUUID();
    const [fb] = await exec(
      gatewayA,
      `INSERT INTO feedback_submissions (public_id, organization_id, target_recipient_user_id, audience_scope, topic, body, display_period_bucket, created_at, updated_at)
       VALUES (?, ?, ?, 'anonymous_mode', 'Support topic', 'Anonymous feedback body', '2026-11', UTC_DATE(), UTC_DATE())`,
      [feedbackPub, orgId, targetRecipientId],
    );
    await exec(gatewayA, 'INSERT INTO feedback_sender_refs (feedback_id, sender_ref) VALUES (?, ?)', [fb.insertId, senderRef(senderId)]);
    const [sc] = await exec(
      gatewayA,
      'INSERT INTO support_cases (case_ref, feedback_id, organization_id, assigned_handler_user_id, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, UTC_DATE(), UTC_DATE())',
      [caseRef, fb.insertId, orgId, assignedHandlerId, status],
    );
    await exec(
      gatewayA,
      "INSERT INTO case_status_history (support_case_id, from_status, to_status, changed_by_user_id, actor_role_label, reason_text, created_at) VALUES (?, NULL, ?, NULL, 'learner', NULL, UTC_DATE())",
      [sc.insertId, status],
    );
    return { id: String(sc.insertId), caseRef };
  };

  const orgAdmin = await insertUser('org-admin');
  const instructor = await insertUser('instructor');
  const mentor = await insertUser('mentor');
  const learner = await insertUser('learner');
  const otherOrgAdmin = await insertUser('other-org-admin');
  const unverifiedInstructor = await insertUser('unver-inst', { verified: false });
  const suspendedMentor = await insertUser('susp-mentor', { status: 'suspended' });
  const org = await createOrg(orgAdmin.id, 'primary');
  const otherOrg = await createOrg(otherOrgAdmin.id, 'other');

  await addMember(org.id, orgAdmin.id, 'org_admin', orgAdmin.id);
  await addMember(org.id, instructor.id, 'instructor', orgAdmin.id);
  await addMember(org.id, mentor.id, 'mentor', orgAdmin.id);
  await addMember(org.id, learner.id, 'learner', orgAdmin.id);
  await addMember(org.id, unverifiedInstructor.id, 'instructor', orgAdmin.id);
  await addMember(org.id, suspendedMentor.id, 'mentor', orgAdmin.id);
  await addMember(otherOrg.id, otherOrgAdmin.id, 'org_admin', otherOrgAdmin.id);

  const svcA = makeServices(gatewayA);
  const svcB = makeServices(gatewayB);

  await t.test('two-connection race: sender withdrawal vs org_admin assign allows exactly one winner', async () => {
    for (let round = 0; round < 3; round += 1) {
      const supportCase = await createCase({ orgId: org.id, senderId: learner.id, targetRecipientId: instructor.id, status: 'received' });
      const [[cidA], [cidB]] = await Promise.all([
        exec(gatewayA, 'SELECT CONNECTION_ID() AS cid'),
        exec(gatewayB, 'SELECT CONNECTION_ID() AS cid'),
      ]);
      assert.notEqual(String(cidA[0].cid), String(cidB[0].cid), 'must use distinct MySQL connections');

      const [withdrawRes, assignRes] = await Promise.allSettled([
        svcA.senderService.verifyOrClose({
          authContext: { userId: learner.id, tokenVersion: '1' },
          caseRef: supportCase.caseRef,
          action: 'close',
          reason: 'Sender withdrew before pickup',
          requestId: randomUUID(),
        }),
        svcB.handlerService.assignHandler({
          authContext: { userId: orgAdmin.id, tokenVersion: '1' },
          organizationPublicId: org.publicId,
          caseRef: supportCase.caseRef,
          assigneePublicId: mentor.publicId,
          reason: 'Org admin assigning concurrently',
          requestId: randomUUID(),
        }),
      ]);

      const winners = [withdrawRes, assignRes].filter((r) => r.status === 'fulfilled');
      const losers = [withdrawRes, assignRes].filter((r) => r.status === 'rejected');
      assert.equal(winners.length, 1, `round ${round}: expected 1 winner, got withdraw=${withdrawRes.status} assign=${assignRes.status}`);
      assert.equal(losers.length, 1);
      assert.equal(losers[0].reason?.code, 'INVALID_STATE_TRANSITION');

      const [caseRows] = await exec(gatewayA, 'SELECT status, assigned_handler_user_id FROM support_cases WHERE id = ?', [supportCase.id]);
      const [histRows] = await exec(gatewayA, 'SELECT to_status FROM case_status_history WHERE support_case_id = ? ORDER BY id ASC', [supportCase.id]);
      assert.equal(histRows.length, 2, 'must preserve initial row + exactly one winning transition');
      if (withdrawRes.status === 'fulfilled') {
        assert.equal(caseRows[0].status, 'closed');
        assert.equal(caseRows[0].assigned_handler_user_id, null);
      } else {
        assert.equal(caseRows[0].status, 'assigned');
        assert.equal(String(caseRows[0].assigned_handler_user_id), mentor.id);
      }
    }
  });

  await t.test('assigning the case to its own sender looks like any other choice, and that person cannot act on it', async () => {
    const make = () => createCase({ orgId: org.id, senderId: mentor.id, targetRecipientId: instructor.id });
    const assign = (caseRef, person) => svcA.handlerService.assignHandler({
      authContext: { userId: orgAdmin.id, tokenVersion: '1' }, organizationPublicId: org.publicId, caseRef, assigneePublicId: person.publicId, reason: 'Load balancing',
    });
    const [toSender, toOther] = [await make(), await make()];
    const [a, b] = [await assign(toSender.caseRef, mentor), await assign(toOther.caseRef, instructor)];
    assert.deepEqual([a.statusCode, a.data.status, Object.keys(a.data)], [b.statusCode, b.data.status, Object.keys(b.data)]);
    const asSender = { authContext: { userId: mentor.id, tokenVersion: '1' }, organizationPublicId: org.publicId, caseRef: toSender.caseRef };
    await assert.rejects(svcA.handlerService.transition({ ...asSender, nextStatus: 'in_progress', reason: '' }), (err) => err.statusCode === 403 && err.code === 'RECUSAL_REQUIRED');
    assert.equal((await assign(toSender.caseRef, instructor)).data.assignedHandlerPublicId, instructor.publicId, 'the admin can still move it on');

    const { data } = await svcA.handlerService.detail({ authContext: { userId: orgAdmin.id, tokenVersion: '1' }, organizationPublicId: org.publicId, caseRef: toSender.caseRef });
    assert.deepEqual(data.history.map((h) => [h.actorRole, h.actorName, h.changedAt === null]), [
      ['learner', null, true], ['org_admin', 'Support org-admin', false], ['org_admin', 'Support org-admin', false],
    ]);
  });

  await t.test('a case taken back by its sender is told apart from one a handler closed', async () => {
    const make = (extra = {}) => createCase({ orgId: org.id, senderId: learner.id, targetRecipientId: instructor.id, ...extra });
    const [withdrawn, closed] = [await make(), await make({ status: 'assigned', assignedHandlerId: instructor.id })];
    await svcA.senderService.verifyOrClose({ authContext: { userId: learner.id, tokenVersion: '1' }, caseRef: withdrawn.caseRef, action: 'close', reason: 'Solved it myself' });
    await svcA.handlerService.transition({ authContext: { userId: instructor.id, tokenVersion: '1' }, organizationPublicId: org.publicId, caseRef: closed.caseRef, nextStatus: 'closed', reason: 'Done' });
    const flags = (rows) => [withdrawn, closed].map((c) => rows.find((row) => row.caseRef === c.caseRef)).map((row) => [row.status, row.withdrawn]);
    const queue = await svcA.handlerService.list({ authContext: { userId: orgAdmin.id, tokenVersion: '1' }, organizationPublicId: org.publicId, limit: 100 });
    const mine = await svcA.senderService.list({ authContext: { userId: learner.id, tokenVersion: '1' }, query: { limit: '100' } });
    assert.deepEqual(flags(queue.data), [['closed', true], ['closed', false]]);
    assert.deepEqual(flags(mine.data), [['closed', true], ['closed', false]]);
    const found = await svcA.handlerService.list({ authContext: { userId: orgAdmin.id, tokenVersion: '1' }, organizationPublicId: org.publicId, query: { q: withdrawn.caseRef } });
    assert.deepEqual(found.data.map((row) => row.caseRef), [withdrawn.caseRef], 'the case reference finds one case');
  });

  await t.test('org_admin reassigns handler with strict eligibility, cross-org isolation, history, and SUPPORT_CASE_REASSIGNED audit', async () => {
    const supportCase = await createCase({
      orgId: org.id,
      senderId: learner.id,
      targetRecipientId: instructor.id,
      status: 'assigned',
      assignedHandlerId: instructor.id,
    });

    // Instructor cannot reassign.
    await assert.rejects(
      svcA.handlerService.assignHandler({
        authContext: { userId: instructor.id, tokenVersion: '1' },
        organizationPublicId: org.publicId,
        caseRef: supportCase.caseRef,
        assigneePublicId: mentor.publicId,
        reason: 'Unauthorized instructor attempt',
      }),
      (err) => err instanceof AppError && err.statusCode === 403,
    );

    // Other org admin cannot access or reassign cross-org case (404).
    await assert.rejects(
      svcA.handlerService.assignHandler({
        authContext: { userId: otherOrgAdmin.id, tokenVersion: '1' },
        organizationPublicId: otherOrg.publicId,
        caseRef: supportCase.caseRef,
        assigneePublicId: otherOrgAdmin.publicId,
        reason: 'Cross-org attempt',
      }),
      (err) => err instanceof AppError && err.statusCode === 404,
    );

    // Invalid targets rejected 422.
    for (const badTarget of [learner.publicId, otherOrgAdmin.publicId, unverifiedInstructor.publicId, suspendedMentor.publicId]) {
      await assert.rejects(
        svcA.handlerService.assignHandler({
          authContext: { userId: orgAdmin.id, tokenVersion: '1' },
          organizationPublicId: org.publicId,
          caseRef: supportCase.caseRef,
          assigneePublicId: badTarget,
          reason: 'Invalid target test',
        }),
        (err) => err instanceof AppError && err.statusCode === 422 && err.code === 'INVALID_REFERENCE',
      );
    }

    // Valid reassignment instructor -> mentor.
    const reqId = randomUUID();
    const res = await svcA.handlerService.assignHandler({
      authContext: { userId: orgAdmin.id, tokenVersion: '1' },
      organizationPublicId: org.publicId,
      caseRef: supportCase.caseRef,
      assigneePublicId: mentor.publicId,
      reason: 'Reassigning for specialized mentoring',
      requestId: reqId,
    });
    assert.equal(res.statusCode, 200);
    assert.equal(res.data.assignedHandlerPublicId, mentor.publicId);
    assert.equal(res.data.previousHandlerPublicId, instructor.id ? instructor.publicId : null);
    assert.equal(res.data.reassigned, true);

    const [auditRows] = await exec(
      gatewayA,
      "SELECT action_code, organization_id, actor_user_id, target_ref, metadata_json FROM audit_logs WHERE request_id = ? LIMIT 1",
      [reqId],
    );
    assert.equal(auditRows.length, 1);
    assert.equal(auditRows[0].action_code, 'SUPPORT_CASE_REASSIGNED');
    assert.equal(String(auditRows[0].organization_id), org.id);
    assert.equal(String(auditRows[0].actor_user_id), orgAdmin.id);
    assert.equal(auditRows[0].target_ref, supportCase.caseRef);
    const meta = typeof auditRows[0].metadata_json === 'string' ? JSON.parse(auditRows[0].metadata_json) : auditRows[0].metadata_json;
    assert.equal(meta.previousHandlerPublicId, instructor.publicId);
    assert.equal(meta.newHandlerPublicId, mentor.publicId);
    assert.equal(meta.reassigned, true);

    const [historyRows] = await exec(
      gatewayA,
      'SELECT from_status, to_status, changed_by_user_id, actor_role_label, reason_text, internal_note FROM case_status_history WHERE support_case_id = ? ORDER BY id ASC',
      [supportCase.id],
    );
    assert.equal(historyRows.length, 2);
    assert.equal(historyRows[1].from_status, 'assigned');
    assert.equal(historyRows[1].to_status, 'assigned');
    assert.equal(String(historyRows[1].changed_by_user_id), orgAdmin.id);
    assert.equal(historyRows[1].actor_role_label, 'org_admin');
    // Why a case moved between staff is for staff; the sender's copy of the history has no such text.
    assert.equal(historyRows[1].internal_note, 'Reassigning for specialized mentoring');
    assert.equal(historyRows[1].reason_text, null);
  });
});
