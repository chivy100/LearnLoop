/** What an organisation can share with an employer membership. Nothing is shared by the role itself. */
export const SHARE_CODES = Object.freeze({
  COMPARABLE_REPORT: 'ORG_COMPARABLE_COHORT_PULSE',
  PUBLISHED_OUTCOMES: 'ORG_PUBLISHED_OUTCOMES',
});

/** Read inside the caller's transaction, so taking a share back applies to the very next request. */
export async function hasActiveShare(tx, { organizationId, membershipId, shareCode }) {
  const [rows] = await tx.execute(
    "SELECT id FROM org_share_grants WHERE organization_id = ? AND org_membership_id = ? AND share_code = ? AND status = 'active' FOR SHARE",
    [organizationId, membershipId, shareCode],
  );
  return rows.length > 0;
}

export async function revokeAllShares(tx, { membershipId, actorUserId }) {
  await tx.execute(
    "UPDATE org_share_grants SET status = 'revoked', revoked_by_user_id = ?, revoked_at = UTC_TIMESTAMP(3) WHERE org_membership_id = ? AND status = 'active'",
    [actorUserId, membershipId],
  );
}
