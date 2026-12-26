// Where a saved watchlist entry leads, and how the job page reads that back.
const ID_PATTERN = /^[1-9][0-9]{0,19}$/u;

export function readIdParam(searchParams, name) {
  const value = searchParams.get(name) ?? '';
  return ID_PATTERN.test(value) ? value : '';
}

/**
 * A role or skill opens the job list already filtered by it, across real and demo
 * data so the list is not empty by default. A saved posting opens its own detail.
 * A posting that can no longer be read has nowhere to go.
 */
export function watchlistEntryPath(entry, savedJob) {
  if (entry?.canonicalRoleId) return `/market/jobs?roleId=${encodeURIComponent(entry.canonicalRoleId)}&datasetType=all`;
  if (entry?.canonicalSkillId) return `/market/jobs?skillId=${encodeURIComponent(entry.canonicalSkillId)}&datasetType=all`;
  if (entry?.jobPostingId && savedJob) return `/market/jobs/${encodeURIComponent(entry.jobPostingId)}`;
  return null;
}
