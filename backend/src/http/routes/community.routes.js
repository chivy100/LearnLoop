import express from 'express';
import { createContentTypeGuard, sendSuccess } from '../error-envelope.js';
import { requireRole } from '../middleware/require-role.js';
import { createDuplicateSubmissionGuard } from '../middleware/duplicate-guard.js';
import { validate } from '../middleware/validate.js';
import { communityRequests } from '../../modules/community/community.requests.js';

// Search, sort and filter parameters are forwarded only when present; plain paging stays as it was.
const listQuery = ({ query }) => (Object.keys(query ?? {}).some((key) => !['limit', 'offset'].includes(key)) ? { query } : {});

function deliver(res, result, requestId, now) {
  const statusCode = result?.statusCode ?? 200;
  if (statusCode === 204) return res.status(204).end();
  return sendSuccess(res, { statusCode, data: result?.data ?? result, pagination: result?.data ? result.pagination : undefined, requestId, now });
}

export function createCommunityRouter({ communityService, authenticateMiddleware, now = () => new Date() } = {}) {
  if (!communityService || typeof communityService.charter !== 'function' || typeof communityService.createGroup !== 'function') throw new Error('createCommunityRouter requires communityService');
  if (typeof authenticateMiddleware !== 'function') throw new Error('createCommunityRouter requires authenticateMiddleware');
  const router = express.Router();
  const optionalAuth = (req, res, next) => {
    if (!req.headers.authorization) return next();
    return authenticateMiddleware(req, res, next);
  };
  const requiredAuth = (req, res, next) => authenticateMiddleware(req, res, next);
  const once = createDuplicateSubmissionGuard();
  const json = createContentTypeGuard({ allowedTypes: ['application/json'] });

  router.get('/charter', (req, res) => sendSuccess(res, { data: communityService.charter(), requestId: req.requestId, now }));
  router.get('/groups', optionalAuth, async (req, res) => deliver(res, await communityService.listPublicGroups({ authContext: req.auth ?? null, limit: req.query.limit, offset: req.query.offset, ...listQuery(req) }), req.requestId, now));
  router.get('/groups/mine', requiredAuth, async (req, res) => deliver(res, await communityService.myGroups({ authContext: req.auth, ...listQuery(req) }), req.requestId, now));
  router.post('/groups', requiredAuth, json, validate({ body: communityRequests.createGroup }), once, async (req, res) => deliver(res, await communityService.createGroup({ authContext: req.auth, payload: req.body, requestId: req.requestId }), req.requestId, now));
  router.get('/groups/:groupId', optionalAuth, async (req, res) => deliver(res, await communityService.getGroup({ authContext: req.auth ?? null, groupPublicId: req.params.groupId }), req.requestId, now));
  router.get('/groups/:groupId/members', requiredAuth, async (req, res) => deliver(res, await communityService.listGroupMembers({ ...listQuery(req), authContext: req.auth, groupPublicId: req.params.groupId, limit: req.query.limit, offset: req.query.offset }), req.requestId, now));
  router.get('/groups/:groupId/join-requests', requiredAuth, async (req, res) => deliver(res, await communityService.listJoinRequests({ authContext: req.auth, groupPublicId: req.params.groupId, limit: req.query.limit, offset: req.query.offset }), req.requestId, now));
  router.patch('/groups/:groupId', requiredAuth, json, validate({ body: communityRequests.updateGroup }), async (req, res) => deliver(res, await communityService.updateGroup({ authContext: req.auth, groupPublicId: req.params.groupId, payload: req.body, requestId: req.requestId }), req.requestId, now));
  router.post('/groups/:groupId/join', requiredAuth, json, validate({ body: communityRequests.charterOnly }), async (req, res) => deliver(res, await communityService.joinGroup({ authContext: req.auth, groupPublicId: req.params.groupId, payload: req.body, requestId: req.requestId }), req.requestId, now));
  router.post('/groups/:groupId/leave', requiredAuth, json, validate({ body: communityRequests.charterOnly }), async (req, res) => deliver(res, await communityService.leaveGroup({ authContext: req.auth, groupPublicId: req.params.groupId, payload: req.body, requestId: req.requestId }), req.requestId, now));
  router.patch('/groups/:groupId/members/:userId/status', requiredAuth, json, validate({ body: communityRequests.membershipDecision }), async (req, res) => deliver(res, await communityService.reviewGroupMembership({ authContext: req.auth, groupPublicId: req.params.groupId, userPublicId: req.params.userId, payload: req.body, requestId: req.requestId }), req.requestId, now));
  router.patch('/groups/:groupId/members/:userId/role', requiredAuth, json, validate({ body: communityRequests.moderatorRole }), async (req, res) => deliver(res, await communityService.assignGroupModerator({ authContext: req.auth, groupPublicId: req.params.groupId, userPublicId: req.params.userId, payload: req.body, requestId: req.requestId }), req.requestId, now));
  router.post('/groups/:groupId/members/:userId/ownership', requiredAuth, json, validate({ body: communityRequests.charterOnly }), async (req, res) => deliver(res, await communityService.transferOwnership({ authContext: req.auth, groupPublicId: req.params.groupId, userPublicId: req.params.userId, payload: req.body, requestId: req.requestId }), req.requestId, now));
  router.post('/groups/:groupId/archive', requiredAuth, json, validate({ body: communityRequests.charterOnly }), async (req, res) => deliver(res, await communityService.archiveGroup({ authContext: req.auth, groupPublicId: req.params.groupId, payload: req.body, requestId: req.requestId }), req.requestId, now));
  router.get('/groups/:groupId/posts', optionalAuth, async (req, res) => deliver(res, await communityService.listThreads({ ...listQuery(req), authContext: req.auth ?? null, groupPublicId: req.params.groupId, limit: req.query.limit, offset: req.query.offset }), req.requestId, now));
  router.post('/groups/:groupId/posts', requiredAuth, json, validate({ body: communityRequests.post }), once, async (req, res) => deliver(res, await communityService.createPost({ authContext: req.auth, groupPublicId: req.params.groupId, payload: req.body, requestId: req.requestId }), req.requestId, now));
  router.get('/groups/:groupId/posts/:postId/comments', optionalAuth, async (req, res) => deliver(res, await communityService.listThreadComments({ authContext: req.auth ?? null, groupPublicId: req.params.groupId, postId: req.params.postId, limit: req.query.limit, offset: req.query.offset }), req.requestId, now));
  router.post('/groups/:groupId/posts/:postId/comments', requiredAuth, json, validate({ body: communityRequests.comment }), once, async (req, res) => deliver(res, await communityService.createComment({ authContext: req.auth, groupPublicId: req.params.groupId, postId: req.params.postId, payload: req.body, requestId: req.requestId }), req.requestId, now));
  router.put('/groups/:groupId/items/:type/:id/reaction', requiredAuth, json, validate({ body: communityRequests.reaction }), async (req, res) => deliver(res, await communityService.react({ authContext: req.auth, groupPublicId: req.params.groupId, targetType: req.params.type, targetId: req.params.id, payload: req.body, requestId: req.requestId }), req.requestId, now));
  router.delete('/groups/:groupId/items/:type/:id/reaction', requiredAuth, async (req, res) => deliver(res, await communityService.removeReaction({ authContext: req.auth, groupPublicId: req.params.groupId, targetType: req.params.type, targetId: req.params.id, payload: req.body }), req.requestId, now));
  router.post('/reports', requiredAuth, json, validate({ body: communityRequests.report }), async (req, res) => deliver(res, await communityService.reportContent({ authContext: req.auth, payload: req.body, requestId: req.requestId }), req.requestId, now));
  router.get('/groups/:groupId/moderation-queue', requiredAuth, async (req, res) => deliver(res, await communityService.groupModerationQueue({ ...listQuery(req), authContext: req.auth, groupPublicId: req.params.groupId, limit: req.query.limit, offset: req.query.offset }), req.requestId, now));
  router.post('/groups/:groupId/reports/:reportId/claim', requiredAuth, json, validate({ body: communityRequests.claim }), async (req, res) => deliver(res, await communityService.claimReport({ authContext: req.auth, groupPublicId: req.params.groupId, reportId: req.params.reportId, payload: req.body, requestId: req.requestId }), req.requestId, now));
  router.post('/groups/:groupId/reports/:reportId/action', requiredAuth, json, validate({ body: communityRequests.moderation }), async (req, res) => deliver(res, await communityService.moderateReport({ authContext: req.auth, groupPublicId: req.params.groupId, reportId: req.params.reportId, payload: req.body, requestId: req.requestId }), req.requestId, now));
  return router;
}

export function createPlatformModerationRouter({ communityService, authenticateMiddleware, now = () => new Date() } = {}) {
  if (!communityService || typeof communityService.platformModerationQueue !== 'function') throw new Error('createPlatformModerationRouter requires communityService');
  if (typeof authenticateMiddleware !== 'function') throw new Error('createPlatformModerationRouter requires authenticateMiddleware');
  const router = express.Router();
  const json = createContentTypeGuard({ allowedTypes: ['application/json'] });
  const moderators = requireRole('platform_moderator');
  router.get('/moderation-queue', authenticateMiddleware, moderators, async (req, res) => deliver(res, await communityService.platformModerationQueue({ ...listQuery(req), authContext: req.auth, limit: req.query.limit, offset: req.query.offset }), req.requestId, now));
  router.post('/reports/:reportId/claim', authenticateMiddleware, moderators, json, validate({ body: communityRequests.claim }), async (req, res) => deliver(res, await communityService.claimReport({ authContext: req.auth, reportId: req.params.reportId, platform: true, payload: req.body, requestId: req.requestId }), req.requestId, now));
  router.post('/reports/:reportId/action', authenticateMiddleware, moderators, json, validate({ body: communityRequests.moderation }), async (req, res) => deliver(res, await communityService.moderateReport({ authContext: req.auth, reportId: req.params.reportId, platform: true, payload: req.body, requestId: req.requestId }), req.requestId, now));
  return router;
}
