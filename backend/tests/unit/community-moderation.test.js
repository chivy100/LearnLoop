import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseContentReport, parseModerationAction, parsePageOffset } from '../../src/modules/community/community.schemas.js';
import { createCommunityService } from '../../src/modules/community/community.service.js';
import { createCommunityRouter, createPlatformModerationRouter } from '../../src/modules/community/community.routes.js';
import { evaluateAuthorization } from '../../src/modules/trust-governance/permission-policy.js';

const AUTH = Object.freeze({ userId: 7, tokenVersion: '1' });
function fixture({ role = 'group_moderator', platformRoles = [], execute = async () => [[], []] } = {}) {
  const tx = { execute };
  const group = { id: 11, public_id: 'group-a', organization_id: null, visibility: 'public', status: 'active' };
  const liveContext = {
    user: { id: 7, status: 'active', tokenVersion: '1', platformRoles },
    orgScope: null,
    community: { group, groupMembership: { id: 17, study_group_id: 11, user_id: 7, role_code: role, status: 'active' } },
  };
  const auditEvents = [];
  const coordinator = {};
  const auditWriter = { async record(event) { auditEvents.push(event); } };
  coordinator.runAuthorizedTransaction = async (options) => {
    const result = await options.action({ tx, liveContext });
    if (options.auditEvent) await auditWriter.record(options.auditEvent);
    return result;
  };
  const dbGateway = { withTransaction: async (fn) => fn(tx), withConnection: async (fn) => fn(tx) };
  return { service: createCommunityService({ dbGateway, coordinator, auditWriter }), auditEvents, tx, liveContext };
}

// The queue may only ask whether the viewer sent the report; the answer is yes or no.
const withoutViewerCheck = (sql) => sql.replace('cr.reporter_user_id <=> ? AS reportedByMe', '');

test('report parser enforces a single target and rejects unapproved fields', () => {
  assert.deepEqual(parseContentReport({ groupId: 'group-a', postId: '41', reasonCategory: 'spam' }), {
    groupPublicId: 'group-a', targetType: 'post', targetId: '41', reasonCategory: 'spam', details: null,
  });
  assert.throws(() => parseContentReport({ groupId: 'group-a', postId: 41, commentId: 42, reasonCategory: 'spam' }), (error) => error.statusCode === 422);
  assert.throws(() => parseContentReport({ groupId: 'group-a', postId: 41, reasonCategory: 'SPAM' }), (error) => error.statusCode === 422);
  assert.throws(() => parseContentReport({ groupId: 'group-a', postId: 41, reasonCategory: 'spam', reporterUserId: 7 }), (error) => error.statusCode === 422);
  assert.deepEqual(parseModerationAction({ action: 'hide', moderatorReason: 'Repeated harassment' }), { action: 'hide', moderatorReason: 'Repeated harassment' });
  assert.throws(() => parseModerationAction({ action: 'purge', moderatorReason: 'reason' }), (error) => error.statusCode === 422);
});

test('queue offset accepts only non-negative safe integers', () => {
  assert.equal(parsePageOffset(undefined), 0);
  assert.equal(parsePageOffset('20'), 20);
  assert.throws(() => parsePageOffset('-1'), (error) => error.statusCode === 422);
  assert.throws(() => parsePageOffset('1.5'), (error) => error.statusCode === 422);
  assert.throws(() => parsePageOffset('9007199254740992'), (error) => error.statusCode === 422);
});

test('active member report inserts target and group linkage in one authorized transaction', async () => {
  const statements = [];
  const { service, auditEvents } = fixture({ role: 'member', execute: async (sql, params) => {
    statements.push({ sql, params });
    if (sql.startsWith('SELECT id FROM community_posts')) return [[{ id: 41 }], []];
    if (sql.startsWith('INSERT INTO content_reports')) return [{ insertId: 91 }, []];
    return [[], []];
  } });
  const result = await service.reportContent({ authContext: AUTH, payload: { groupId: 'group-a', postId: '41', reasonCategory: 'spam', details: 'Repeated spam' }, requestId: 'req-1' });
  assert.deepEqual(result, { statusCode: 201, data: { reportId: 91, status: 'open' } });
  const insert = statements.find((entry) => entry.sql.startsWith('INSERT INTO content_reports'));
  assert.match(insert.sql, /reporter_user_id, study_group_id, post_id, reason_code, reason_detail/u);
  assert.equal(insert.params[0], AUTH.userId);
  assert.equal(auditEvents[0].actionCode, 'COMMUNITY_CONTENT_REPORTED');
});

test('duplicate active report maps unique-index violation to 409', async () => {
  const { service } = fixture({ role: 'member', execute: async (sql) => {
    if (sql.startsWith('SELECT id FROM community_posts')) return [[{ id: 41 }], []];
    if (sql.startsWith('INSERT INTO content_reports')) throw Object.assign(new Error('duplicate'), { errno: 1062, code: 'ER_DUP_ENTRY' });
    return [[], []];
  } });
  await assert.rejects(service.reportContent({ authContext: AUTH, payload: { groupId: 'group-a', postId: 41, reasonCategory: 'spam' } }), (error) => error.statusCode === 409 && error.code === 'DUPLICATE_OPEN_REPORT');
});

test('group queue is restricted to owner/moderator and does not select reporter identity', async () => {
  let query = '';
  const { service } = fixture({ execute: async (sql) => { query = sql; return [[{ reportId: 91 }], []]; } });
  const result = await service.groupModerationQueue({ authContext: AUTH, groupPublicId: 'group-a' });
  assert.equal(result.items[0].reportId, 91);
  assert.deepEqual(result.pagination, { limit: 20, offset: 0, hasMore: false, overdueTotal: 0 });
  assert.match(query, /cr\.study_group_id = \?/u);
  assert.doesNotMatch(withoutViewerCheck(query), /reporter_user_id|reporterEmail/u);
  const denied = fixture({ role: 'member' }).service;
  await assert.rejects(denied.groupModerationQueue({ authContext: AUTH, groupPublicId: 'group-a' }), (error) => error.statusCode === 403);
});

test('group moderation queue uses deleted-author fallback and exposes no sender identity', async () => {
  let query = '';
  const { service } = fixture({ execute: async (sql) => {
    if (!sql.includes('COUNT(*)')) query = sql;
    return [[{
      reportId: 91, targetType: 'post', targetId: 41, contentTitle: 'Preserved title',
      contentBody: 'Preserved body', authorDisplayName: '[Deleted User]', status: 'open',
    }], []];
  } });
  const result = await service.groupModerationQueue({ authContext: AUTH, groupPublicId: 'group-a' });
  assert.equal(result.items[0].authorDisplayName, '[Deleted User]');
  assert.equal(result.items[0].contentBody, 'Preserved body');
  assert.match(query, /CASE WHEN pu\.status = 'disabled_pseudonymized' THEN '\[Deleted User\]'/u);
  assert.match(query, /CASE WHEN cu\.status = 'disabled_pseudonymized' THEN '\[Deleted User\]'/u);
  const selectProjection = withoutViewerCheck(query).split(/\bFROM\b/iu)[0];
  assert.doesNotMatch(selectProjection, /reporter_user_id|author_user_id|email_normalized|email_display|private_profile/iu);
  assert.doesNotMatch(withoutViewerCheck(query), /reporter_user_id|email_normalized|email_display|private_profile/iu);
  assert.doesNotMatch(query, /^\s*(INSERT|UPDATE|DELETE)\b/iu);
  assert.equal(Object.hasOwn(result.items[0], 'senderId'), false);
  assert.equal(Object.hasOwn(result.items[0], 'email'), false);
});

test('a group learns that the platform decided, never which platform moderator', async () => {
  const row = (decisionScope) => ({ reportId: 91, decision: 'warn_author', decisionScope, assigneeName: 'Someone', decidedByName: 'Someone' });
  const read = async (decisionScope) => (await fixture({ execute: async () => [[row(decisionScope)], []] }).service.groupModerationQueue({ authContext: AUTH, groupPublicId: 'group-a', search: { view: 'history' } })).items[0];
  const byPlatform = await read('platform_moderator');
  assert.deepEqual([byPlatform.decidedByPlatform, byPlatform.decidedByName, byPlatform.assigneeName], [true, null, null]);
  const byGroup = await read('group_owner');
  assert.deepEqual([byGroup.decidedByPlatform, byGroup.decidedByName, byGroup.assigneeName], [false, 'Someone', 'Someone']);
});

test('report action atomically changes content, report state, immutable action and audit event', async () => {
  const statements = [];
  const { service, auditEvents } = fixture({ execute: async (sql, params) => {
    statements.push({ sql, params });
    if (sql.includes('FROM content_reports') && sql.includes('FOR UPDATE')) return [[{ id: 91, study_group_id: 11, post_id: 41, comment_id: null, status: 'open' }], []];
    if (sql.startsWith('SELECT id, visibility_status FROM community_posts')) return [[{ id: 41, visibility_status: 'visible' }], []];
    return [{ affectedRows: 1, insertId: 101 }, []];
  } });
  const result = await service.moderateReport({ authContext: AUTH, groupPublicId: 'group-a', reportId: 91, payload: { action: 'hide', moderatorReason: 'Violates group rules' }, requestId: 'req-2' });
  assert.equal(result.data.visibilityStatus, 'hidden_by_mod');
  assert.ok(statements.some(({ sql }) => sql.startsWith('UPDATE community_posts')));
  assert.ok(statements.some(({ sql }) => sql.startsWith('UPDATE content_reports')));
  assert.ok(statements.some(({ sql }) => sql.startsWith('INSERT INTO moderation_actions')));
  assert.equal(auditEvents[0].actionCode, 'COMMUNITY_MODERATION_HIDE');
});

test('platform queue requests the existing platform role allowlist', async () => {
  let criteria;
  const tx = { async execute() { return [[], []]; } };
  const service = createCommunityService({
    dbGateway: { withTransaction: async (fn) => fn(tx), withConnection: async (fn) => fn(tx) },
    coordinator: { async runAuthorizedTransaction(options) { criteria = options.authzCriteria; return options.action({ tx, liveContext: { user: { id: 7, status: 'active', tokenVersion: '1', platformRoles: ['platform_moderator'] }, orgScope: null, community: { group: null, groupMembership: null } } }); } },
    auditWriter: { record: async () => {} },
  });
  const result = await service.platformModerationQueue({ authContext: AUTH });
  assert.deepEqual(criteria.requiredPlatformRoles, ['platform_moderator']);
  assert.deepEqual(result.pagination, { limit: 20, offset: 0, hasMore: false, overdueTotal: 0 });
});

test('platform moderation queue displays deleted-author fallback, preserves active authors and records, and excludes reporter PII and suspended orgs', async () => {
  const executed = [];
  let criteria;
  const tx = {
    async execute(sql, params) {
      executed.push({ sql, params });
      return [[
        {
          reportId: 201,
          groupPublicId: 'group-pub',
          targetType: 'post',
          targetId: 41,
          reasonCategory: 'harassment',
          details: 'Escalated thread review',
          status: 'escalated',
          createdAt: '2026-12-20T00:00:00.000Z',
          contentTitle: 'Preserved escalated title',
          contentBody: 'Preserved escalated body',
          authorDisplayName: '[Deleted User]',
          visibilityStatus: 'visible',
        },
        {
          reportId: 202,
          groupPublicId: 'group-pub',
          targetType: 'comment',
          targetId: 52,
          reasonCategory: 'spam',
          details: 'Active author comment',
          status: 'escalated',
          createdAt: '2026-12-20T00:01:00.000Z',
          contentTitle: '',
          contentBody: 'Preserved active comment',
          authorDisplayName: 'Active Member',
          visibilityStatus: 'visible',
        },
      ], []];
    },
  };
  const service = createCommunityService({
    dbGateway: { withTransaction: async (fn) => fn(tx), withConnection: async (fn) => fn(tx) },
    coordinator: {
      async runAuthorizedTransaction(options) {
        criteria = options.authzCriteria;
        return options.action({
          tx,
          liveContext: {
            user: { id: 7, status: 'active', tokenVersion: '1', platformRoles: ['platform_moderator'] },
            orgScope: null,
            community: { group: null, groupMembership: null },
          },
        });
      },
    },
    auditWriter: { record: async () => { throw new Error('Read-only queue must not write audit events'); } },
  });

  const result = await service.platformModerationQueue({ authContext: AUTH, limit: 20, offset: 0 });
  assert.deepEqual(criteria.requiredPlatformRoles, ['platform_moderator']);
  assert.equal(result.items.length, 2);
  assert.equal(result.items[0].authorDisplayName, '[Deleted User]');
  assert.equal(result.items[0].contentTitle, 'Preserved escalated title');
  assert.equal(result.items[0].contentBody, 'Preserved escalated body');
  assert.equal(result.items[0].status, 'escalated');
  assert.equal(result.items[1].authorDisplayName, 'Active Member');
  assert.equal(result.items[1].contentBody, 'Preserved active comment');
  for (const item of result.items) {
    assert.equal(Object.hasOwn(item, 'reporterUserId'), false);
    assert.equal(Object.hasOwn(item, 'reporterEmail'), false);
    assert.equal(Object.hasOwn(item, 'senderId'), false);
    assert.equal(Object.hasOwn(item, 'email'), false);
    assert.equal(Object.hasOwn(item, 'authorUserId'), false);
  }
  assert.equal(executed.length, 2, 'the page, then the overdue count');
  const query = executed[0].sql;
  const selectProjection = withoutViewerCheck(query).split(/\bFROM\b/iu)[0];
  assert.match(query, /CASE WHEN pu\.status = 'disabled_pseudonymized' THEN '\[Deleted User\]' ELSE pu\.display_name END/u);
  assert.match(query, /CASE WHEN cu\.status = 'disabled_pseudonymized' THEN '\[Deleted User\]' ELSE cu\.display_name END/u);
  assert.match(query, /cr\.status = 'escalated'/u);
  assert.match(query, /o\.status = 'approved'/u);
  assert.doesNotMatch(selectProjection, /reporter_user_id|author_user_id|email_normalized|email_display|private_profile/iu);
  assert.doesNotMatch(withoutViewerCheck(query), /reporter_user_id|email_normalized|email_display|private_profile/iu);
  assert.doesNotMatch(query, /^\s*(INSERT|UPDATE|DELETE)\b/iu);
});

test('router mounts scoped group and platform moderation endpoints', () => {
  const auth = (_req, _res, next) => next();
  const communityService = { charter: () => ({}), createGroup: async () => ({}), platformModerationQueue: async () => [] };
  const community = createCommunityRouter({ communityService, authenticateMiddleware: auth });
  const platform = createPlatformModerationRouter({ communityService, authenticateMiddleware: auth });
  const routes = (router) => router.stack.filter((layer) => layer.route).map((layer) => `${Object.keys(layer.route.methods)[0].toUpperCase()} ${layer.route.path}`);
  assert.ok(routes(community).includes('POST /reports'));
  assert.ok(routes(community).includes('GET /groups/:groupId/moderation-queue'));
  assert.ok(routes(community).includes('POST /groups/:groupId/reports/:reportId/action'));
  assert.ok(routes(platform).includes('GET /moderation-queue'));
  assert.ok(routes(platform).includes('POST /reports/:reportId/action'));
});

test('cross-group Group Mod is denied with 403 on queue and report actions', async () => {
  const memberships = new Map([
    ['group-a', { id: 17, study_group_id: 11, user_id: 7, role_code: 'group_moderator', status: 'active' }],
    ['group-b', { id: 27, study_group_id: 22, user_id: 7, role_code: 'member', status: 'active' }],
  ]);
  const groups = new Map([
    ['group-a', { id: 11, public_id: 'group-a', organization_id: null, visibility: 'public', status: 'active' }],
    ['group-b', { id: 22, public_id: 'group-b', organization_id: null, visibility: 'public', status: 'active' }],
  ]);
  const executed = [];
  const tx = {
    async execute(sql, params) {
      executed.push({ sql, params });
      if (sql.includes('FROM study_groups WHERE public_id = ?')) return [[groups.get(params[0])].filter(Boolean), []];
      if (sql.includes('FROM study_groups WHERE id = ?')) return [[Array.from(groups.values()).find((g) => g.id === params[0])].filter(Boolean), []];
      if (sql.includes('FROM group_memberships WHERE study_group_id = ? AND user_id = ?')) {
        const match = Array.from(memberships.values()).find((m) => m.study_group_id === params[0] && m.user_id === params[1]);
        return [match ? [match] : [], []];
      }
      if (sql.includes('FROM users WHERE id = ?')) return [[{ id: 7, status: 'active', token_version: '1' }], []];
      return [[], []];
    },
  };
  const service = createCommunityService({
    dbGateway: { withTransaction: async (fn) => fn(tx), withConnection: async (fn) => fn(tx) },
    coordinator: {
      async runAuthorizedTransaction(options) {
        const loaded = await options.loadContext(tx);
        evaluateAuthorization({ ...options.authzCriteria, user: loaded.user, orgScope: loaded.orgScope });
        const liveContext = await options.lockAuthorizedResources({ tx, liveContext: loaded });
        return options.action({ tx, liveContext });
      },
    },
    auditWriter: { record: async () => { throw new Error('Denied cross-group request must not write audit'); } },
  });

  await assert.rejects(
    service.groupModerationQueue({ authContext: AUTH, groupPublicId: 'group-b' }),
    (error) => error.statusCode === 403 && error.code === 'FORBIDDEN',
  );
  await assert.rejects(
    service.moderateReport({ authContext: AUTH, groupPublicId: 'group-b', reportId: 99, payload: { action: 'hide', moderatorReason: 'Cross group attempt' } }),
    (error) => error.statusCode === 403 && error.code === 'FORBIDDEN',
  );
  assert.ok(executed.every(({ sql }) => !/^\s*(INSERT|UPDATE|DELETE)\b/iu.test(sql)));

  // Non-member in group-c is also denied with 403 even when moderating group-a.
  groups.set('group-c', { id: 33, public_id: 'group-c', organization_id: null, visibility: 'public', status: 'active' });
  await assert.rejects(
    service.groupModerationQueue({ authContext: AUTH, groupPublicId: 'group-c' }),
    (error) => error.statusCode === 403 && error.code === 'FORBIDDEN',
  );
  await assert.rejects(
    service.moderateReport({ authContext: AUTH, groupPublicId: 'group-c', reportId: 100, payload: { action: 'dismiss', moderatorReason: 'Cross group non-member' } }),
    (error) => error.statusCode === 403 && error.code === 'FORBIDDEN',
  );
});

test('platform moderator cannot re-escalate an escalated report or act on an open report (409)', async () => {
  const reports = new Map([
    [201, { id: 201, study_group_id: 11, post_id: 41, comment_id: null, status: 'escalated', group_public_id: 'group-a' }],
    [202, { id: 202, study_group_id: 11, post_id: 42, comment_id: null, status: 'open', group_public_id: 'group-a' }],
  ]);
  const mutations = [];
  const { service } = fixture({
    role: 'member',
    platformRoles: ['platform_moderator'],
    execute: async (sql, params) => {
      if (/^\s*(INSERT|UPDATE|DELETE)\b/iu.test(sql)) mutations.push({ sql, params });
      if (sql.includes('SELECT sg.public_id FROM content_reports cr')) {
        const found = reports.get(params[0]);
        return [found ? [{ public_id: found.group_public_id }] : [], []];
      }
      if (sql.includes('FROM content_reports') && sql.includes('FOR UPDATE')) {
        const found = reports.get(params[0]);
        return [found ? [found] : [], []];
      }
      return [[], []];
    },
  });

  await assert.rejects(
    service.moderateReport({
      authContext: AUTH,
      reportId: 201,
      platform: true,
      payload: { action: 'escalate', moderatorReason: 'Trying to re-escalate' },
      requestId: 'req-reescalate',
    }),
    (error) => error.statusCode === 409 && error.code === 'STATE_CONFLICT',
  );
  await assert.rejects(
    service.moderateReport({
      authContext: AUTH,
      reportId: 202,
      platform: true,
      payload: { action: 'hide', moderatorReason: 'Bypassing escalation' },
      requestId: 'req-open',
    }),
    (error) => error.statusCode === 409 && error.code === 'STATE_CONFLICT',
  );
  assert.deepEqual(mutations, []);
});

test('non-platform user is denied platform moderation queue and actions with 403', async () => {
  let reportLookupAttempted = false;
  const tx = {
    async execute(sql) {
      if (sql.includes('FROM users WHERE id = ?')) return [[{ id: 7, status: 'active', token_version: '1' }], []];
      if (sql.includes('FROM platform_role_grants')) return [[{ role_code: 'learner' }], []];
      if (sql.includes('FROM content_reports')) {
        reportLookupAttempted = true;
        return [[{ public_id: 'group-a' }], []];
      }
      return [[], []];
    },
  };
  const service = createCommunityService({
    dbGateway: { withTransaction: async (fn) => fn(tx), withConnection: async (fn) => fn(tx) },
    coordinator: {
      async runAuthorizedTransaction(options) {
        const loaded = await options.loadContext(tx);
        evaluateAuthorization({ ...options.authzCriteria, user: loaded.user, orgScope: loaded.orgScope });
        const liveContext = await options.lockAuthorizedResources({ tx, liveContext: loaded });
        evaluateAuthorization({ ...options.authzCriteria, user: liveContext.user, orgScope: liveContext.orgScope });
        return options.action({ tx, liveContext });
      },
    },
    auditWriter: { record: async () => { throw new Error('Denied platform request must not write audit'); } },
  });

  await assert.rejects(
    service.platformModerationQueue({ authContext: AUTH }),
    (error) => error.statusCode === 403 && error.code === 'FORBIDDEN',
  );
  await assert.rejects(
    service.moderateReport({
      authContext: AUTH,
      reportId: 201,
      platform: true,
      payload: { action: 'dismiss', moderatorReason: 'Not a platform mod' },
    }),
    (error) => error.statusCode === 403 && error.code === 'FORBIDDEN',
  );
  assert.equal(reportLookupAttempted, false);
});

test('moderation queues use pageSize + 1 lookahead pagination for exact and overflow pages', async () => {
  const mkRows = (count) => Array.from({ length: count }, (_, idx) => ({ reportId: idx + 1 }));

  // Group moderation queue: exact pageSize (2 rows) -> hasMore: false
  const groupParams = [];
  const groupExact = fixture({
    execute: async (_sql, params) => {
      if (!_sql.includes('COUNT(*)')) groupParams.push(params);
      return [mkRows(2), []];
    },
  });
  const groupExactRes = await groupExact.service.groupModerationQueue({ authContext: AUTH, groupPublicId: 'group-a', limit: 2, offset: 0 });
  assert.equal(groupParams[0][2], 3);
  assert.equal(groupExactRes.items.length, 2);
  assert.deepEqual(groupExactRes.pagination, { limit: 2, offset: 0, hasMore: false, overdueTotal: 0 });

  // Group moderation queue: pageSize + 1 (3 rows) -> sliced to 2 items, hasMore: true
  const groupOverflow = fixture({
    execute: async (_sql, params) => {
      if (!_sql.includes('COUNT(*)')) groupParams.push(params);
      return [mkRows(3), []];
    },
  });
  const groupOverflowRes = await groupOverflow.service.groupModerationQueue({ authContext: AUTH, groupPublicId: 'group-a', limit: 2, offset: 2 });
  assert.equal(groupParams[1][2], 3);
  assert.equal(groupParams[1][3], 2);
  assert.equal(groupOverflowRes.items.length, 2);
  assert.deepEqual(groupOverflowRes.items.map((item) => item.reportId), [1, 2]);
  assert.deepEqual(groupOverflowRes.pagination, { limit: 2, offset: 2, hasMore: true, overdueTotal: 0 });

  // Platform moderation queue: exact pageSize (2 rows) -> hasMore: false
  const platformParams = [];
  const platformExact = fixture({
    platformRoles: ['platform_moderator'],
    execute: async (_sql, params) => {
      if (!_sql.includes('COUNT(*)')) platformParams.push(params);
      return [mkRows(2), []];
    },
  });
  const platformExactRes = await platformExact.service.platformModerationQueue({ authContext: AUTH, limit: 2, offset: 0 });
  assert.equal(platformParams[0][1], 3);
  assert.equal(platformExactRes.items.length, 2);
  assert.deepEqual(platformExactRes.pagination, { limit: 2, offset: 0, hasMore: false, overdueTotal: 0 });

  // Platform moderation queue: pageSize + 1 (3 rows) -> sliced to 2 items, hasMore: true
  const platformOverflow = fixture({
    platformRoles: ['platform_moderator'],
    execute: async (_sql, params) => {
      if (!_sql.includes('COUNT(*)')) platformParams.push(params);
      return [mkRows(3), []];
    },
  });
  const platformOverflowRes = await platformOverflow.service.platformModerationQueue({ authContext: AUTH, limit: 2, offset: 4 });
  assert.equal(platformParams[1][1], 3);
  assert.equal(platformParams[1][2], 4);
  assert.equal(platformOverflowRes.items.length, 2);
  assert.deepEqual(platformOverflowRes.items.map((item) => item.reportId), [1, 2]);
  assert.deepEqual(platformOverflowRes.pagination, { limit: 2, offset: 4, hasMore: true, overdueTotal: 0 });
});

test('moderation_actions is insert-only and appends history across escalation and resolution', async () => {
  const actionRows = [];
  const allStatements = [];
  let reportStatus = 'open';
  let postVisibility = 'visible';
  const { service } = fixture({
    role: 'group_moderator',
    platformRoles: ['platform_moderator'],
    execute: async (sql, params) => {
      allStatements.push(sql);
      if (sql.includes('SELECT sg.public_id FROM content_reports cr')) return [[{ public_id: 'group-a' }], []];
      if (sql.includes('FROM content_reports') && sql.includes('FOR UPDATE')) {
        return [[{ id: 91, study_group_id: 11, post_id: 41, comment_id: null, status: reportStatus }], []];
      }
      if (sql.startsWith('SELECT id, visibility_status FROM community_posts')) {
        return [[{ id: 41, visibility_status: postVisibility }], []];
      }
      if (sql.startsWith('UPDATE community_posts')) {
        postVisibility = params[0];
        return [{ affectedRows: 1 }, []];
      }
      if (sql.startsWith('UPDATE content_reports')) {
        reportStatus = params[0];
        return [{ affectedRows: 1 }, []];
      }
      if (sql.startsWith('INSERT INTO moderation_actions')) {
        actionRows.push({
          id: actionRows.length + 1,
          reportId: params[0],
          scope: params[4],
          actionType: params[5],
          reason: params[6],
        });
        return [{ insertId: actionRows.length }, []];
      }
      return [[], []];
    },
  });

  const escalated = await service.moderateReport({
    authContext: AUTH,
    groupPublicId: 'group-a',
    reportId: 91,
    payload: { action: 'escalate', moderatorReason: 'Needs platform review' },
    requestId: 'req-hist-1',
  });
  assert.equal(escalated.data.status, 'escalated');

  const resolved = await service.moderateReport({
    authContext: AUTH,
    reportId: 91,
    platform: true,
    payload: { action: 'hide', moderatorReason: 'Confirmed violation' },
    requestId: 'req-hist-2',
  });
  assert.equal(resolved.data.status, 'resolved');
  assert.equal(resolved.data.visibilityStatus, 'hidden_by_mod');

  assert.equal(actionRows.length, 2);
  assert.deepEqual(actionRows[0], {
    id: 1, reportId: 91, scope: 'group_moderator', actionType: 'escalate_to_platform', reason: 'Needs platform review',
  });
  assert.deepEqual(actionRows[1], {
    id: 2, reportId: 91, scope: 'platform_moderator', actionType: 'hide_content', reason: 'Confirmed violation',
  });
  assert.ok(allStatements.every((sql) => !/\b(UPDATE|DELETE)\s+(?:FROM\s+)?moderation_actions\b/iu.test(sql)));

  const serviceSource = await readFile(new URL('../../src/modules/community/community.service.js', import.meta.url), 'utf8');
  assert.doesNotMatch(serviceSource, /\b(UPDATE|DELETE)\s+(?:FROM\s+)?moderation_actions\b/iu);
});

test('a moderator cannot clear a report about their own content', async () => {
  for (const action of ['dismiss', 'warn', 'restore']) {
    const statements = [];
    const { service } = fixture({ execute: async (sql) => {
      statements.push(sql);
      if (sql.includes('FROM content_reports') && sql.includes('FOR UPDATE')) return [[{ id: 91, study_group_id: 11, post_id: 41, comment_id: null, status: 'open' }], []];
      if (sql.startsWith('SELECT author_user_id FROM community_posts')) return [[{ author_user_id: AUTH.userId }], []];
      return [{ affectedRows: 1, insertId: 101 }, []];
    } });
    await assert.rejects(
      service.moderateReport({ authContext: AUTH, groupPublicId: 'group-a', reportId: 91, payload: { action, moderatorReason: 'My own post' } }),
      (error) => error.statusCode === 403 && error.code === 'FORBIDDEN',
    );
    assert.equal(statements.some((sql) => /^(UPDATE|INSERT)/u.test(sql)), false);
  }
});
