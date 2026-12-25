export const DEFAULT_MODERATION_DRAFT = Object.freeze({
  action: 'hide',
  moderatorReason: '',
});

export function getModerationDraft(drafts, reportId) {
  return Object.hasOwn(drafts, reportId) ? drafts[reportId] : DEFAULT_MODERATION_DRAFT;
}

export function updateModerationDraft(drafts, reportId, patch) {
  const current = getModerationDraft(drafts, reportId);
  return {
    ...drafts,
    [reportId]: {
      ...current,
      ...patch,
    },
  };
}

export function clearModerationDraft(drafts, reportId) {
  if (!Object.hasOwn(drafts, reportId)) return drafts;
  const next = { ...drafts };
  delete next[reportId];
  return next;
}
