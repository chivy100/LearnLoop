import { listOf } from './list-response.js';
import { executePostReactionToggle } from './community-reaction.js';

const dataOf = (response) => response?.data?.data;

export function createCommunityApi(client) {
  if (!client || ['get', 'post', 'patch', 'put', 'delete'].some((method) => typeof client[method] !== 'function')) {
    throw new TypeError('createCommunityApi requires a shared API client with get/post/patch/put/delete methods');
  }
  return Object.freeze({
    listPublicGroups: async ({ signal, params } = {}) => listOf(await client.get('/community/groups', { signal, params })) || [],
    listMyGroups: async ({ signal, params } = {}) => listOf(await client.get('/community/groups/mine', { signal, params })) || [],
    getGroup: async (groupId, { signal } = {}) =>
      dataOf(await client.get(`/community/groups/${encodeURIComponent(groupId)}`, { signal })),
    listGroupPosts: async (groupId, { signal, params } = {}) =>
      dataOf(await client.get(`/community/groups/${encodeURIComponent(groupId)}/posts`, { signal, params })) || { posts: [], comments: [] },
    listGroupMembers: async (groupId, { signal, params } = {}) => {
      const payload = dataOf(await client.get(`/community/groups/${encodeURIComponent(groupId)}/members`, { signal, params }));
      if (Array.isArray(payload)) return payload;
      const items = Array.isArray(payload?.items) ? payload.items : [];
      return payload?.pagination ? Object.assign([...items], { pagination: payload.pagination }) : items;
    },
    updateGroup: async (groupId, payload) =>
      dataOf(await client.patch(`/community/groups/${encodeURIComponent(groupId)}`, payload)),
    createGroup: async (payload) => dataOf(await client.post('/community/groups', payload)),
    joinGroup: async (groupId, payload = { charterAcknowledged: true }) =>
      dataOf(await client.post(`/community/groups/${encodeURIComponent(groupId)}/join`, payload)),
    leaveGroup: async (groupId) =>
      dataOf(await client.post(`/community/groups/${encodeURIComponent(groupId)}/leave`, { charterAcknowledged: true })),
    updateGroupMemberRole: async (groupId, memberPublicId, payload) =>
      dataOf(await client.patch(
        `/community/groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(memberPublicId)}/role`,
        payload,
      )),
    transferOwnership: async (groupId, memberPublicId) =>
      dataOf(await client.post(`/community/groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(memberPublicId)}/ownership`, { charterAcknowledged: true })),
    decideOwnerOffer: async (groupId, decision) =>
      dataOf(await client.post(`/community/groups/${encodeURIComponent(groupId)}/ownership-offer/decision`, { decision })),
    restoreGroup: async (groupId, options = {}) =>
      dataOf(await client.post(`/community/groups/${encodeURIComponent(groupId)}/restore`, { charterAcknowledged: true, ...options })),
    /** `action` is remove or block; the reason stays with the group's owner, its moderators and the audit log. */
    endMembership: async (groupId, memberPublicId, action, reason) =>
      dataOf(await client.post(`/community/groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(memberPublicId)}/${action}`, { reason })),
    unblockMember: async (groupId, memberPublicId) =>
      dataOf(await client.post(`/community/groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(memberPublicId)}/unblock`)),
    listBlockedMembers: async (groupId, { signal } = {}) => {
      const payload = dataOf(await client.get(`/community/groups/${encodeURIComponent(groupId)}/blocked-members`, { signal, params: { limit: 100 } }));
      return Array.isArray(payload) ? payload : payload?.items ?? [];
    },
    /** `type` is post or comment. */
    editContent: async (groupId, type, id, payload) =>
      dataOf(await client.patch(`/community/groups/${encodeURIComponent(groupId)}/${type}s/${encodeURIComponent(id)}`, payload)),
    deleteContent: async (groupId, type, id) => {
      await client.delete(`/community/groups/${encodeURIComponent(groupId)}/${type}s/${encodeURIComponent(id)}`);
    },
    archiveGroup: async (groupId) =>
      dataOf(await client.post(`/community/groups/${encodeURIComponent(groupId)}/archive`, { charterAcknowledged: true })),
    listJoinRequests: async (groupId, { signal } = {}) => {
      const payload = dataOf(await client.get(`/community/groups/${encodeURIComponent(groupId)}/join-requests`, { signal, params: { limit: 100 } }));
      return { items: Array.isArray(payload?.items) ? payload.items : [], hasMore: Boolean(payload?.pagination?.hasMore) };
    },
    decideJoinRequest: async (groupId, memberPublicId, payload) =>
      dataOf(await client.patch(
        `/community/groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(memberPublicId)}/status`,
        payload,
      )),
    createPost: async (groupId, payload) =>
      dataOf(await client.post(`/community/groups/${encodeURIComponent(groupId)}/posts`, payload)),
    createComment: async (groupId, postId, payload) =>
      dataOf(await client.post(
        `/community/groups/${encodeURIComponent(groupId)}/posts/${encodeURIComponent(postId)}/comments`,
        payload,
      )),
    submitReport: async (payload) => dataOf(await client.post('/community/reports', payload)),
    togglePostReaction: (options) => executePostReactionToggle({ ...options, apiClient: client }),
  });
}
