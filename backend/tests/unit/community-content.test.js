import test from 'node:test';
import assert from 'node:assert/strict';
import { parseComment, parsePost, parseReaction, unicodeCharLength } from '../../src/modules/community/community.schemas.js';
import { createCommunityService } from '../../src/modules/community/community.service.js';

const AUTH = Object.freeze({ userId: 5, tokenVersion: '2' });
const GROUP = Object.freeze({ id: 9, public_id: 'group-public', name: 'Study', description: null, visibility: 'public', status: 'active' });
const MEMBER_CONTEXT = Object.freeze({
  user: { id: 5, status: 'active', tokenVersion: '2', platformRoles: [] },
  orgScope: null,
  community: { group: GROUP, groupMembership: { id: 19, study_group_id: 9, user_id: 5, role_code: 'member', status: 'active' } },
});

function serviceWithCoordinator({ execute, context = MEMBER_CONTEXT }) {
  const coordinator = {
    async runAuthorizedTransaction(options) {
      return options.action({ tx: { execute }, liveContext: context });
    },
  };
  return createCommunityService({
    dbGateway: { withTransaction: async (fn) => fn({ execute }), withConnection: async (fn) => fn({ execute }) },
    coordinator,
    auditWriter: { record: async () => {} },
  });
}

test('applies NFC code-point bounds and exact post/comment limits', () => {
  const emojiAndVietnamese = 'Học tập 📚';
  assert.equal(unicodeCharLength(emojiAndVietnamese), 9);
  assert.equal(parsePost({ postType: 'discussion', title: 'Hỏi đáp', body: 'x'.repeat(5000), charterAcknowledged: true }).body.length, 5000);
  assert.equal(parseComment({ body: 'x'.repeat(1500), charterAcknowledged: true }).body.length, 1500);
  assert.throws(() => parsePost({ postType: 'discussion', title: 'Q', body: 'x'.repeat(5001), charterAcknowledged: true }), (error) => error.code === 'CHARACTER_LIMIT_EXCEEDED');
  assert.throws(() => parseComment({ body: 'x'.repeat(1501), charterAcknowledged: true }), (error) => error.code === 'CHARACTER_LIMIT_EXCEEDED');
});

test('allows only the four positive reaction values', () => {
  for (const [reactionType, storedType] of [['LIKE', 'like'], ['HELPFUL', 'helpful'], ['INSIGHTFUL', 'insightful'], ['THANKS', 'thanks']]) {
    assert.equal(parseReaction({ reactionType, charterAcknowledged: true }), storedType);
  }
  for (const reactionType of ['downvote', 'love', 'admin']) {
    assert.throws(() => parseReaction({ reactionType, charterAcknowledged: true }), (error) => error.code === 'INVALID_REACTION_TYPE');
  }
});

test('rejects a reply to depth-two comment before insert', async () => {
  const statements = [];
  const service = serviceWithCoordinator({ execute: async (sql) => {
    statements.push(sql);
    if (sql.includes('FROM community_posts WHERE id')) return [[{ id: 101 }], []];
    if (sql.includes('FROM post_comments WHERE id')) return [[{ id: 201, depth: 2 }], []];
    return [{ insertId: 301 }, []];
  } });
  await assert.rejects(service.createComment({
    authContext: AUTH,
    groupPublicId: GROUP.public_id,
    postId: 101,
    payload: { body: 'Third level', parentCommentId: 201, charterAcknowledged: true },
  }), (error) => error.statusCode === 422 && error.code === 'COMMENT_DEPTH_EXCEEDED');
  assert.equal(statements.some((sql) => sql.startsWith('INSERT INTO post_comments')), false);
});

test('thread loader fetches posts and comments in at most two SQL statements', async () => {
  const statements = [];
  const service = serviceWithCoordinator({ execute: async (sql) => {
    statements.push(sql);
    if (sql.includes('FROM community_posts p JOIN users')) return [[{ id: 101, authorDisplayName: '[Deleted User]' }], []];
    if (sql.includes('FROM ranked_comments c JOIN users')) return [[{ id: 202, postId: 101, depth: 2, authorDisplayName: 'Learner' }], []];
    return [[], []];
  } });
  const result = await service.listThreads({ authContext: AUTH, groupPublicId: GROUP.public_id });
  assert.equal(statements.length, 2);
  assert.equal(result.posts[0].authorDisplayName, '[Deleted User]');
  assert.equal(result.comments[0].depth, 2);
  assert.equal(statements.every((sql) => !/growth_points|karma|leaderboard/iu.test(sql)), true);
});

test('account closure uses read-time pseudonymization for thread posts/comments without Community writes', async () => {
  const statements = [];
  const service = serviceWithCoordinator({ execute: async (sql) => {
    statements.push(sql);
    if (sql.includes('FROM community_posts p JOIN users')) return [[{
      id: 101, authorDisplayName: '[Deleted User]', body: 'Preserved discussion', reactionCounts: { like: 2 },
    }], []];
    if (sql.includes('FROM ranked_comments c JOIN users')) return [[{
      id: 202, postId: 101, depth: 1, authorDisplayName: '[Deleted User]', body: 'Preserved reply',
    }], []];
    return [[], []];
  } });

  const result = await service.listThreads({ authContext: AUTH, groupPublicId: GROUP.public_id });
  assert.equal(result.posts[0].authorDisplayName, '[Deleted User]');
  assert.equal(result.comments[0].authorDisplayName, '[Deleted User]');
  assert.equal(result.posts[0].body, 'Preserved discussion');
  assert.equal(result.comments[0].body, 'Preserved reply');
  assert.match(statements[0], /u\.status = 'disabled_pseudonymized' THEN '\[Deleted User\]'/u);
  assert.match(statements[1], /u\.status = 'disabled_pseudonymized' THEN '\[Deleted User\]'/u);
  assert.equal(statements.every((sql) => /^\s*(SELECT|WITH)\b/iu.test(sql)), true);
});

test('paginated comment reads preserve discussion attribution without exposing account fields or mutating Community records', async () => {
  const statements = [];
  const service = serviceWithCoordinator({ execute: async (sql) => {
    statements.push(sql);
    if (sql.includes('FROM post_comments c JOIN users')) return [[{
      id: 202, postId: 101, depth: 1, authorDisplayName: '[Deleted User]', body: 'Preserved reply',
    }], []];
    return [[{ id: 9 }], []];
  } });
  const comments = await service.listThreadComments({ authContext: AUTH, groupPublicId: GROUP.public_id, postId: 101 });
  assert.equal(comments[0].authorDisplayName, '[Deleted User]');
  assert.equal(Object.hasOwn(comments[0], 'email'), false);
  assert.equal(Object.hasOwn(comments[0], 'authorUserId'), false);
  assert.match(statements.at(-1), /u\.status = 'disabled_pseudonymized' THEN '\[Deleted User\]'/u);
  assert.equal(statements.every((sql) => /^\s*SELECT\b/iu.test(sql)), true);
});

test('thread list uses one statement when there are no posts', async () => {
  let statementCount = 0;
  const service = serviceWithCoordinator({ execute: async () => { statementCount += 1; return [[], []]; } });
  const result = await service.listThreads({ authContext: AUTH, groupPublicId: GROUP.public_id });
  assert.equal(statementCount, 1);
  assert.deepEqual(result.posts, []);
  assert.deepEqual(result.comments, []);
});

test('listThreads returns viewerReaction scoped to authContext.userId in at most two SQL statements', async () => {
  const calls = [];
  const service = serviceWithCoordinator({ execute: async (sql, params) => {
    calls.push({ sql, params });
    if (sql.includes('FROM community_posts p JOIN users')) return [[
      { id: 101, authorDisplayName: 'Author A', reactionCounts: { like: 2 }, viewerReaction: 'LIKE' },
      { id: 102, authorDisplayName: 'Author B', reactionCounts: { like: 1 }, viewerReaction: null },
    ], []];
    if (sql.includes('FROM ranked_comments c JOIN users')) return [[
      { id: 201, postId: 101, depth: 1, authorDisplayName: 'Reply', reactionCounts: { helpful: 1 }, viewerReaction: 'helpful' },
    ], []];
    return [[], []];
  } });
  const result = await service.listThreads({ authContext: AUTH, groupPublicId: GROUP.public_id });
  assert.equal(calls.length, 2);
  assert.match(calls[0].sql, /AS viewerReaction/u);
  assert.equal(calls[0].params[0], AUTH.userId);
  assert.match(calls[1].sql, /AS viewerReaction/u);
  assert.equal(calls[1].params.at(-1), AUTH.userId); // after the post ids, as in the statement
  assert.equal(result.posts[0].viewerReaction, 'like');
  assert.equal(result.posts[1].viewerReaction, null);
  assert.equal(result.comments[0].viewerReaction, 'helpful');
});

test('unauthenticated listThreads returns viewerReaction null without querying another user reaction', async () => {
  const calls = [];
  const service = serviceWithCoordinator({ execute: async (sql, params) => {
    calls.push({ sql, params });
    if (sql.includes('SELECT id, public_id, name')) return [[GROUP], []];
    if (sql.includes('FROM community_posts p JOIN users')) return [[
      { id: 101, authorDisplayName: 'Author A', reactionCounts: { like: 1 }, viewerReaction: null },
    ], []];
    if (sql.includes('FROM ranked_comments c JOIN users')) return [[
      { id: 201, postId: 101, depth: 1, authorDisplayName: 'Reply', reactionCounts: { like: 1 }, viewerReaction: null },
    ], []];
    return [[], []];
  } });
  const result = await service.listThreads({ authContext: null, groupPublicId: GROUP.public_id });
  assert.equal(calls.length, 3);
  assert.match(calls[1].sql, /NULL AS viewerReaction/u);
  assert.match(calls[2].sql, /NULL AS viewerReaction/u);
  assert.equal(result.posts[0].viewerReaction, null);
  assert.equal(result.comments[0].viewerReaction, null);
});

test('removeReaction enforces charter acknowledgement, deletes only caller row, and returns 204', async () => {
  const statements = [];
  const service = serviceWithCoordinator({ execute: async (sql, params) => {
    statements.push({ sql, params });
    if (sql.includes('FROM community_posts WHERE id = ?')) return [[{ id: 101 }], []];
    return [{ affectedRows: 1 }, []];
  } });
  await assert.rejects(
    service.removeReaction({ authContext: AUTH, groupPublicId: GROUP.public_id, targetType: 'post', targetId: 101, payload: { charterAcknowledged: false } }),
    (error) => error.statusCode === 422 && error.code === 'VALIDATION_ERROR',
  );
  const result = await service.removeReaction({ authContext: AUTH, groupPublicId: GROUP.public_id, targetType: 'post', targetId: 101, payload: { charterAcknowledged: true } });
  assert.deepEqual(result, { statusCode: 204, data: null });
  const del = statements.find((entry) => entry.sql.startsWith('DELETE FROM content_reactions'));
  assert.ok(del);
  assert.deepEqual(del.params, [AUTH.userId, 101]);
});

test('thread comments bind the post ids before the signed-in viewer, in statement order', async () => {
  const bound = [];
  const service = serviceWithCoordinator({ execute: async (sql, params) => {
    if (sql.includes('FROM community_posts p JOIN users')) return [[{ id: 101 }, { id: 102 }], []];
    if (sql.includes('FROM ranked_comments c JOIN users')) { bound.push(params); return [[], []]; }
    return [[], []];
  } });
  await service.listThreads({ authContext: AUTH, groupPublicId: GROUP.public_id });
  assert.deepEqual(bound, [[101, 102, AUTH.userId, AUTH.userId]]);
});
