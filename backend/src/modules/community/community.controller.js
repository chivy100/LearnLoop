import { sendSuccess } from '../../http/error-handler.js';

// Search, sort and filter parameters are forwarded only when present; plain paging stays as it was.
const listQuery = ({ query }) => (Object.keys(query ?? {}).some((key) => !['limit', 'offset'].includes(key)) ? { query } : {});

function deliver(res, result, requestId, now) {
  const statusCode = result?.statusCode ?? 200;
  if (statusCode === 204) return res.status(204).end();
  return sendSuccess(res, { statusCode, data: result?.data ?? result, pagination: result?.data ? result.pagination : undefined, requestId, now });
}

export function createCommunityController({ communityService, now = () => new Date() } = {}) {
  return Object.freeze({
    charter(req, res) {
      return sendSuccess(res, { data: communityService.charter(), requestId: req.requestId, now });
    },

    async listPublicGroups(req, res) {
      return deliver(res, await communityService.listPublicGroups({ authContext: req.auth ?? null, limit: req.query.limit, offset: req.query.offset, ...listQuery(req) }), req.requestId, now);
    },

    async myGroups(req, res) {
      return deliver(res, await communityService.myGroups({ authContext: req.auth, ...listQuery(req) }), req.requestId, now);
    },

    async createGroup(req, res) {
      return deliver(res, await communityService.createGroup({ authContext: req.auth, payload: req.body, requestId: req.requestId }), req.requestId, now);
    },

    async getGroup(req, res) {
      return deliver(res, await communityService.getGroup({ authContext: req.auth ?? null, groupPublicId: req.params.groupId }), req.requestId, now);
    },

    async listGroupMembers(req, res) {
      return deliver(res, await communityService.listGroupMembers({ ...listQuery(req), authContext: req.auth, groupPublicId: req.params.groupId, limit: req.query.limit, offset: req.query.offset }), req.requestId, now);
    },

    async listJoinRequests(req, res) {
      return deliver(res, await communityService.listJoinRequests({ authContext: req.auth, groupPublicId: req.params.groupId, limit: req.query.limit, offset: req.query.offset }), req.requestId, now);
    },

    async updateGroup(req, res) {
      return deliver(res, await communityService.updateGroup({ authContext: req.auth, groupPublicId: req.params.groupId, payload: req.body, requestId: req.requestId }), req.requestId, now);
    },

    async joinGroup(req, res) {
      return deliver(res, await communityService.joinGroup({ authContext: req.auth, groupPublicId: req.params.groupId, payload: req.body, requestId: req.requestId }), req.requestId, now);
    },

    async leaveGroup(req, res) {
      return deliver(res, await communityService.leaveGroup({ authContext: req.auth, groupPublicId: req.params.groupId, payload: req.body, requestId: req.requestId }), req.requestId, now);
    },

    async reviewGroupMembership(req, res) {
      return deliver(res, await communityService.reviewGroupMembership({ authContext: req.auth, groupPublicId: req.params.groupId, userPublicId: req.params.userId, payload: req.body, requestId: req.requestId }), req.requestId, now);
    },

    async assignGroupModerator(req, res) {
      return deliver(res, await communityService.assignGroupModerator({ authContext: req.auth, groupPublicId: req.params.groupId, userPublicId: req.params.userId, payload: req.body, requestId: req.requestId }), req.requestId, now);
    },

    async transferOwnership(req, res) {
      return deliver(res, await communityService.transferOwnership({ authContext: req.auth, groupPublicId: req.params.groupId, userPublicId: req.params.userId, payload: req.body, requestId: req.requestId }), req.requestId, now);
    },

    async archiveGroup(req, res) {
      return deliver(res, await communityService.archiveGroup({ authContext: req.auth, groupPublicId: req.params.groupId, payload: req.body, requestId: req.requestId }), req.requestId, now);
    },

    async restoreGroup(req, res) {
      return deliver(res, await communityService.restoreGroup({ authContext: req.auth, groupPublicId: req.params.groupId, payload: req.body, requestId: req.requestId }), req.requestId, now);
    },

    async decideOwnerOffer(req, res) {
      return deliver(res, await communityService.decideOwnerOffer({ authContext: req.auth, groupPublicId: req.params.groupId, payload: req.body, requestId: req.requestId }), req.requestId, now);
    },

    async listBlockedMembers(req, res) {
      return deliver(res, await communityService.listBlockedMembers({ authContext: req.auth, groupPublicId: req.params.groupId, limit: req.query.limit, offset: req.query.offset }), req.requestId, now);
    },

    async removeGroupMember(req, res) {
      return deliver(res, await communityService.endGroupMembership({ authContext: req.auth, groupPublicId: req.params.groupId, userPublicId: req.params.userId, payload: req.body, requestId: req.requestId }), req.requestId, now);
    },

    async blockGroupMember(req, res) {
      return deliver(res, await communityService.endGroupMembership({ authContext: req.auth, groupPublicId: req.params.groupId, userPublicId: req.params.userId, payload: req.body, block: true, requestId: req.requestId }), req.requestId, now);
    },

    async unblockGroupMember(req, res) {
      return deliver(res, await communityService.unblockGroupMember({ authContext: req.auth, groupPublicId: req.params.groupId, userPublicId: req.params.userId, requestId: req.requestId }), req.requestId, now);
    },

    async editPost(req, res) {
      return deliver(res, await communityService.editContent({ authContext: req.auth, groupPublicId: req.params.groupId, targetType: 'post', targetId: req.params.postId, payload: req.body }), req.requestId, now);
    },

    async editComment(req, res) {
      return deliver(res, await communityService.editContent({ authContext: req.auth, groupPublicId: req.params.groupId, targetType: 'comment', targetId: req.params.commentId, payload: req.body }), req.requestId, now);
    },

    async deletePost(req, res) {
      return deliver(res, await communityService.deleteContent({ authContext: req.auth, groupPublicId: req.params.groupId, targetType: 'post', targetId: req.params.postId }), req.requestId, now);
    },

    async deleteComment(req, res) {
      return deliver(res, await communityService.deleteContent({ authContext: req.auth, groupPublicId: req.params.groupId, targetType: 'comment', targetId: req.params.commentId }), req.requestId, now);
    },

    async listThreads(req, res) {
      return deliver(res, await communityService.listThreads({ ...listQuery(req), authContext: req.auth ?? null, groupPublicId: req.params.groupId, limit: req.query.limit, offset: req.query.offset }), req.requestId, now);
    },

    async createPost(req, res) {
      return deliver(res, await communityService.createPost({ authContext: req.auth, groupPublicId: req.params.groupId, payload: req.body, requestId: req.requestId }), req.requestId, now);
    },

    async listThreadComments(req, res) {
      return deliver(res, await communityService.listThreadComments({ authContext: req.auth ?? null, groupPublicId: req.params.groupId, postId: req.params.postId, limit: req.query.limit, offset: req.query.offset }), req.requestId, now);
    },

    async createComment(req, res) {
      return deliver(res, await communityService.createComment({ authContext: req.auth, groupPublicId: req.params.groupId, postId: req.params.postId, payload: req.body, requestId: req.requestId }), req.requestId, now);
    },

    async react(req, res) {
      return deliver(res, await communityService.react({ authContext: req.auth, groupPublicId: req.params.groupId, targetType: req.params.type, targetId: req.params.id, payload: req.body, requestId: req.requestId }), req.requestId, now);
    },

    async removeReaction(req, res) {
      return deliver(res, await communityService.removeReaction({ authContext: req.auth, groupPublicId: req.params.groupId, targetType: req.params.type, targetId: req.params.id, payload: req.body }), req.requestId, now);
    },

    async reportContent(req, res) {
      return deliver(res, await communityService.reportContent({ authContext: req.auth, payload: req.body, requestId: req.requestId }), req.requestId, now);
    },

    async groupModerationQueue(req, res) {
      return deliver(res, await communityService.groupModerationQueue({ ...listQuery(req), authContext: req.auth, groupPublicId: req.params.groupId, limit: req.query.limit, offset: req.query.offset }), req.requestId, now);
    },

    async claimReport(req, res) {
      return deliver(res, await communityService.claimReport({ authContext: req.auth, groupPublicId: req.params.groupId, reportId: req.params.reportId, payload: req.body, requestId: req.requestId }), req.requestId, now);
    },

    async moderateReport(req, res) {
      return deliver(res, await communityService.moderateReport({ authContext: req.auth, groupPublicId: req.params.groupId, reportId: req.params.reportId, payload: req.body, requestId: req.requestId }), req.requestId, now);
    },
  });
}

export function createPlatformModerationController({ communityService, now = () => new Date() } = {}) {
  return Object.freeze({
    async platformModerationQueue(req, res) {
      return deliver(res, await communityService.platformModerationQueue({ ...listQuery(req), authContext: req.auth, limit: req.query.limit, offset: req.query.offset }), req.requestId, now);
    },

    async claimReport(req, res) {
      return deliver(res, await communityService.claimReport({ authContext: req.auth, reportId: req.params.reportId, platform: true, payload: req.body, requestId: req.requestId }), req.requestId, now);
    },

    async moderateReport(req, res) {
      return deliver(res, await communityService.moderateReport({ authContext: req.auth, reportId: req.params.reportId, platform: true, payload: req.body, requestId: req.requestId }), req.requestId, now);
    },
  });
}
