import { createTrustGovernanceRepository } from './trust-governance.repository.js';

const defaultRepository = createTrustGovernanceRepository();

/** What an organisation can share with an employer membership. Nothing is shared by the role itself. */
export const SHARE_CODES = Object.freeze({
  COMPARABLE_REPORT: 'ORG_COMPARABLE_COHORT_PULSE',
  PUBLISHED_OUTCOMES: 'ORG_PUBLISHED_OUTCOMES',
});

/** Read inside the caller's transaction, so taking a share back applies to the very next request. */
export async function hasActiveShare(tx, { organizationId, membershipId, shareCode }, repository = defaultRepository) {
  const rows = await repository.findActiveShareGrant(tx, { organizationId, membershipId, shareCode });
  return rows.length > 0;
}

export async function revokeAllShares(tx, { membershipId, actorUserId }, repository = defaultRepository) {
  await repository.revokeAllShares(tx, { membershipId, actorUserId });
}
