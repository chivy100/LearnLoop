const dataOf = (response) => response?.data?.data;

export function createModerationApi(client) {
  if (!client || typeof client.get !== 'function' || typeof client.post !== 'function') {
    throw new TypeError('createModerationApi requires a shared API client');
  }
  return Object.freeze({
    listModerationQueue: async ({ platform = false, groupId, limit = 20, offset = 0, signal, search } = {}) => {
      if (!platform && !String(groupId ?? '').trim()) {
        throw new TypeError('groupId is required for group moderation queue');
      }
      const path = platform
        ? '/admin/moderation-queue'
        : `/community/groups/${encodeURIComponent(groupId)}/moderation-queue`;
      const result = dataOf(await client.get(path, {
        params: { ...(search?.q ? { q: search.q } : {}), ...(search ? { sortBy: search.sortBy, sortOrder: search.sortOrder } : {}), ...(search?.targetType ? { targetType: search.targetType } : {}), ...(search?.reason ? { reason: search.reason } : {}), ...(search?.view ? { view: search.view } : {}), limit: String(limit), offset: String(offset) },
        signal,
      }));
      return {
        items: Array.isArray(result) ? result : result?.items || [],
        pagination: result?.pagination || { limit, offset, hasMore: false },
      };
    },
    claimReport: async ({ platform = false, groupId, reportId, payload = {} }) => {
      const path = platform
        ? `/admin/reports/${encodeURIComponent(reportId)}/claim`
        : `/community/groups/${encodeURIComponent(groupId)}/reports/${encodeURIComponent(reportId)}/claim`;
      return dataOf(await client.post(path, payload));
    },
    submitModerationAction: async ({ platform = false, groupId, reportId, payload }) => {
      if (!platform && !String(groupId ?? '').trim()) {
        throw new TypeError('groupId is required for group moderation action');
      }
      const path = platform
        ? `/admin/reports/${encodeURIComponent(reportId)}/action`
        : `/community/groups/${encodeURIComponent(groupId)}/reports/${encodeURIComponent(reportId)}/action`;
      return dataOf(await client.post(path, payload));
    },
  });
}
