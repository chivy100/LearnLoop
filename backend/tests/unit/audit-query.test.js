import assert from 'node:assert/strict';
import test from 'node:test';
import { ORG_ACTION_CODES, PLATFORM_ACTION_CODES, createAuditQueryService } from '../../src/modules/trust-governance/audit-query.service.js';
import { createAuthzTransactionCoordinator } from '../../src/modules/trust-governance/authz-tx.js';
import { evaluateAuthorization } from '../../src/modules/trust-governance/permission-policy.js';

const ORG = '11111111-1111-4111-8111-111111111111';

function serviceFor({ platformRoles = ['platform_admin'], orgRoles = ['org_admin'], execute } = {}) {
  const calls = [];
  const tx = { execute: async (sql, params = []) => {
    calls.push({ sql, params });
    if (sql.includes('FROM users WHERE id')) return [[{ id: 3, status: 'active', token_version: '4' }], []];
    if (sql.includes('FROM platform_role_grants')) return [platformRoles.map((role_code) => ({ role_code })), []];
    if (sql.includes('FROM organizations')) return [[{ id: 8, public_id: ORG, status: 'approved' }], []];
    if (sql.includes('FROM org_memberships')) return [[{ id: 12, organization_id: 8, user_id: 3, status: 'active', permission_version: '9' }], []];
    if (sql.includes('FROM membership_roles')) return [orgRoles.map((role_code) => ({ role_code })), []];
    if (execute) return execute(sql, params);
    if (sql.startsWith('SELECT COUNT(*)')) return [[{ total: 1 }], []];
    if (sql.includes('FROM audit_logs')) return [[{
      auditId: '44', actionCode: 'ORG_MEMBER_DIRECT_ASSIGNMENT', targetType: 'organization_membership', outcome: 'success', createdAt: '2026-12-21T12:00:00.000Z',
      actor_user_id: '3', target_ref: 'learner@example.test', reason_text: 'private reason', metadata_json: '{"email":"learner@example.test"}', password_hash: 'secret',
    }], []];
    throw new Error(`Unexpected SQL: ${sql}`);
  } };
  const coordinator = createAuthzTransactionCoordinator({
    dbGateway: { withTransaction: (work) => work(tx) },
    auditWriter: { record: async () => {} },
    policyEvaluator: evaluateAuthorization,
  });
  return { service: createAuditQueryService({ coordinator }), calls };
}

test('Org audit query is pinned to live authorized organization and returns strict DTO', async () => {
  const { service, calls } = serviceFor();
  const result = await service.listOrganization({
    authContext: { userId: 3, tokenVersion: '4' }, orgPublicId: ORG,
    dateFrom: '2026-12-01', dateTo: '2026-12-21', actionType: 'ORG_MEMBER_DIRECT_ASSIGNMENT', outcome: 'success', limit: 20, offset: 40,
  });
  assert.deepEqual(result.items, [{ auditId: '44', actionType: 'ORG_MEMBER_DIRECT_ASSIGNMENT', targetType: 'organization_membership', outcome: 'success', createdAt: '2026-12-21T12:00:00.000Z' }]);
  assert.deepEqual(result.pagination, { limit: 20, offset: 40, total: 1 });
  const auditQueries = calls.filter(({ sql }) => sql.includes('FROM audit_logs'));
  assert.equal(auditQueries.length, 2);
  for (const query of auditQueries) {
    assert.match(query.sql, /a\.organization_id = \?/u);
    assert.match(query.sql, /a\.action_code IN \((\?, ){9}\?\)/u);
    assert.doesNotMatch(query.sql, /metadata_json|reason_text|target_ref|actor_user_id/u);
    assert.equal(query.params[0], 8);
    assert.ok(query.params.includes('2026-12-01 00:00:00.000'));
    assert.ok(query.params.includes('2026-12-21 00:00:00.000'));
    assert.ok(query.params.includes('ORG_MEMBER_DIRECT_ASSIGNMENT'));
    assert.ok(query.params.includes('success'));
  }
  assert.match(auditQueries[1].sql, /ORDER BY a\.created_at DESC, a\.id DESC/u);
  assert.deepEqual(auditQueries[1].params.slice(-2), [20, 40]);
  assert.doesNotMatch(JSON.stringify(result), /learner@example\.test|password_hash|private reason|metadata_json|actor_user_id/u);
});

test('denies non Org Admin and non Platform Admin before audit-row query', async () => {
  const org = serviceFor({ orgRoles: ['learner'] });
  await assert.rejects(() => org.service.listOrganization({ authContext: { userId: 3, tokenVersion: '4' }, orgPublicId: ORG }), (error) => error.statusCode === 403);
  assert.equal(org.calls.some(({ sql }) => sql.includes('FROM audit_logs')), false);

  const platform = serviceFor({ platformRoles: ['platform_moderator'] });
  await assert.rejects(() => platform.service.listPlatform({ authContext: { userId: 3, tokenVersion: '4' } }), (error) => error.statusCode === 403);
  assert.equal(platform.calls.some(({ sql }) => sql.includes('FROM audit_logs')), false);
});

test('rejects invalid dates, filter values, page sizes and reversed date range before audit query', async () => {
  const { service, calls } = serviceFor();
  const authContext = { userId: 3, tokenVersion: '4' };
  for (const query of [
    { dateFrom: '2026-02-30' },
    { dateFrom: '2026-12-22', dateTo: '2026-12-21' },
    { actionType: 'EP_SUP_05_IDENTITY_READ' },
    { outcome: 'pending' },
    { limit: 50 },
    { offset: -1 },
  ]) {
    await assert.rejects(() => service.listPlatform({ authContext, ...query }), (error) => error.statusCode === 422);
  }
  assert.equal(calls.some(({ sql }) => sql.includes('FROM audit_logs')), false);
});

test('Platform query uses the same strict DTO and stable pagination', async () => {
  const { service, calls } = serviceFor();
  const result = await service.listPlatform({ authContext: { userId: 3, tokenVersion: '4' }, limit: 100, offset: 100 });
  assert.deepEqual(result.pagination, { limit: 100, offset: 100, total: 1 });
  assert.equal(result.items[0].auditId, '44');
  const auditQuery = calls.find(({ sql }) => sql.includes('FROM audit_logs') && sql.includes('ORDER BY'));
  assert.match(auditQuery.sql, /WHERE a\.action_code IN/u);
  assert.doesNotMatch(auditQuery.sql, /a\.organization_id = \?/u);
  assert.match(auditQuery.sql, /ORDER BY a\.created_at DESC, a\.id DESC/u);
  assert.deepEqual(auditQuery.params.slice(-2), [100, 100]);
  assert.equal(auditQuery.params.includes('SUPPORT_CASE_DETAIL_VIEW'), false);
  assert.equal(auditQuery.params.includes('SUPPORT_EXCEPTIONAL_IDENTITY_ACCESS'), true);
  assert.equal(auditQuery.params.includes('SUPPORT_AUDIENCE_NARROWED'), true);
});

test('support events are platform-only metadata-only and strictly excluded from org scope', async () => {
  for (const actionCode of ['SUPPORT_EXCEPTIONAL_IDENTITY_ACCESS', 'SUPPORT_AUDIENCE_NARROWED']) {
    const platform = serviceFor({
      execute: (sql) => {
        if (sql.startsWith('SELECT COUNT(*)')) return [[{ total: 1 }], []];
        if (sql.includes('FROM audit_logs')) {
          return [[{
            auditId: '77',
            actionCode,
            targetType: 'support_case',
            outcome: 'success',
            createdAt: '2026-12-22T01:00:00.000Z',
            actor_user_id: '3',
            target_ref: 'case-ref-77',
            reason_text: 'private investigation reason',
            reason: 'private investigation reason',
            approvalRef: 'RAW-APPROVAL-REF-001',
            feedbackBody: 'sensitive feedback body',
            messageBody: 'sensitive message body',
            password: 'secret-password',
            metadata_json: JSON.stringify({
              email: 'sender@example.test',
              reason: 'private reason',
              feedbackBody: 'sensitive feedback body',
              messageBody: 'sensitive message body',
              approvalRef: 'RAW-APPROVAL-REF-001',
              approvalRefSha256: 'deadbeef',
              targetAudience: 'internal_only',
              caseRef: 'case-ref-77',
              password: 'secret-password',
            }),
          }], []];
        }
        throw new Error(`Unexpected SQL: ${sql}`);
      },
    });
    const result = await platform.service.listPlatform({
      authContext: { userId: 3, tokenVersion: '4' },
      actionType: actionCode,
    });
    assert.deepEqual(result.items, [{
      auditId: '77',
      actionType: actionCode,
      targetType: 'support_case',
      outcome: 'success',
      createdAt: '2026-12-22T01:00:00.000Z',
    }]);
    const serialized = JSON.stringify(result);
    assert.doesNotMatch(
      serialized,
      /sender@example\.test|private investigation reason|RAW-APPROVAL-REF-001|sensitive feedback body|sensitive message body|secret-password|metadata_json|reason_text|target_ref|actor_user_id/u,
    );
    const selectQuery = platform.calls.find(({ sql }) => sql.includes('FROM audit_logs') && sql.includes('ORDER BY'));
    assert.doesNotMatch(selectQuery.sql, /metadata_json|reason_text|target_ref|actor_user_id/u);
    assert.ok(selectQuery.params.includes(actionCode));

    const org = serviceFor();
    await assert.rejects(
      () => org.service.listOrganization({
        authContext: { userId: 3, tokenVersion: '4' },
        orgPublicId: ORG,
        actionType: actionCode,
      }),
      (error) => error.statusCode === 422,
    );
    assert.equal(org.calls.some(({ sql }) => sql.includes('FROM audit_logs')), false);
  }

  const orgUnfiltered = serviceFor();
  await orgUnfiltered.service.listOrganization({
    authContext: { userId: 3, tokenVersion: '4' },
    orgPublicId: ORG,
  });
  for (const query of orgUnfiltered.calls.filter(({ sql }) => sql.includes('FROM audit_logs'))) {
    assert.equal(query.params.includes('SUPPORT_EXCEPTIONAL_IDENTITY_ACCESS'), false);
    assert.equal(query.params.includes('SUPPORT_AUDIENCE_NARROWED'), false);
  }
});

test('every PLATFORM_ACTION_CODES and ORG_ACTION_CODES entry is accepted in its scope and platform-only codes fail 422 in org scope', async () => {
  const authContext = { userId: 3, tokenVersion: '4' };
  const platform = serviceFor();
  for (const code of PLATFORM_ACTION_CODES) {
    const result = await platform.service.listPlatform({ authContext, actionType: code });
    assert.ok(Array.isArray(result.items), code);
  }
  const org = serviceFor();
  for (const code of ORG_ACTION_CODES) {
    const result = await org.service.listOrganization({ authContext, orgPublicId: ORG, actionType: code });
    assert.ok(Array.isArray(result.items), code);
  }
  const orgSet = new Set(ORG_ACTION_CODES);
  const platformOnly = PLATFORM_ACTION_CODES.filter((code) => !orgSet.has(code));
  assert.ok(platformOnly.length > 0);
  for (const code of platformOnly) {
    await assert.rejects(
      () => org.service.listOrganization({ authContext, orgPublicId: ORG, actionType: code }),
      (error) => error.statusCode === 422,
      code,
    );
  }
  // Unapproved module operational events remain denied on both scopes.
  for (const unapproved of ['COMMUNITY_CONTENT_REPORTED', 'EDU_PROPOSAL_CREATED', 'GROWTH_JOURNAL_CONSENT_GRANTED', 'SUPPORT_FEEDBACK_SUBMITTED']) {
    await assert.rejects(() => platform.service.listPlatform({ authContext, actionType: unapproved }), (e) => e.statusCode === 422);
    await assert.rejects(() => org.service.listOrganization({ authContext, orgPublicId: ORG, actionType: unapproved }), (e) => e.statusCode === 422);
  }
});
