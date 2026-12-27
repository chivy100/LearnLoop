import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseCharterGatedAction,
  parseCreateGroup,
  parseGroupUpdate,
  parseModeratorRole,
  parseMembershipDecision,
  unicodeCharLength,
} from '../../src/modules/community/community.schemas.js';
import { createCommunityService } from '../../src/modules/community/community.service.js';
import { createCommunityRouter } from '../../src/modules/community/community.routes.js';

const AUTH = Object.freeze({ userId: 7, tokenVersion: '1' });

test('requires explicit charter acknowledgement and rejects mass assignment', () => {
  assert.throws(() => parseCreateGroup({ name: 'Study', topic: 'AI', visibility: 'public' }), (error) => error.code === 'VALIDATION_ERROR');
  assert.throws(() => parseCreateGroup({ name: 'Study', topic: 'AI', visibility: 'public', charterAcknowledged: true, status: 'archived' }), (error) => error.statusCode === 422);
  assert.throws(() => parseCharterGatedAction({ charterAcknowledged: false }), (error) => error.statusCode === 422);
});

test('validates visibility and organization scope without accepting unrelated org IDs', () => {
  assert.deepEqual(parseCreateGroup({ name: 'AI Study', topic: 'AI', visibility: 'public', charterAcknowledged: true }), {
    name: 'AI Study', topic: 'AI', description: null, visibility: 'public', organizationId: null, allowDuplicateName: false,
  });
  assert.throws(() => parseCreateGroup({ name: 'AI Study', topic: 'AI', visibility: 'org_restricted', charterAcknowledged: true }), (error) => error.statusCode === 422);
  assert.throws(() => parseCreateGroup({ name: 'AI Study', topic: 'AI', visibility: 'restricted', organizationId: 'org-public-id', charterAcknowledged: true }), (error) => error.statusCode === 422);
  assert.equal(parseCreateGroup({ name: 'AI Study', topic: 'AI', visibility: 'org_restricted', organizationId: 'org-public-id', charterAcknowledged: true }).organizationId, 'org-public-id');
});

test('keeps group role delegation within group-owner role vocabulary', () => {
  assert.equal(parseModeratorRole({ roleCode: 'group_moderator', charterAcknowledged: true }), 'group_moderator');
  assert.equal(parseModeratorRole({ roleCode: 'member', charterAcknowledged: true }), 'member');
  assert.throws(() => parseModeratorRole({ roleCode: 'platform_admin', charterAcknowledged: true }), (error) => error.statusCode === 422);
});

test('validates owner-only group changes and restricted membership decisions by allowlist', () => {
  assert.deepEqual(parseGroupUpdate({ topic: 'Learning', charterAcknowledged: true }), { topic: 'Learning' });
  assert.equal(parseMembershipDecision({ decision: 'approve', charterAcknowledged: true }), 'approve');
  assert.equal(parseMembershipDecision({ decision: 'reject', charterAcknowledged: true }), 'reject');
  assert.throws(() => parseMembershipDecision({ decision: 'active', charterAcknowledged: true }), (error) => error.statusCode === 422);
  assert.throws(() => parseGroupUpdate({ charterAcknowledged: true, visibility: 'public' }), (error) => error.statusCode === 422);
});

test('counts NFC-normalized Unicode code points for group text bounds', () => {
  assert.equal(unicodeCharLength('e\u0301'), 1);
  assert.equal(unicodeCharLength('Học tập 📚'), 9);
});

test('service uses locked owner role and rejects moderator assignment by another member', async () => {
  let targetUserLookup = false;
  const coordinator = {
    async runAuthorizedTransaction(options) {
      const tx = { async execute(sql) { if (sql.includes('SELECT id FROM users WHERE public_id')) targetUserLookup = true; return [[], []]; } };
      const context = {
        user: { id: AUTH.userId, status: 'active', tokenVersion: '1', platformRoles: [] },
        orgScope: null,
        community: {
          group: { id: 11, public_id: 'group-11', visibility: 'public', organization_id: null, status: 'active' },
          groupMembership: { id: 3, study_group_id: 11, user_id: AUTH.userId, role_code: 'member', status: 'active' },
        },
      };
      await options.action({ tx, liveContext: context });
    },
  };
  const service = createCommunityService({
    dbGateway: { withTransaction: async (fn) => fn({ execute: async () => [[], []] }), withConnection: async (fn) => fn({ execute: async () => [[], []] }) },
    coordinator,
    auditWriter: { record: async () => {} },
  });
  await assert.rejects(service.assignGroupModerator({
    authContext: AUTH,
    groupPublicId: 'group-11',
    userPublicId: 'user-22',
    payload: { roleCode: 'group_moderator', charterAcknowledged: true },
  }), (error) => error.statusCode === 403);
  assert.equal(targetUserLookup, false);
});

test('Group Owner can grant and revoke only the group-scoped moderator role', async () => {
  const updates = [];
  const context = {
    user: { id: AUTH.userId, status: 'active', tokenVersion: '1', platformRoles: [] },
    orgScope: null,
    community: {
      group: { id: 11, public_id: 'group-11', visibility: 'public', organization_id: null, status: 'active' },
      groupMembership: { id: 3, study_group_id: 11, user_id: AUTH.userId, role_code: 'group_owner', status: 'active' },
    },
  };
  const service = createCommunityService({
    dbGateway: { withTransaction: async (fn) => fn({ execute: async () => [[], []] }), withConnection: async (fn) => fn({ execute: async () => [[], []] }) },
    coordinator: { async runAuthorizedTransaction(options) {
      return options.action({ tx: { async execute(sql, params) {
        if (sql.includes('SELECT id FROM users WHERE public_id')) return [[{ id: 12 }], []];
        if (sql.includes('FROM group_memberships') && sql.includes('FOR UPDATE')) return [[{ id: 13, status: 'active', role_code: updates.at(-1) ?? 'member' }], []];
        if (sql.startsWith('UPDATE group_memberships SET role_code')) updates.push(params[0]);
        return [{ affectedRows: 1 }, []];
      } }, liveContext: context });
    } },
    auditWriter: { record: async () => {} },
  });
  const assigned = await service.assignGroupModerator({ authContext: AUTH, groupPublicId: 'group-11', userPublicId: 'user-12', payload: { roleCode: 'group_moderator', charterAcknowledged: true }, requestId: 'request-1' });
  const revoked = await service.assignGroupModerator({ authContext: AUTH, groupPublicId: 'group-11', userPublicId: 'user-12', payload: { roleCode: 'member', charterAcknowledged: true }, requestId: 'request-2' });
  assert.equal(assigned.data.roleCode, 'group_moderator');
  assert.equal(revoked.data.roleCode, 'member');
  assert.deepEqual(updates, ['group_moderator', 'member']);
});

test('public group DTO omits internal identifiers and creator identity', async () => {
  const coordinator = {
    async runAuthorizedTransaction(options) {
      const context = {
        user: { id: AUTH.userId, status: 'active', tokenVersion: '1', platformRoles: [] },
        orgScope: null,
        community: { group: { id: 11, public_id: 'group-11', visibility: 'public', organization_id: null, status: 'active', name: 'Study', topic: null, description: null }, groupMembership: null },
      };
      return options.action({ tx: { execute: async () => [[{ memberCount: 4 }], []] }, liveContext: context });
    },
  };
  const service = createCommunityService({
    dbGateway: { withTransaction: async (fn) => fn({ execute: async () => [[], []] }), withConnection: async (fn) => fn({ execute: async () => [[], []] }) },
    coordinator,
    auditWriter: { record: async () => {} },
  });
  const group = await service.getGroup({ authContext: AUTH, groupPublicId: 'group-11' });
  assert.deepEqual(group, { publicId: 'group-11', name: 'Study', topic: null, description: null, visibility: 'public', createdAt: null, status: 'active', organizationName: null, memberCount: 4, viewerRoleCode: null, membershipStatus: null });
  assert.equal(Object.hasOwn(group, 'id'), false);
  assert.equal(Object.hasOwn(group, 'organization_id'), false);
});

test('router mounts public charter and leaves protected routes behind auth middleware', () => {
  const auth = (_req, _res, next) => next();
  const service = { charter: () => ({ version: '1.0' }), createGroup: async () => ({ statusCode: 201, data: {} }) };
  const router = createCommunityRouter({ communityService: service, authenticateMiddleware: auth });
  const routes = router.stack.filter((layer) => layer.route).map((layer) => `${Object.keys(layer.route.methods)[0].toUpperCase()} ${layer.route.path}`);
  assert.ok(routes.includes('GET /charter'));
  assert.ok(routes.includes('POST /groups'));
  assert.ok(routes.includes('PATCH /groups/:groupId/members/:userId/role'));
  assert.ok(routes.includes('GET /groups/:groupId/members'));
  assert.ok(routes.includes('GET /groups/:groupId/posts'));
  assert.ok(routes.includes('POST /groups/:groupId/posts/:postId/comments'));
  assert.ok(routes.includes('PUT /groups/:groupId/items/:type/:id/reaction'));
});

function createMembersServiceFixture({ groupStatus = 'active', membership = { id: 3, study_group_id: 11, user_id: AUTH.userId, role_code: 'member', status: 'active' }, execute = async () => [[], []] } = {}) {
  let transactions = 0;
  const context = {
    user: { id: AUTH.userId, status: 'active', tokenVersion: '1', platformRoles: [] },
    orgScope: null,
    community: {
      group: { id: 11, public_id: 'group-11', visibility: 'public', organization_id: null, status: groupStatus },
      groupMembership: membership,
    },
  };
  const service = createCommunityService({
    dbGateway: { withTransaction: async (fn) => fn({ execute }), withConnection: async (fn) => fn({ execute }) },
    coordinator: {
      async runAuthorizedTransaction(options) {
        transactions += 1;
        return options.action({ tx: { execute }, liveContext: context });
      },
    },
    auditWriter: { record: async () => { throw new Error('Read-only listGroupMembers must not write audit events'); } },
  });
  return { service, getTransactions: () => transactions };
}

test('listGroupMembers bounds SQL pagination with lookahead and computes exact hasMore in one query', async () => {
  const calls = [];
  const defaultFixture = createMembersServiceFixture({
    execute: async (sql, params) => {
      calls.push({ sql, params });
      return [[{ publicId: 'u-1', displayName: 'Alice', roleCode: 'group_owner' }], []];
    },
  });
  const defaultResult = await defaultFixture.service.listGroupMembers({ authContext: AUTH, groupPublicId: 'group-11' });
  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /\bLIMIT \? OFFSET \?/u);
  assert.deepEqual(calls[0].params, [11, 21, 0]);
  assert.deepEqual(defaultResult, {
    items: [{ publicId: 'u-1', displayName: 'Alice', roleCode: 'group_owner' }],
    pagination: { limit: 20, offset: 0, hasMore: false },
  });

  const exactCalls = [];
  const exactFixture = createMembersServiceFixture({
    execute: async (sql, params) => {
      exactCalls.push({ sql, params });
      return [[
        { publicId: 'u-1', displayName: 'Alice', roleCode: 'group_owner' },
        { publicId: 'u-2', displayName: 'Bob', roleCode: 'member' },
      ], []];
    },
  });
  const exactResult = await exactFixture.service.listGroupMembers({ authContext: AUTH, groupPublicId: 'group-11', limit: '2', offset: '0' });
  assert.equal(exactCalls.length, 1);
  assert.deepEqual(exactCalls[0].params, [11, 3, 0]);
  assert.equal(exactResult.items.length, 2);
  assert.deepEqual(exactResult.pagination, { limit: 2, offset: 0, hasMore: false });

  const overflowCalls = [];
  const overflowFixture = createMembersServiceFixture({
    execute: async (sql, params) => {
      overflowCalls.push({ sql, params });
      return [[
        { publicId: 'u-3', displayName: 'Cara', roleCode: 'member' },
        { publicId: 'u-4', displayName: 'Dan', roleCode: 'member' },
        { publicId: 'u-5', displayName: 'Eve', roleCode: 'member' },
      ], []];
    },
  });
  const overflowResult = await overflowFixture.service.listGroupMembers({ authContext: AUTH, groupPublicId: 'group-11', limit: 2, offset: 2 });
  assert.equal(overflowCalls.length, 1);
  assert.deepEqual(overflowCalls[0].params, [11, 3, 2]);
  assert.deepEqual(overflowResult.items.map((item) => item.publicId), ['u-3', 'u-4']);
  assert.deepEqual(overflowResult.pagination, { limit: 2, offset: 2, hasMore: true });
});

test('listGroupMembers rejects invalid pagination parameters before opening a transaction', async () => {
  const { service, getTransactions } = createMembersServiceFixture();
  for (const limit of [0, 101, 'abc', null]) {
    await assert.rejects(
      service.listGroupMembers({ authContext: AUTH, groupPublicId: 'group-11', limit }),
      (error) => error.statusCode === 422 && error.code === 'VALIDATION_ERROR',
    );
  }
  for (const offset of ['-1', '1.5', null]) {
    await assert.rejects(
      service.listGroupMembers({ authContext: AUTH, groupPublicId: 'group-11', offset }),
      (error) => error.statusCode === 422 && error.code === 'VALIDATION_ERROR',
    );
  }
  assert.equal(getTransactions(), 0);
});

test('listGroupMembers applies read-time deleted-user fallback in SELECT and ORDER BY without PII', async () => {
  let executedSql = '';
  const { service } = createMembersServiceFixture({
    execute: async (sql) => {
      executedSql = sql;
      return [[
        { publicId: 'u-owner', displayName: 'Owner', roleCode: 'group_owner' },
        { publicId: 'u-deleted', displayName: '[Deleted User]', roleCode: 'member' },
      ], []];
    },
  });
  const result = await service.listGroupMembers({ authContext: AUTH, groupPublicId: 'group-11' });
  assert.match(executedSql, /^\s*SELECT\b/iu);
  assert.doesNotMatch(executedSql, /\b(INSERT|UPDATE|DELETE)\b/iu);
  const selectPart = executedSql.split(/\bFROM\b/iu)[0];
  const orderByPart = executedSql.split(/\bORDER BY\b/iu)[1];
  const fallbackExpr = /CASE WHEN u\.status = 'disabled_pseudonymized' THEN '\[Deleted User\]' ELSE u\.display_name END/u;
  assert.match(selectPart, fallbackExpr);
  assert.match(orderByPart, fallbackExpr);
  assert.doesNotMatch(executedSql, /email_normalized|email_display|password_hash|reporter_user_id/iu);
  assert.equal(result.items[1].displayName, '[Deleted User]');
  for (const item of result.items) {
    assert.deepEqual(Object.keys(item).sort(), ['displayName', 'publicId', 'roleCode']);
  }
});

test('listGroupMembers needs an active membership, and an archived group stays readable for its members', async () => {
  for (const membership of [null, { id: 3, study_group_id: 11, user_id: AUTH.userId, role_code: 'member', status: 'left' }]) {
    const { service } = createMembersServiceFixture({ membership });
    await assert.rejects(
      service.listGroupMembers({ authContext: AUTH, groupPublicId: 'group-11' }),
      (error) => error.statusCode === 403 && error.code === 'FORBIDDEN',
    );
  }
  const archived = createMembersServiceFixture({ groupStatus: 'archived' });
  assert.deepEqual((await archived.service.listGroupMembers({ authContext: AUTH, groupPublicId: 'group-11' })).items, []);
  const archivedOutsider = createMembersServiceFixture({ groupStatus: 'archived', membership: null });
  await assert.rejects(archivedOutsider.service.listGroupMembers({ authContext: AUTH, groupPublicId: 'group-11' }), (error) => error.statusCode === 404 || error.statusCode === 403);
});

test('GET /groups/:groupId/members forwards query pagination to listGroupMembers', async () => {
  const received = [];
  const auth = (_req, _res, next) => next();
  const communityService = {
    charter: () => ({ version: '1.0' }),
    createGroup: async () => ({ statusCode: 201, data: {} }),
    listGroupMembers: async (args) => {
      received.push(args);
      return { items: [], pagination: { limit: 10, offset: 5, hasMore: false } };
    },
  };
  const router = createCommunityRouter({ communityService, authenticateMiddleware: auth });
  const layer = router.stack.find((item) => item.route?.path === '/groups/:groupId/members' && item.route.methods.get);
  assert.ok(layer);
  const handler = layer.route.stack.at(-1).handle;
  let capturedStatus = null;
  let capturedBody = null;
  const res = {
    status(code) { capturedStatus = code; return this; },
    json(body) { capturedBody = body; return this; },
  };
  await handler(
    { auth: AUTH, params: { groupId: 'group-11' }, query: { limit: '10', offset: '5' }, requestId: 'req-members-1' },
    res,
  );
  assert.deepEqual(received, [{ authContext: AUTH, groupPublicId: 'group-11', limit: '10', offset: '5' }]);
  assert.equal(capturedStatus, 200);
  assert.deepEqual(capturedBody.data, { items: [], pagination: { limit: 10, offset: 5, hasMore: false } });
});

test('lists pending join requests only for the owner of a Restricted group', async () => {
  const run = async ({ role = 'group_owner', visibility = 'restricted' } = {}) => {
    const calls = [];
    const tx = { async execute(sql, params) { calls.push({ sql, params }); return [[{ publicId: 'user-22', displayName: 'Waiting', requestedAt: 't' }, { publicId: 'user-23', displayName: 'Next', requestedAt: 't' }], []]; } };
    const service = createCommunityService({
      dbGateway: { withTransaction: async (fn) => fn(tx), withConnection: async (fn) => fn(tx) },
      coordinator: { async runAuthorizedTransaction(options) {
        return options.action({ tx, liveContext: {
          user: { id: AUTH.userId, status: 'active', tokenVersion: '1', platformRoles: [] }, orgScope: null,
          community: { group: { id: 11, public_id: 'group-11', visibility, organization_id: null, status: 'active' }, groupMembership: { id: 3, role_code: role, status: 'active' } },
        } });
      } },
      auditWriter: { record: async () => {} },
    });
    return { result: await service.listJoinRequests({ authContext: AUTH, groupPublicId: 'group-11', limit: '1' }), calls };
  };
  const { result, calls } = await run();
  assert.deepEqual(result.items.map((item) => item.publicId), ['user-22']);
  assert.deepEqual(result.pagination, { limit: 1, offset: 0, hasMore: true });
  assert.match(calls[0].sql, /gm\.status = 'pending' AND u\.status = 'active'/u);
  assert.deepEqual(calls[0].params, [11, 2, 0]);
  await assert.rejects(run({ role: 'group_moderator' }), (error) => error.statusCode === 403);
  await assert.rejects(run({ role: 'member' }), (error) => error.statusCode === 403);
  await assert.rejects(run({ visibility: 'public' }), (error) => error.statusCode === 409);
});
