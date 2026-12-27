import { releaseMembership } from './org-assignment.service.js';
import { createTrustGovernanceRepository } from './trust-governance.repository.js';

/**
 * A closed account keeps no work: feedback it was handling goes back to the queue, its cohort places,
 * teaching assignments and shares end. Runs after the community participant, which needs the group
 * memberships as they were to hand each group over.
 */
export function createMembershipClosureParticipant({ repository = createTrustGovernanceRepository() } = {}) {
  return Object.freeze({
    name: 'organization-membership-closure',
    async execute({ tx, closure, actorUserId }) {
      for (const membership of await repository.listMembershipsOfUser(tx, closure.userId)) {
        await releaseMembership(tx, {
          orgId: membership.organization_id,
          targetId: closure.userId,
          memberId: membership.id,
          actorUserId,
          reason: 'Account closed',
        }, repository);
      }
    },
  });
}
