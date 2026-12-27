import assert from 'node:assert/strict';
import test from 'node:test';
import { createPlatformAdminReadService } from '../../src/modules/trust-governance/platform-admin-read.service.js';
import { createAuthzTransactionCoordinator } from '../../src/modules/trust-governance/authz-tx.js';
import { evaluateAuthorization } from '../../src/modules/trust-governance/permission-policy.js';
import { createLivePlatformAdminActorLimiter } from '../../src/modules/trust-governance/platform-admin.routes.js';

function serviceFor({ actorRoles = ['platform_admin'], execute }) {
  const tx = { execute };
  const coordinator = createAuthzTransactionCoordinator({
    dbGateway: { withTransaction: (work) => work(tx) },
    auditWriter: { record: async () => {} },
    policyEvaluator: evaluateAuthorization,
  });
  const actualExecute = tx.execute;
  tx.execute = async (sql, params = []) => {
    if (sql.includes('FROM users WHERE id = ? LIMIT 1')) return [[{ id: 4, status: 'active', token_version: '2' }], []];
    if (sql.includes('FROM platform_role_grants WHERE user_id = ? AND status')) return [actorRoles.map((role_code) => ({ role_code })), []];
    return actualExecute(sql, params);
  };
  return createPlatformAdminReadService({ coordinator });
}

test('returns an allowlisted organization DTO and exact active verified Org Admin count', async () => {
  const statements = [];
  const service = serviceFor({ execute: async (sql, params) => {
    statements.push({ sql, params });
    if (sql.startsWith('SELECT COUNT(*) AS total FROM organizations')) return [[{ total: 1 }], []];
    if (sql.startsWith('SELECT o.public_id')) return [[{ organizationPublicId: 'org-public', name: 'LearnLoop', status: 'approved', createdAt: '2026-12-01T00:00:00.000Z', activeOrgAdminCount: '2' }], []];
    throw new Error(`Unexpected query ${sql}`);
  } });
  const result = await service.listOrganizations({ authContext: { userId: 4, tokenVersion: '2' }, search: 'Loop', status: 'approved', limit: 20, offset: 0 });
  assert.deepEqual(result.items[0], { organizationPublicId: 'org-public', name: 'LearnLoop', status: 'approved', createdAt: '2026-12-01T00:00:00.000Z', activeOrgAdminCount: 2 });
  assert.deepEqual(result.pagination, { limit: 20, offset: 0, total: 1 });
  assert.match(statements[1].sql, /om\.status = 'active'/u);
  assert.match(statements[1].sql, /mr\.role_code = 'org_admin' AND mr\.status = 'active'/u);
  assert.match(statements[1].sql, /u\.status = 'active' AND u\.email_verified_at IS NOT NULL/u);
  assert.deepEqual(statements[0].params, ['loop', 'Loop', 'approved']);
  assert.match(statements[0].sql, /LOCATE\(\?, LOWER\(o\.name\)\) > 0/u);
  assert.doesNotMatch(statements[0].sql, /\bLIKE\b/u);
  assert.equal(Object.hasOwn(result.items[0], 'description'), false);
});

test('returns only approved fields and active platform roles', async () => {
  const statements = [];
  const service = serviceFor({ execute: async (sql, params) => {
    statements.push(sql);
    if (sql.startsWith('SELECT COUNT(*) AS total FROM users')) return [[{ total: 1 }], []];
    if (sql.startsWith('SELECT u.id')) return [[{ id: 5, userPublicId: 'user-public', displayName: 'Alex', email: 'alex@example.test', emailVerified: 1, status: 'active', createdAt: '2026-12-01T00:00:00.000Z' }], []];
    if (sql.startsWith('SELECT user_id, role_code')) { assert.deepEqual(params, [5]); return [[{ user_id: 5, role_code: 'platform_admin' }], []]; }
    throw new Error(`Unexpected query ${sql}`);
  } });
  const result = await service.listUsers({ authContext: { userId: 4, tokenVersion: '2' }, search: 'Alex', emailVerified: true, platformRole: 'platform_admin' });
  assert.deepEqual(result.items[0], { userPublicId: 'user-public', displayName: 'Alex', email: 'alex@example.test', emailVerified: true, status: 'active', platformRoles: ['platform_admin'], createdAt: '2026-12-01T00:00:00.000Z' });
  assert.doesNotMatch(JSON.stringify(result), /password_hash|refresh_token|accessToken|journal/iu);
  assert.match(statements[0], /rf\.status = 'active'/u);
  assert.match(statements[2], /status = 'active'/u);
  assert.match(statements[0], /LOCATE\(\?, LOWER\(u\.email_normalized\)\) > 0/u);
  assert.match(statements[0], /LOCATE\(\?, LOWER\(u\.display_name\)\) > 0/u);
  assert.doesNotMatch(statements[0], /\bLIKE\b/u);
});

test('closing an account lists only groups that need a new owner, with eligible members', async () => {
  const candidates = {
    1: [{ userPublicId: 'm1', displayName: 'An', roleCode: 'member' }],
    2: [{ userPublicId: 'o2', displayName: 'Binh', roleCode: 'group_owner' }, { userPublicId: 'm2', displayName: 'Chi', roleCode: 'member' }],
    3: [],
  };
  const queries = [];
  const service = serviceFor({ execute: async (sql, params) => {
    if (sql.includes("gm.role_code = 'group_owner'") && !sql.includes('LIMIT')) {
      return [[
        { id: 1, groupPublicId: 'g1', groupName: 'Nhóm một', visibility: 'org_restricted' },
        { id: 2, groupPublicId: 'g2', groupName: 'Nhóm hai', visibility: 'public' },
        { id: 3, groupPublicId: 'g3', groupName: 'Nhóm ba', visibility: 'public' },
      ], []];
    }
    queries.push({ sql, params });
    return [candidates[params[0]], []];
  } });
  const result = await service.listClosureSuccessors({ authContext: { userId: 4, tokenVersion: '2' }, userPublicId: 'closing' });
  // g2 has another owner; g3 has nobody left, so it is listed as going to the archive.
  assert.deepEqual(result.items, [{ groupPublicId: 'g1', groupName: 'Nhóm một', willArchive: false, candidates: [{ userPublicId: 'm1', displayName: 'An' }], hasMore: false }, { groupPublicId: 'g3', groupName: 'Nhóm ba', willArchive: true, candidates: [], hasMore: false }]);
  // One rule for every group: an internal group also asks for an internal role in its organization.
  assert.match(queries[0].sql, /visibility <> 'org_restricted'|org_restricted/u);
  assert.match(queries[0].sql, /membership_roles/u);
  const denied = serviceFor({ actorRoles: ['platform_moderator'], execute: async () => { throw new Error('query should not run'); } });
  await assert.rejects(() => denied.listClosureSuccessors({ authContext: { userId: 4, tokenVersion: '2' }, userPublicId: 'closing' }), (error) => error.statusCode === 403);
});

test('read service applies live Platform Admin and token-version authorization', async () => {
  const service = serviceFor({ actorRoles: ['platform_moderator'], execute: async () => { throw new Error('query should not run'); } });
  await assert.rejects(() => service.listUsers({ authContext: { userId: 4, tokenVersion: '2' } }), (error) => error.statusCode === 403);
});

test('Platform Admin actor quota runs only after a live active role and token version check', async () => {
  let consumed = 0;
  const coordinator = createAuthzTransactionCoordinator({
    dbGateway: { withTransaction: (work) => work({ execute: async (sql) => {
      if (sql.includes('FROM users WHERE id')) return [[{ id: 4, status: 'active', token_version: '2' }], []];
      return [[{ role_code: 'platform_admin' }], []];
    } }) },
    auditWriter: { record: async () => {} },
    policyEvaluator: evaluateAuthorization,
  });
  const limiter = createLivePlatformAdminActorLimiter({ coordinator, actorLimiter: (_req, _res, next) => { consumed += 1; next(); } });
  await limiter({ auth: { userId: 4, tokenVersion: '2' } }, {}, (error) => { if (error) throw error; });
  assert.equal(consumed, 1);
  const nonAdminCoordinator = createAuthzTransactionCoordinator({
    dbGateway: { withTransaction: (work) => work({ execute: async (sql) => sql.includes('FROM users WHERE id')
      ? [[{ id: 4, status: 'active', token_version: '2' }], []]
      : [[{ role_code: 'platform_moderator' }], []] }) },
    auditWriter: { record: async () => {} },
    policyEvaluator: evaluateAuthorization,
  });
  const nonAdminLimiter = createLivePlatformAdminActorLimiter({ coordinator: nonAdminCoordinator, actorLimiter: (_req, _res, next) => { consumed += 1; next(); } });
  await assert.rejects(() => nonAdminLimiter({ auth: { userId: 4, tokenVersion: '2' } }, {}, (error) => { if (error) throw error; }), (error) => error.statusCode === 403);
  assert.equal(consumed, 1);
});
