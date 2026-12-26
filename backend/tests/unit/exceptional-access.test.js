import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import http from 'node:http';
import test from 'node:test';
import express from 'express';
import { createAuditWriter } from '../../src/modules/trust-governance/audit-writer.js';
import { createAuthzTransactionCoordinator } from '../../src/modules/trust-governance/authz-tx.js';
import { evaluateAuthorization } from '../../src/modules/trust-governance/permission-policy.js';
import { hashNewPassword } from '../../src/modules/identity/password.service.js';
import {
  parseAudienceNarrowingBody,
  parseCaseRef,
  parseExceptionalAccessBody,
} from '../../src/modules/support/exceptional-access.schemas.js';
import { createExceptionalAccessService } from '../../src/modules/support/exceptional-access.service.js';
import { createExceptionalAccessRouter } from '../../src/modules/support/exceptional-access.routes.js';
import { createGlobalErrorHandler } from '../../src/http/error-handler.js';

const CASE_REF = '55555555-5555-4555-8555-555555555555';
const OTHER_CASE_REF = '66666666-6666-4666-8666-666666666666';
const REQUEST_ID = '33333333-3333-4333-8333-333333333333';
const SENDER_PUBLIC_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const VALID_REASON = 'Escalated safety investigation approved by legal team';
const VALID_APPROVAL_REF = 'APR-2026-SEC-0042';
const VALID_PASSWORD = 'correct-horse-battery-staple-99';

const ADMIN_PASSWORD_HASH = await hashNewPassword(VALID_PASSWORD);

function sha256(value) {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function createFakeDbGateway({
  actor = { id: 1, status: 'active', token_version: '1' },
  platformRoles = ['platform_admin'],
  passwordHash = ADMIN_PASSWORD_HASH,
  supportCase = {
    id: 101,
    case_ref: CASE_REF,
    feedback_id: 201,
    organization_id: 20,
    status: 'in_progress',
    audience_scope: 'anonymous_mode',
    target_recipient_user_id: 42,
  },
  linkage = { linkage_status: 'active', sender_user_id: 77 },
  senderUser = {
    public_id: SENDER_PUBLIC_ID,
    display_name: 'Sensitive Sender Name',
    email_display: 'sender@example.test',
    status: 'active',
  },
  failAudit = false,
} = {}) {
  const auditRows = [];
  const updates = [];
  const statements = [];
  let txCount = 0;
  let committedCount = 0;
  let rolledBackCount = 0;
  const currentCase = supportCase ? { ...supportCase } : null;

  const dbGateway = {
    auditRows,
    updates,
    statements,
    get txCount() { return txCount; },
    get committedCount() { return committedCount; },
    get rolledBackCount() { return rolledBackCount; },
    get currentCase() { return currentCase; },
    async withConnection(fn) {
      return fn({
        async execute(sql, params = []) {
          statements.push({ sql: sql.replace(/\s+/gu, ' ').trim(), params });
          return [[{ total: auditRows.filter((row) => row.actorUserId === params[0] && row.outcome !== 'success').length }]];
        },
      });
    },
    async withTransaction(fn) {
      txCount += 1;
      const pendingAudit = [];
      const pendingUpdates = [];
      const previousAudience = currentCase?.audience_scope;
      const tx = {
        async execute(sql, params = []) {
          const normalized = sql.replace(/\s+/gu, ' ').trim();
          statements.push({ sql: normalized, params });

          if (normalized === 'SELECT id FROM support_cases WHERE case_ref = ?') {
            return [currentCase && currentCase.case_ref === params[0] ? [{ id: currentCase.id }] : []];
          }
          if (normalized.startsWith('SELECT COUNT(*) AS total FROM audit_logs')) {
            return [[{ total: auditRows.filter((row) => row.actorUserId === params[0] && row.outcome !== 'success').length }]];
          }
          if (normalized.startsWith('SELECT id, status, CAST(token_version AS CHAR)')) {
            return [actor ? [{ ...actor }] : []];
          }
          if (normalized.startsWith('SELECT role_code FROM platform_role_grants')) {
            return [platformRoles.map((role_code) => ({ role_code }))];
          }
          if (normalized.startsWith('SELECT password_hash FROM credentials')) {
            return [passwordHash ? [{ password_hash: passwordHash }] : []];
          }
          if (normalized.includes('FROM support_cases sc JOIN feedback_submissions fs')) {
            return [currentCase && currentCase.case_ref === params[0] ? [{ ...currentCase }] : []];
          }
          if (normalized.includes('FROM feedback_restricted_linkages')) {
            return [linkage ? [{ ...linkage }] : []];
          }
          if (normalized.includes('SELECT public_id, display_name, email_display, status FROM users')) {
            return [senderUser ? [{ ...senderUser }] : []];
          }
          if (normalized.startsWith('UPDATE feedback_submissions SET audience_scope = ?')) {
            pendingUpdates.push({ sql: normalized, params });
            if (currentCase) currentCase.audience_scope = params[0];
            return [{ affectedRows: 1 }];
          }
          if (normalized.startsWith('INSERT INTO audit_logs')) {
            if (failAudit) {
              throw new Error('Simulated immutable audit write failure');
            }
            pendingAudit.push({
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
            return [{ insertId: auditRows.length + 1 }];
          }
          throw new Error(`Unexpected SQL in fake DB: ${normalized}`);
        },
      };

      try {
        const result = await fn(tx);
        auditRows.push(...pendingAudit);
        updates.push(...pendingUpdates);
        committedCount += 1;
        return result;
      } catch (error) {
        if (currentCase) currentCase.audience_scope = previousAudience;
        rolledBackCount += 1;
        throw error;
      }
    },
  };

  return dbGateway;
}

// Stands in for the database routine; its own checks are exercised against real MySQL.
function createFakeGate(row = {
  status_code: 'consumed', linkage_status: 'active', public_id: SENDER_PUBLIC_ID,
  display_name: 'Sensitive Sender Name', email_display: 'sender@example.test', user_status: 'active',
}) {
  const calls = [];
  return { calls, async reveal(input) { calls.push(input); return row; } };
}

function makeService(dbGateway, identityGate = null) {
  const auditWriter = createAuditWriter();
  const coordinator = createAuthzTransactionCoordinator({
    dbGateway,
    auditWriter,
    policyEvaluator: evaluateAuthorization,
  });
  return createExceptionalAccessService({ coordinator, identityGate, dbGateway, auditWriter });
}

const access = (service, overrides = {}) => service.accessIdentity({
  authContext: { userId: 1, tokenVersion: '1' },
  caseRef: CASE_REF,
  body: { approvalRef: VALID_APPROVAL_REF, reason: VALID_REASON, currentPassword: VALID_PASSWORD, ...overrides },
  requestId: REQUEST_ID,
});

test('[UNIT] exceptional-access schemas validate caseRef, bounds, enum, and reject unknown keys', () => {
  assert.equal(parseCaseRef(CASE_REF.toUpperCase()), CASE_REF);
  assert.throws(() => parseCaseRef('not-a-uuid'), (err) => err.statusCode === 422 && err.code === 'VALIDATION_ERROR');
  assert.throws(() => parseCaseRef(` ${CASE_REF} `), (err) => err.statusCode === 422);

  const validAccess = parseExceptionalAccessBody({
    approvalRef: `  ${VALID_APPROVAL_REF}  `,
    reason: `  ${VALID_REASON}  `,
    currentPassword: VALID_PASSWORD,
  });
  assert.equal(validAccess.approvalRef, VALID_APPROVAL_REF);
  assert.equal(validAccess.reason, VALID_REASON);
  assert.equal(validAccess.currentPassword, VALID_PASSWORD);

  assert.throws(
    () => parseExceptionalAccessBody({ approvalRef: VALID_APPROVAL_REF, reason: 'too short', currentPassword: VALID_PASSWORD }),
    (err) => err.statusCode === 422 && err.code === 'VALIDATION_ERROR',
  );
  assert.throws(
    () => parseExceptionalAccessBody({ approvalRef: VALID_APPROVAL_REF, reason: 'x'.repeat(501), currentPassword: VALID_PASSWORD }),
    (err) => err.statusCode === 422,
  );
  assert.throws(
    () => parseExceptionalAccessBody({ approvalRef: VALID_APPROVAL_REF, reason: VALID_REASON, currentPassword: VALID_PASSWORD, extra: true }),
    (err) => err.statusCode === 422,
  );
  assert.throws(
    () => parseExceptionalAccessBody({ approvalRef: '', reason: VALID_REASON, currentPassword: VALID_PASSWORD }),
    (err) => err.statusCode === 422,
  );

  const validNarrow = parseAudienceNarrowingBody({
    targetAudience: 'anonymous_mode',
    reason: VALID_REASON,
    currentPassword: VALID_PASSWORD,
  });
  assert.equal(validNarrow.targetAudience, 'anonymous_mode');
  assert.throws(
    () => parseAudienceNarrowingBody({ targetAudience: 'invalid_scope', reason: VALID_REASON, currentPassword: VALID_PASSWORD }),
    (err) => err.statusCode === 422,
  );
  assert.throws(
    () => parseAudienceNarrowingBody({ targetAudience: 'anonymous_mode', reason: 'short', currentPassword: VALID_PASSWORD }),
    (err) => err.statusCode === 422,
  );
  assert.throws(
    () => parseAudienceNarrowingBody({ targetAudience: 'anonymous_mode', reason: VALID_REASON, currentPassword: VALID_PASSWORD, extra: 1 }),
    (err) => err.statusCode === 422,
  );
});

test('[UNIT] full role denial matrix blocks all non-platform_admin callers with 403', async () => {
  const deniedRoleSets = [
    ['platform_moderator'],
    ['learner'],
    ['platform_moderator', 'learner'],
    [],
    ['org_admin'],
    ['instructor'],
    ['mentor'],
    ['employer'],
  ];

  for (const platformRoles of deniedRoleSets) {
    const db = createFakeDbGateway({ platformRoles });
    const service = makeService(db, null);

    await assert.rejects(
      service.accessIdentity({
        authContext: { userId: 1, tokenVersion: '1' },
        caseRef: CASE_REF,
        body: { approvalRef: VALID_APPROVAL_REF, reason: VALID_REASON, currentPassword: VALID_PASSWORD },
        requestId: REQUEST_ID,
      }),
      (err) => err.statusCode === 403 && err.code === 'FORBIDDEN',
      `accessIdentity must deny roles=${JSON.stringify(platformRoles)}`,
    );

    await assert.rejects(
      service.narrowAudience({
        authContext: { userId: 1, tokenVersion: '1' },
        caseRef: CASE_REF,
        body: { targetAudience: 'anonymous_mode', reason: VALID_REASON, currentPassword: VALID_PASSWORD },
        requestId: REQUEST_ID,
      }),
      (err) => err.statusCode === 403 && err.code === 'FORBIDDEN',
      `narrowAudience must deny roles=${JSON.stringify(platformRoles)}`,
    );

    // The refused identity request is recorded as denied; nothing else is written.
    assert.deepEqual(db.auditRows.map((row) => [row.outcome, row.targetRef]), [['denied', CASE_REF]]);
  }
});

test('[UNIT] accessIdentity fails closed with 503 and records the failure when no gate is wired', async () => {
  const db = createFakeDbGateway();
  await assert.rejects(access(makeService(db, null)), (err) => err.statusCode === 503 && err.code === 'APPROVAL_STORE_NOT_CONFIGURED');
  assert.deepEqual(db.auditRows.map((row) => row.outcome), ['failed']);
});

test('[UNIT] step-up failure and missing case are audited and never reach the gate', async () => {
  for (const [options, overrides, status] of [[{}, { currentPassword: 'wrong-password-12345' }, 401], [{ supportCase: null }, {}, 404]]) {
    const db = createFakeDbGateway(options);
    const gate = createFakeGate();
    await assert.rejects(access(makeService(db, gate), overrides), (err) => err.statusCode === status);
    assert.equal(gate.calls.length, 0);
    assert.deepEqual(db.auditRows.map((row) => row.outcome), ['denied']);
    assert.doesNotMatch(JSON.stringify(db.auditRows), /wrong-password|correct-horse|APR-2026|sender@example/u);
  }
});

test('[UNIT] the gate receives only the hash and the live actor, and its identity is returned', async () => {
  const db = createFakeDbGateway();
  const gate = createFakeGate();
  const result = await access(makeService(db, gate));
  assert.deepEqual(gate.calls, [{
    approvalRefSha256: sha256(VALID_APPROVAL_REF), caseRef: CASE_REF, actorUserId: 1, reason: VALID_REASON, requestId: REQUEST_ID,
  }]);
  assert.equal(result.data.linkageStatus, 'active');
  assert.equal(result.data.sender.publicId, SENDER_PUBLIC_ID);
  // The routine writes the disclosure audit; the service must not add a second row.
  assert.equal(db.auditRows.length, 0);
});

test('[UNIT] gate refusals map to HTTP errors without a duplicate audit row', async () => {
  for (const [code, http] of [['already_used', 409], ['context_mismatch', 403], ['revoked', 422], ['expired', 422], ['invalid_or_expired', 422], ['actor_denied', 403], ['unknown_status', 422]]) {
    const db = createFakeDbGateway();
    await assert.rejects(access(makeService(db, createFakeGate({ status_code: code }))), (err) => err.statusCode === http, code);
    assert.equal(db.auditRows.length, 0);
  }
});

test('[UNIT] an unlinked case reveals nobody', async () => {
  const result = await access(makeService(createFakeDbGateway(), createFakeGate({ status_code: 'consumed', linkage_status: 'unlinked' })));
  assert.deepEqual([result.data.linkageStatus, result.data.sender], ['unlinked', null]);
});

test('[UNIT] five refused attempts stop further ones and their audit rows', async () => {
  const db = createFakeDbGateway();
  const gate = createFakeGate();
  const service = makeService(db, gate);
  for (let i = 0; i < 5; i += 1) {
    await assert.rejects(access(service, { currentPassword: 'wrong-password-12345' }), (err) => err.statusCode === 401);
  }
  for (let i = 0; i < 3; i += 1) {
    await assert.rejects(access(service), (err) => err.statusCode === 429 && err.code === 'RATE_LIMITED');
  }
  assert.equal(gate.calls.length, 0);
  assert.equal(db.auditRows.length, 6);
});

test('[UNIT] a refusal stays a refusal when its audit cannot be written', async () => {
  const db = createFakeDbGateway({ failAudit: true });
  await assert.rejects(access(makeService(db, createFakeGate()), { currentPassword: 'wrong-password-12345' }), (err) => err.statusCode === 401);
});

test('[UNIT] narrowAudience enforces strict rank ordering, recipient requirement, step-up, and fail-closed audit', async () => {
  // Widening forbidden (anonymous_mode -> private_to_recipient and -> public_in_group)
  for (const targetAudience of ['private_to_recipient', 'public_in_group']) {
    const db = createFakeDbGateway({
      supportCase: { id: 1, case_ref: CASE_REF, feedback_id: 2, organization_id: 20, audience_scope: 'anonymous_mode', target_recipient_user_id: 42 },
    });
    await assert.rejects(
      makeService(db).narrowAudience({
        authContext: { userId: 1, tokenVersion: '1' },
        caseRef: CASE_REF,
        body: { targetAudience, reason: VALID_REASON, currentPassword: VALID_PASSWORD },
        requestId: REQUEST_ID,
      }),
      (err) => err.statusCode === 403 && err.code === 'AUDIENCE_WIDENING_FORBIDDEN',
    );
    assert.equal(db.updates.length, 0);
    assert.equal(db.auditRows.length, 0);
  }

  // Same audience -> 409 INVALID_STATE_TRANSITION
  {
    const db = createFakeDbGateway({
      supportCase: { id: 1, case_ref: CASE_REF, feedback_id: 2, organization_id: 20, audience_scope: 'private_to_recipient', target_recipient_user_id: 42 },
    });
    await assert.rejects(
      makeService(db).narrowAudience({
        authContext: { userId: 1, tokenVersion: '1' },
        caseRef: CASE_REF,
        body: { targetAudience: 'private_to_recipient', reason: VALID_REASON, currentPassword: VALID_PASSWORD },
        requestId: REQUEST_ID,
      }),
      (err) => err.statusCode === 409 && err.code === 'INVALID_STATE_TRANSITION',
    );
    assert.equal(db.updates.length, 0);
  }

  // public_in_group -> private_to_recipient with null recipient -> 409 AUDIENCE_NARROWING_REQUIRES_RECIPIENT
  {
    const db = createFakeDbGateway({
      supportCase: { id: 1, case_ref: CASE_REF, feedback_id: 2, organization_id: 20, audience_scope: 'public_in_group', target_recipient_user_id: null },
    });
    await assert.rejects(
      makeService(db).narrowAudience({
        authContext: { userId: 1, tokenVersion: '1' },
        caseRef: CASE_REF,
        body: { targetAudience: 'private_to_recipient', reason: VALID_REASON, currentPassword: VALID_PASSWORD },
        requestId: REQUEST_ID,
      }),
      (err) => err.statusCode === 409 && err.code === 'AUDIENCE_NARROWING_REQUIRES_RECIPIENT',
    );
    assert.equal(db.updates.length, 0);
  }

  // Happy path narrowing + audit
  {
    const db = createFakeDbGateway({
      supportCase: { id: 1, case_ref: CASE_REF, feedback_id: 2, organization_id: 20, audience_scope: 'public_in_group', target_recipient_user_id: 42 },
    });
    const res = await makeService(db).narrowAudience({
      authContext: { userId: 1, tokenVersion: '1' },
      caseRef: CASE_REF,
      body: { targetAudience: 'private_to_recipient', reason: VALID_REASON, currentPassword: VALID_PASSWORD },
      requestId: REQUEST_ID,
    });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.data, {
      caseRef: CASE_REF,
      previousAudience: 'public_in_group',
      audienceScope: 'private_to_recipient',
    });
    assert.equal(db.updates.length, 1);
    assert.equal(db.auditRows.length, 1);
    assert.equal(db.auditRows[0].actionCode, 'SUPPORT_AUDIENCE_NARROWED');
    assert.equal(db.auditRows[0].organizationId, null);
    assert.equal(db.auditRows[0].reasonText, null);
    assert.deepEqual(JSON.parse(db.auditRows[0].metadataJson), {
      action: 'audience_narrowed',
      fromAudience: 'public_in_group',
      toAudience: 'private_to_recipient',
    });
    assert.equal(db.auditRows[0].metadataJson.includes(VALID_PASSWORD), false);
    assert.equal(db.auditRows[0].metadataJson.includes(VALID_REASON), false);
  }

  // Audit write failure rolls back audience update
  {
    const db = createFakeDbGateway({
      supportCase: { id: 1, case_ref: CASE_REF, feedback_id: 2, organization_id: 20, audience_scope: 'private_to_recipient', target_recipient_user_id: 42 },
      failAudit: true,
    });
    await assert.rejects(
      makeService(db).narrowAudience({
        authContext: { userId: 1, tokenVersion: '1' },
        caseRef: CASE_REF,
        body: { targetAudience: 'anonymous_mode', reason: VALID_REASON, currentPassword: VALID_PASSWORD },
        requestId: REQUEST_ID,
      }),
      /Simulated immutable audit write failure/u,
    );
    assert.equal(db.currentCase.audience_scope, 'private_to_recipient');
    assert.equal(db.committedCount, 0);
    assert.equal(db.rolledBackCount, 1);
  }
});

test('[MOCK HTTP] routes serve canonical envelopes for 503 unconfigured store and 200 audience narrowing', async (t) => {
  const db = createFakeDbGateway({
    supportCase: { id: 1, case_ref: CASE_REF, feedback_id: 2, organization_id: 20, audience_scope: 'private_to_recipient', target_recipient_user_id: 42 },
  });
  const service = makeService(db, null);

  const app = express();
  app.use((req, _res, next) => {
    req.requestId = REQUEST_ID;
    next();
  });
  app.use('/api/v1/admin', createExceptionalAccessRouter({
    exceptionalAccessService: service,
    authenticateMiddleware(req, _res, next) {
      req.auth = { userId: 1, tokenVersion: '1' };
      next();
    },
  }));
  app.use(createGlobalErrorHandler());

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))));
  const baseUrl = `http://127.0.0.1:${server.address().port}/api/v1/admin`;

  const accessRes = await fetch(`${baseUrl}/support/cases/${CASE_REF}/exceptional-access`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ approvalRef: VALID_APPROVAL_REF, reason: VALID_REASON, currentPassword: VALID_PASSWORD }),
  });
  assert.equal(accessRes.status, 503);
  const accessBody = await accessRes.json();
  assert.equal(accessBody.error.code, 'APPROVAL_STORE_NOT_CONFIGURED');
  assert.equal(accessBody.error.requestId, REQUEST_ID);

  const narrowRes = await fetch(`${baseUrl}/support/cases/${CASE_REF}/audience`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ targetAudience: 'anonymous_mode', reason: VALID_REASON, currentPassword: VALID_PASSWORD }),
  });
  assert.equal(narrowRes.status, 200);
  const narrowBody = await narrowRes.json();
  assert.deepEqual(narrowBody.data, {
    caseRef: CASE_REF,
    previousAudience: 'private_to_recipient',
    audienceScope: 'anonymous_mode',
  });
  assert.equal(narrowBody.meta.requestId, REQUEST_ID);
});
