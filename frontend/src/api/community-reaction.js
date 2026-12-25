export const REACTION_OPTIONS = Object.freeze([
  Object.freeze(['LIKE', 'like']),
  Object.freeze(['HELPFUL', 'helpful']),
  Object.freeze(['INSIGHTFUL', 'insightful']),
  Object.freeze(['THANKS', 'thanks']),
]);

const VALID_REACTIONS = new Set(['like', 'helpful', 'insightful', 'thanks']);

export function normalizeViewerReaction(value) {
  if (typeof value !== 'string') return null;
  const normalized = value.toLowerCase();
  return VALID_REACTIONS.has(normalized) ? normalized : null;
}

export function isReactionPressed({ viewerReaction, reactionKey, authenticated = false }) {
  if (authenticated !== true) return false;
  return normalizeViewerReaction(viewerReaction) === reactionKey;
}

export async function togglePostReaction({
  apiClient,
  groupId,
  post,
  reactionType,
  reactionKey,
  authenticated = false,
  inFlightKeys,
  onStart,
  onFinish,
}) {
  if (authenticated !== true) {
    return { action: null, skipped: true };
  }
  const key = `post:${post.id}`;
  if (inFlightKeys?.has(key)) {
    return { action: null, skipped: true };
  }
  inFlightKeys?.add(key);
  onStart?.(key);
  const path = `/community/groups/${encodeURIComponent(groupId)}/items/post/${post.id}/reaction`;
  const shouldRemove = isReactionPressed({
    viewerReaction: post.viewerReaction,
    reactionKey,
    authenticated,
  });
  try {
    if (shouldRemove) {
      await apiClient.delete(path, { data: { charterAcknowledged: true } });
      return { action: 'delete', skipped: false };
    }
    await apiClient.put(path, { reactionType, charterAcknowledged: true });
    return { action: 'put', skipped: false };
  } finally {
    inFlightKeys?.delete(key);
    onFinish?.(key);
  }
}

export async function executePostReactionToggle({
  apiClient,
  groupId,
  post,
  reactionType,
  reactionKey,
  authenticated = false,
  inFlightKeys,
  reloadThread,
  setError,
  onStart,
  onFinish,
}) {
  if (authenticated !== true) {
    return { action: null, skipped: true };
  }
  const key = `post:${post.id}`;
  if (inFlightKeys?.has(key)) {
    return { action: null, skipped: true };
  }
  setError?.(null);
  try {
    const result = await togglePostReaction({
      apiClient,
      groupId,
      post,
      reactionType,
      reactionKey,
      authenticated,
      inFlightKeys,
      onStart,
      onFinish,
    });
    if (!result.skipped && typeof reloadThread === 'function') {
      await reloadThread();
    }
    return result;
  } catch (requestError) {
    setError?.(requestError);
    return { action: null, skipped: false, error: requestError };
  }
}
