import { ORG_INTERNAL_ROLES } from '../trust-governance/permission-policy.js';

/**
 * Who may own a study group, in one place: an active member with a verified, active account and, for a
 * group kept inside an organization, an internal role there. Used to offer choices and to check them.
 * A suspended organization does not matter here: its groups must still have an owner when it reopens.
 */
const internalRoles = ORG_INTERNAL_ROLES.map((role) => `'${role}'`).join(', ');

/** SQL condition: `user` holds an internal role in the organization of `group`. Arguments are aliases, never input. */
export const holdsInternalRoleSql = ({ user, group }) => `EXISTS (
  SELECT 1 FROM org_memberships own_om
    JOIN membership_roles own_mr ON own_mr.org_membership_id = own_om.id AND own_mr.status = 'active' AND own_mr.role_code IN (${internalRoles})
   WHERE own_om.organization_id = ${group}.organization_id AND own_om.user_id = ${user}.id AND own_om.status = 'active')`;

/** The same, while the organization itself is open: what decides who sees and uses an internal group. */
export const internalMemberSql = ({ user, group }) => `(${holdsInternalRoleSql({ user, group })}
  AND EXISTS (SELECT 1 FROM organizations own_o WHERE own_o.id = ${group}.organization_id AND own_o.status = 'approved'))`;

/** SQL condition for the account and organization part of the rule; the caller limits rows to active members. */
export const eligibleOwnerSql = ({ user, group }) => `(${user}.status = 'active' AND ${user}.email_verified_at IS NOT NULL
  AND (${group}.visibility <> 'org_restricted' OR ${holdsInternalRoleSql({ user, group })}))`;

/** The same rule over a locked row. */
export function isEligibleOwner(member, visibility) {
  if (member.membership_status !== 'active' || member.user_status !== 'active') return false;
  if (member.email_verified_at === null || member.email_verified_at === undefined) return false;
  if (visibility !== 'org_restricted') return true;
  return member.org_membership_status === 'active' && Number(member.has_internal_org_role) === 1;
}
