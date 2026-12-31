import { eligibleOwnerSql } from '../community/group-owner-rule.js';
import { asText, runListQuery } from '../../shared/list-query.js';

/**
 * Persistence layer for the trust-governance module.
 * All queries are parameterized and execute inside the caller's transaction/connection (`tx`)
 * so InnoDB lock ordering (FOR SHARE / FOR UPDATE) and transaction boundaries stay identical.
 */
// The readable name of what an audit entry is about. Feedback cases, evidence, journals and sign-in
// sessions have no branch on purpose: the viewer shows the kind of thing only.
const AUDIT_TARGET_NAME = `CASE a.target_type
  WHEN 'user' THEN (SELECT u.display_name FROM users u WHERE u.public_id = a.target_ref)
  WHEN 'organization' THEN (SELECT x.name FROM organizations x WHERE x.public_id = a.target_ref)
  WHEN 'org_membership' THEN (SELECT u.display_name FROM org_memberships m JOIN users u ON u.id = m.user_id WHERE m.id = CAST(a.target_ref AS UNSIGNED))
  WHEN 'platform_role_request' THEN (SELECT u.display_name FROM platform_role_requests r JOIN users u ON u.id = r.target_user_id WHERE r.public_id = a.target_ref)
  WHEN 'account_security_incident' THEN (SELECT u.display_name FROM account_security_incidents i JOIN users u ON u.id = i.user_id WHERE i.public_id = a.target_ref)
  WHEN 'education_unit' THEN (SELECT x.name FROM education_units x WHERE x.id = CAST(a.target_ref AS UNSIGNED))
  WHEN 'study_group' THEN (SELECT x.name FROM study_groups x WHERE x.public_id = a.target_ref)
  WHEN 'program' THEN (SELECT x.name FROM programs x WHERE x.id = CAST(a.target_ref AS UNSIGNED))
  WHEN 'cohort' THEN (SELECT x.name FROM cohorts x WHERE x.id = CAST(a.target_ref AS UNSIGNED))
  WHEN 'cohort_membership' THEN (SELECT CONCAT(u.display_name, ' · ', x.name) FROM cohort_memberships m JOIN users u ON u.id = m.user_id JOIN cohorts x ON x.id = m.cohort_id WHERE m.id = CAST(a.target_ref AS UNSIGNED))
  WHEN 'instructor_assignment' THEN (SELECT CONCAT(u.display_name, ' · ', x.name) FROM instructor_assignments m JOIN users u ON u.id = m.user_id JOIN cohorts x ON x.id = m.cohort_id WHERE m.id = CAST(a.target_ref AS UNSIGNED))
  WHEN 'improvement_proposal' THEN (SELECT x.title FROM improvement_proposals x WHERE x.id = CAST(a.target_ref AS UNSIGNED))
  WHEN 'you_said_we_did_item' THEN (SELECT x.summary_headline FROM you_said_we_did_items x WHERE x.id = CAST(a.target_ref AS UNSIGNED))
  WHEN 'data_source' THEN (SELECT x.name FROM data_sources x WHERE x.source_key = a.target_ref OR (a.target_ref REGEXP '^[0-9]+$' AND x.id = CAST(a.target_ref AS UNSIGNED)) LIMIT 1)
  WHEN 'market_import_batch' THEN (SELECT x.original_filename FROM import_batches x WHERE x.id = CAST(a.target_ref AS UNSIGNED))
  WHEN 'canonical_role' THEN (SELECT x.name FROM canonical_roles x WHERE x.id = CAST(a.target_ref AS UNSIGNED))
  WHEN 'canonical_skill' THEN (SELECT x.name FROM canonical_skills x WHERE x.id = CAST(a.target_ref AS UNSIGNED))
  WHEN 'skill_alias' THEN (SELECT x.alias_display FROM skill_aliases x WHERE x.id = CAST(a.target_ref AS UNSIGNED))
  WHEN 'role_skill_requirement' THEN (SELECT CONCAT(r.name, ' · ', s.name) FROM canonical_roles r JOIN canonical_skills s ON s.id = CAST(SUBSTRING_INDEX(a.target_ref, ':', -1) AS UNSIGNED) WHERE r.id = CAST(SUBSTRING_INDEX(a.target_ref, ':', 1) AS UNSIGNED))
  WHEN 'taxonomy_proposal' THEN (SELECT x.proposed_term FROM taxonomy_proposals x WHERE x.id = CAST(a.target_ref AS UNSIGNED))
END`;

export function createTrustGovernanceRepository() {
  return Object.freeze({
    // --- Audit writer (append-only persistence) ---
    async insertAnonymousSenderEvent(tx, { organizationId = null, actionCode, outcome }) {
      return tx.execute(
        'INSERT INTO support_sender_events (organization_id, action_code, outcome, occurred_on) VALUES (?, ?, ?, UTC_DATE())',
        [organizationId, actionCode, outcome],
      );
    },

    async insertAuditLog(tx, {
      requestId = null,
      actorUserId = null,
      organizationId = null,
      actionCode,
      targetType,
      targetRef,
      outcome,
      reasonText = null,
      metadataJson = null,
    }) {
      return tx.execute(
        'INSERT INTO audit_logs (request_id, actor_user_id, organization_id, action_code, target_type, target_ref, outcome, reason_text, metadata_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [
          requestId ?? null,
          actorUserId,
          organizationId,
          actionCode,
          targetType,
          targetRef,
          outcome,
          reasonText,
          metadataJson,
        ],
      );
    },

    // --- Shared user / role / org lookup & locking helpers ---
    async findUserAuthById(tx, userId, { lock = null, includeLimit = true } = {}) {
      const limitClause = includeLimit ? ' LIMIT 1' : '';
      const lockClause = lock ? ` ${lock}` : '';
      const [rows] = await tx.execute(
        `SELECT id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ?${limitClause}${lockClause}`,
        [userId],
      );
      return rows[0] ?? null;
    },

    async findUserWithPublicIdById(tx, userId, { lock = null, includeLimit = true } = {}) {
      const limitClause = includeLimit ? ' LIMIT 1' : '';
      const lockClause = lock ? ` ${lock}` : '';
      const [rows] = await tx.execute(
        `SELECT id, public_id, status, CAST(token_version AS CHAR) AS token_version
         FROM users WHERE id = ?${limitClause}${lockClause}`,
        [userId],
      );
      return rows[0] ?? null;
    },

    async findUserIdAndPublicIdByPublicId(tx, publicId, { includeLimit = true } = {}) {
      const limitClause = includeLimit ? ' LIMIT 1' : '';
      const [rows] = await tx.execute(
        `SELECT id, public_id FROM users WHERE public_id = ?${limitClause}`,
        [publicId],
      );
      return rows[0] ?? null;
    },

    async findUserByPublicIdForUpdate(tx, publicId) {
      const [rows] = await tx.execute(
        'SELECT id, public_id, status, email_verified_at FROM users WHERE public_id = ? FOR UPDATE',
        [publicId],
      );
      return rows[0] ?? null;
    },

    async findUserStatusAndVerificationForUpdate(tx, userId) {
      const [rows] = await tx.execute(
        'SELECT status, email_verified_at FROM users WHERE id = ? FOR UPDATE',
        [userId],
      );
      return rows[0] ?? null;
    },

    async findActiveVerifiedUserIdByEmail(tx, emailNormalized) {
      const [rows] = await tx.execute(
        `SELECT id FROM users
         WHERE email_normalized = ? AND status = 'active' AND email_verified_at IS NOT NULL
         LIMIT 1`,
        [emailNormalized],
      );
      return rows[0]?.id ?? null;
    },

    async lockUsersByIds(tx, userIds, { includeEmail = false, includeVerifiedAt = false, lock = 'FOR SHARE' } = {}) {
      if (!userIds.length) return [];
      const placeholders = userIds.map(() => '?').join(', ');
      let sql;
      if (includeEmail) {
        sql = `SELECT id, public_id, status, CAST(token_version AS CHAR) AS token_version,
            email_normalized, email_verified_at
     FROM users WHERE id IN (${placeholders}) ORDER BY id ASC ${lock}`;
      } else if (includeVerifiedAt) {
        sql = `SELECT id, public_id, status, email_verified_at, CAST(token_version AS CHAR) AS token_version
           FROM users WHERE id IN (${placeholders}) ORDER BY id ASC ${lock}`;
      } else {
        sql = `SELECT id, public_id, status, CAST(token_version AS CHAR) AS token_version
     FROM users WHERE id IN (${placeholders}) ORDER BY id ASC ${lock}`;
      }
      const [rows] = await tx.execute(sql, userIds);
      return rows;
    },

    async lockUsersStatusAndVerificationByIds(tx, userIds) {
      if (!userIds.length) return [];
      const placeholders = userIds.map(() => '?').join(', ');
      const [rows] = await tx.execute(
        `SELECT id, status, email_verified_at FROM users
               WHERE id IN (${placeholders}) ORDER BY id ASC FOR SHARE`,
        userIds,
      );
      return rows;
    },

    async incrementUserTokenVersion(tx, userId) {
      return tx.execute(
        'UPDATE users SET token_version = token_version + 1, updated_at = UTC_TIMESTAMP(3) WHERE id = ?',
        [userId],
      );
    },

    // --- Platform role grants ---
    async findActivePlatformRoles(tx, userId, { orderBy = 'role_code ASC', lock = null } = {}) {
      const orderClause = orderBy ? ` ORDER BY ${orderBy}` : '';
      const lockClause = lock ? ` ${lock}` : '';
      const [rows] = await tx.execute(
        `SELECT role_code FROM platform_role_grants WHERE user_id = ? AND status = 'active'${orderClause}${lockClause}`,
        [userId],
      );
      return rows;
    },

    async findActivePrivilegedPlatformRolesForShare(tx, userId) {
      const [rows] = await tx.execute(
        "SELECT role_code FROM platform_role_grants WHERE user_id = ? AND status = 'active' AND role_code IN ('platform_admin', 'platform_moderator') FOR SHARE",
        [userId],
      );
      return rows;
    },

    async findActivePlatformRoleGrantId(tx, userId, roleCode, { lock = null } = {}) {
      const lockClause = lock ? ` ${lock}` : '';
      const [rows] = await tx.execute(
        `SELECT id FROM platform_role_grants WHERE user_id = ? AND role_code = ? AND status = 'active'${lockClause}`,
        [userId, roleCode],
      );
      return rows;
    },

    async lockPlatformRoleGrantsByUserIds(tx, userIds) {
      if (!userIds.length) return [];
      const placeholders = userIds.map(() => '?').join(', ');
      const [rows] = await tx.execute(
        `SELECT id, user_id, role_code, status FROM platform_role_grants
           WHERE user_id IN (${placeholders}) ORDER BY id ASC FOR UPDATE`,
        userIds,
      );
      return rows;
    },

    async findActivePlatformRoleGrantsByUserIds(tx, userIds) {
      if (!userIds.length) return [];
      const placeholders = userIds.map(() => '?').join(', ');
      const [rows] = await tx.execute(
        `SELECT user_id, role_code FROM platform_role_grants WHERE status = 'active' AND user_id IN (${placeholders}) ORDER BY user_id ASC, role_code ASC`,
        userIds,
      );
      return rows;
    },

    async findActivePlatformAdminIdsForUpdate(tx) {
      const [rows] = await tx.execute(
        `SELECT g.user_id FROM platform_role_grants g
     JOIN users u ON u.id = g.user_id AND u.status = 'active' AND u.email_verified_at IS NOT NULL
     WHERE g.role_code = 'platform_admin' AND g.status = 'active'
     ORDER BY g.user_id ASC FOR UPDATE`,
      );
      return rows;
    },

    async findPlatformAdminGrantedBy(tx, userId) {
      const [rows] = await tx.execute(
        "SELECT granted_by_user_id FROM platform_role_grants WHERE user_id = ? AND role_code = 'platform_admin' AND status = 'active'",
        [userId],
      );
      return rows;
    },

    async insertPlatformRoleGrant(tx, { userId, roleCode, grantedByUserId }) {
      return tx.execute(
        "INSERT INTO platform_role_grants (user_id, role_code, status, granted_by_user_id, granted_at) VALUES (?, ?, 'active', ?, UTC_TIMESTAMP(3))",
        [userId, roleCode, grantedByUserId],
      );
    },

    async updatePlatformRoleGrantStatus(tx, { status, revokedByUserId, userId, roleCode }) {
      const [result] = await tx.execute(
        "UPDATE platform_role_grants SET status = ?, revoked_by_user_id = ?, revoked_at = UTC_TIMESTAMP(3) WHERE user_id = ? AND role_code = ? AND status = 'active'",
        [status, revokedByUserId, userId, roleCode],
      );
      return result;
    },

    async revokePlatformRoleGrantById(tx, { grantId, revokedByUserId }) {
      return tx.execute(
        `UPDATE platform_role_grants
             SET status = 'revoked', revoked_by_user_id = ?, revoked_at = UTC_TIMESTAMP(3)
             WHERE id = ? AND status = 'active'`,
        [revokedByUserId, grantId],
      );
    },

    async countActiveVerifiedPlatformRoleHolders(tx) {
      const [rows] = await tx.execute(
        `SELECT g.role_code, COUNT(*) AS total FROM platform_role_grants g
           JOIN users u ON u.id = g.user_id AND u.status = 'active' AND u.email_verified_at IS NOT NULL
           WHERE g.status = 'active' AND g.role_code IN ('platform_admin', 'platform_moderator') GROUP BY g.role_code`,
      );
      return rows;
    },

    async ensureOnboardingProgress(tx, { userId, programKey }) {
      return tx.execute(
        `INSERT INTO user_onboarding_progress
                   (user_id, program_key, latest_completed_version, dismissed_major_version, created_at, updated_at)
                 VALUES (?, ?, NULL, NULL, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))
                 ON DUPLICATE KEY UPDATE updated_at = updated_at`,
        [userId, programKey],
      );
    },

    // --- Organizations ---
    async findOrganizationByPublicId(tx, organizationPublicId) {
      const [rows] = await tx.execute(
        'SELECT id, public_id, status FROM organizations WHERE public_id = ? LIMIT 1',
        [organizationPublicId],
      );
      return rows[0] ?? null;
    },

    async findOrganizationIdAndPublicIdByPublicId(tx, organizationPublicId) {
      const [rows] = await tx.execute(
        'SELECT id, public_id FROM organizations WHERE public_id = ? LIMIT 1',
        [organizationPublicId],
      );
      return rows[0] ?? null;
    },

    async lockOrganizationByIdAndPublicId(tx, organizationId, organizationPublicId, lock = 'FOR SHARE') {
      const [rows] = await tx.execute(
        `SELECT id, public_id, status FROM organizations WHERE id = ? AND public_id = ? ${lock}`,
        [organizationId, organizationPublicId],
      );
      return rows[0] ?? null;
    },

    async lockOrganizationByIdForUpdate(tx, organizationId) {
      const [rows] = await tx.execute(
        'SELECT id, public_id, status FROM organizations WHERE id = ? FOR UPDATE',
        [organizationId],
      );
      return rows[0] ?? null;
    },

    async lockOrganizationByPublicIdForUpdate(tx, organizationPublicId) {
      const [rows] = await tx.execute(
        'SELECT id, public_id, status, name FROM organizations WHERE public_id = ? FOR UPDATE',
        [organizationPublicId],
      );
      return rows[0] ?? null;
    },

    async findOrganizationByName(tx, name) {
      const [rows] = await tx.execute('SELECT id FROM organizations WHERE name = ? LIMIT 1', [name]);
      return rows[0] ?? null;
    },

    async insertDraftOrganization(tx, { publicId, slug, name, createdByUserId }) {
      const [result] = await tx.execute(
        `INSERT INTO organizations (public_id, slug, name, status, created_by_user_id)
           VALUES (?, ?, ?, 'draft', ?)`,
        [publicId, slug, name, createdByUserId],
      );
      return result;
    },

    async approveOrganization(tx, { organizationId, verifiedByUserId }) {
      return tx.execute(
        `UPDATE organizations SET status = 'approved', verified_by_user_id = ?, verified_at = UTC_TIMESTAMP(3),
             suspended_at = NULL, suspend_reason = NULL, updated_at = UTC_TIMESTAMP(3) WHERE id = ?`,
        [verifiedByUserId, organizationId],
      );
    },

    async suspendOrganization(tx, { organizationId, reason }) {
      return tx.execute(
        `UPDATE organizations SET status = 'suspended', suspended_at = UTC_TIMESTAMP(3), suspend_reason = ?,
             updated_at = UTC_TIMESTAMP(3) WHERE id = ?`,
        [reason, organizationId],
      );
    },

    // --- Org memberships & roles ---
    async findOrgMembership(tx, organizationId, userId, { lock = null, includeLimit = true } = {}) {
      const limitClause = includeLimit ? ' LIMIT 1' : '';
      const lockClause = lock ? ` ${lock}` : '';
      const [rows] = await tx.execute(
        `SELECT id, organization_id, user_id, status,
            CAST(permission_version AS CHAR) AS permission_version
     FROM org_memberships WHERE organization_id = ? AND user_id = ?${limitClause}${lockClause}`,
        [organizationId, userId],
      );
      return rows[0] ?? null;
    },

    async findActiveOrgMembershipIdForShare(tx, { organizationId, userId }) {
      const [rows] = await tx.execute(
        "SELECT id FROM org_memberships WHERE organization_id = ? AND user_id = ? AND status = 'active' FOR SHARE",
        [organizationId, userId],
      );
      return rows;
    },

    async findActiveOrgAdminMembershipIdForShare(tx, userId) {
      const [rows] = await tx.execute(
        `SELECT om.id FROM org_memberships om
     JOIN membership_roles mr ON mr.org_membership_id = om.id AND mr.role_code = 'org_admin' AND mr.status = 'active'
     WHERE om.user_id = ? AND om.status = 'active' LIMIT 1 FOR SHARE`,
        [userId],
      );
      return rows;
    },

    async findActiveOrgAdminUserIds(tx, organizationId) {
      const [rows] = await tx.execute(
        `SELECT DISTINCT om.user_id
         FROM org_memberships om
         JOIN membership_roles mr ON mr.org_membership_id = om.id
           AND mr.role_code = 'org_admin' AND mr.status = 'active'
         WHERE om.organization_id = ? AND om.status = 'active'
         ORDER BY om.user_id ASC`,
        [organizationId],
      );
      return rows;
    },

    async findOrgMembershipUserIdById(tx, membershipId, organizationId) {
      const [rows] = await tx.execute(
        'SELECT user_id FROM org_memberships WHERE id = ? AND organization_id = ? LIMIT 1',
        [membershipId, organizationId],
      );
      return rows;
    },

    async findOrgMembershipForRevoke(tx, { organizationId, lookupId, selfLeave }) {
      const [rows] = await tx.execute(
        `SELECT id, user_id FROM org_memberships
             WHERE ${selfLeave ? 'user_id' : 'id'} = ? AND organization_id = ? LIMIT 1`,
        [lookupId, organizationId],
      );
      return rows;
    },

    async findActiveOrgMembershipForShareUpdate(tx, { membershipId, organizationId }) {
      const [rows] = await tx.execute(
        "SELECT id, user_id FROM org_memberships WHERE id = ? AND organization_id = ? AND status = 'active' FOR UPDATE",
        [membershipId, organizationId],
      );
      return rows;
    },

    async listOrgMembershipCandidatesByUserIds(tx, organizationId, userIds) {
      const placeholders = userIds.map(() => '?').join(', ');
      const [rows] = await tx.execute(
        `SELECT id, user_id, organization_id, status,
            CAST(permission_version AS CHAR) AS permission_version
     FROM org_memberships
     WHERE organization_id = ? AND user_id IN (${placeholders})
     ORDER BY id ASC`,
        [organizationId, ...userIds],
      );
      return rows;
    },

    async lockOrgMembershipById(tx, membershipId, lockMode) {
      const [rows] = await tx.execute(
        `SELECT id, user_id, organization_id, status,
              CAST(permission_version AS CHAR) AS permission_version
       FROM org_memberships WHERE id = ? ${lockMode}`,
        [membershipId],
      );
      return rows[0] ?? null;
    },

    async lockTargetOrgMembershipForUpdate(tx, organizationId, userId) {
      const [rows] = await tx.execute(
        `SELECT id, user_id, organization_id, status,
                CAST(permission_version AS CHAR) AS permission_version
         FROM org_memberships WHERE organization_id = ? AND user_id = ? FOR UPDATE`,
        [organizationId, userId],
      );
      return rows[0] ?? null;
    },

    async lockOrgMembershipStatusForUpdate(tx, organizationId, userId) {
      const [rows] = await tx.execute(
        'SELECT id, status, permission_version FROM org_memberships WHERE organization_id = ? AND user_id = ? FOR UPDATE',
        [organizationId, userId],
      );
      return rows[0] ?? null;
    },

    async lockAllOrgMembershipsForUpdate(tx, organizationId) {
      const [rows] = await tx.execute(
        `SELECT id, user_id, organization_id, status, CAST(permission_version AS CHAR) AS permission_version
     FROM org_memberships WHERE organization_id = ? ORDER BY id ASC FOR UPDATE`,
        [organizationId],
      );
      return rows;
    },

    async listActiveOrgMembershipUsers(tx, organizationId) {
      const [rows] = await tx.execute(
        "SELECT id, user_id FROM org_memberships WHERE organization_id = ? AND status = 'active' ORDER BY id ASC",
        [organizationId],
      );
      return rows;
    },

    /** Every membership an account ever had, ended ones included: used to release what hung on them. */
    async listMembershipsOfUser(tx, userId) {
      const [rows] = await tx.execute('SELECT id, organization_id FROM org_memberships WHERE user_id = ? ORDER BY organization_id ASC, id ASC', [userId]);
      return rows;
    },

    async lockActiveOrgMembershipsForUpdate(tx, organizationId) {
      const [rows] = await tx.execute(
        "SELECT id, user_id, status FROM org_memberships WHERE organization_id = ? AND status = 'active' ORDER BY id ASC FOR UPDATE",
        [organizationId],
      );
      return rows;
    },

    async lockActiveOrgAdminsForUpdate(tx, organizationId) {
      const [rows] = await tx.execute(
        `SELECT om.id AS membership_id, u.id AS user_id, u.public_id, u.status AS user_status, u.email_verified_at, mr.id AS role_id
           FROM org_memberships om
           JOIN users u ON u.id = om.user_id
           JOIN membership_roles mr ON mr.org_membership_id = om.id AND mr.role_code = 'org_admin' AND mr.status = 'active'
           WHERE om.organization_id = ? AND om.status = 'active'
           ORDER BY om.id ASC FOR UPDATE`,
        [organizationId],
      );
      return rows;
    },

    async listOrgAdminsByPublicId(tx, organizationPublicId) {
      const [rows] = await tx.execute(
        `SELECT u.public_id AS userId, u.display_name AS displayName, u.email_display AS email, u.status
         FROM organizations o
         JOIN org_memberships om ON om.organization_id = o.id AND om.status = 'active'
         JOIN membership_roles mr ON mr.org_membership_id = om.id AND mr.role_code = 'org_admin' AND mr.status = 'active'
         JOIN users u ON u.id = om.user_id
         WHERE o.public_id = ?
         ORDER BY u.display_name ASC, u.id ASC`,
        [organizationPublicId],
      );
      return rows;
    },

    /** Active groups that would be left without an owner if this account closed. */
    async listSoleOwnedGroups(tx, { userPublicId, organizationId = null }) {
      const [rows] = await tx.execute(
        `SELECT sg.id, sg.public_id AS groupPublicId, sg.name AS groupName
         FROM users u
         JOIN group_memberships gm ON gm.user_id = u.id AND gm.status = 'active' AND gm.role_code = 'group_owner'
         JOIN study_groups sg ON sg.id = gm.study_group_id AND sg.status = 'active'
         WHERE u.public_id = ? ${organizationId === null ? '' : 'AND sg.organization_id = ?'}
         ORDER BY sg.name ASC, sg.id ASC`,
        organizationId === null ? [userPublicId] : [userPublicId, organizationId],
      );
      return rows;
    },

    async keepsInternalRoleWithoutOrgAdmin(tx, { organizationId, userPublicId }) {
      const [rows] = await tx.execute(
        `SELECT mr.id FROM users u JOIN org_memberships om ON om.user_id = u.id AND om.organization_id = ? AND om.status = 'active'
           JOIN membership_roles mr ON mr.org_membership_id = om.id AND mr.status = 'active' AND mr.role_code IN ('learner', 'instructor', 'mentor')
          WHERE u.public_id = ? LIMIT 1`,
        [organizationId, userPublicId],
      );
      return rows.length > 0;
    },

    /** Members who may own the group; the change itself checks them again under lock. */
    async listGroupSuccessorCandidates(tx, { groupId, excludedUserPublicId, term, limit }) {
      const params = [groupId, excludedUserPublicId, ...(term ? [term] : [])];
      const [rows] = await tx.execute(
        `SELECT u.public_id AS userPublicId, u.display_name AS displayName, gm.role_code AS roleCode
         FROM group_memberships gm
         JOIN study_groups sg ON sg.id = gm.study_group_id
         JOIN users u ON u.id = gm.user_id
         WHERE gm.study_group_id = ? AND gm.status = 'active' AND u.public_id <> ? AND ${eligibleOwnerSql({ user: 'u', group: 'sg' })}
           ${term ? 'AND LOCATE(?, LOWER(u.display_name)) > 0' : ''}
         ORDER BY FIELD(gm.role_code, 'group_owner', 'group_moderator', 'member'), u.display_name ASC, u.id ASC
         LIMIT ${Number(limit)}`,
        params,
      );
      return rows;
    },

    async insertOrgMembership(tx, { userId, organizationId, assignedByUserId, explicitDefaults = false }) {
      const sql = explicitDefaults
        ? `INSERT INTO org_memberships
                   (user_id, organization_id, status, permission_version, assigned_by_user_id, created_at, updated_at)
                 VALUES (?, ?, 'active', 1, ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`
        : `INSERT INTO org_memberships (user_id, organization_id, status, assigned_by_user_id)
             VALUES (?, ?, 'active', ?)`;
      const [result] = await tx.execute(sql, [userId, organizationId, assignedByUserId]);
      return result;
    },

    async reactivateOrgMembership(tx, { membershipId, organizationId = null, userId = null, assignedByUserId }) {
      if (organizationId !== null && userId !== null) {
        return tx.execute(
          `UPDATE org_memberships
                 SET status = 'active', permission_version = permission_version + 1,
                     assigned_by_user_id = ?, revoked_by_user_id = NULL, revoked_at = NULL,
                     revoke_reason = NULL, updated_at = UTC_TIMESTAMP(3)
                 WHERE id = ? AND organization_id = ? AND user_id = ? AND status = 'revoked'`,
          [assignedByUserId, membershipId, organizationId, userId],
        );
      }
      return tx.execute(
        `UPDATE org_memberships SET status = 'active', permission_version = permission_version + 1,
             assigned_by_user_id = ?, revoked_by_user_id = NULL, revoked_at = NULL, revoke_reason = NULL,
             updated_at = UTC_TIMESTAMP(3) WHERE id = ?`,
        [assignedByUserId, membershipId],
      );
    },

    async incrementOrgMembershipPermissionVersion(tx, { membershipId, organizationId = null, userId = null, requireActive = false }) {
      if (organizationId !== null && userId !== null) {
        return tx.execute(
          `UPDATE org_memberships
                 SET permission_version = permission_version + 1, updated_at = UTC_TIMESTAMP(3)
                 WHERE id = ? AND organization_id = ? AND user_id = ? AND status = 'active'`,
          [membershipId, organizationId, userId],
        );
      }
      if (requireActive) {
        return tx.execute(
          "UPDATE org_memberships SET permission_version = permission_version + 1, updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND status = 'active'",
          [membershipId],
        );
      }
      return tx.execute(
        'UPDATE org_memberships SET permission_version = permission_version + 1, updated_at = UTC_TIMESTAMP(3) WHERE id = ?',
        [membershipId],
      );
    },

    async revokeOrgMembership(tx, { membershipId, organizationId, actorUserId, reason }) {
      return tx.execute(
        `UPDATE org_memberships
     SET status = 'revoked', permission_version = permission_version + 1,
         revoked_by_user_id = ?, revoked_at = UTC_TIMESTAMP(3), revoke_reason = ?, updated_at = UTC_TIMESTAMP(3)
     WHERE id = ? AND organization_id = ? AND status = 'active'`,
        [actorUserId, reason, membershipId, organizationId],
      );
    },

    // --- Membership roles ---
    async findActiveMembershipRoles(tx, membershipId, { lock = null } = {}) {
      const lockClause = lock ? ` ${lock}` : '';
      const [rows] = await tx.execute(
        `SELECT role_code FROM membership_roles WHERE org_membership_id = ? AND status = 'active' ORDER BY role_code ASC${lockClause}`,
        [membershipId],
      );
      return rows;
    },

    async findActiveMembershipRolesUnorderedForShare(tx, membershipId) {
      const [rows] = await tx.execute(
        "SELECT role_code FROM membership_roles WHERE org_membership_id = ? AND status = 'active' FOR SHARE",
        [membershipId],
      );
      return rows;
    },

    async findOrgAdminAssignedBy(tx, { organizationId, actorUserId }) {
      const [rows] = await tx.execute(
        `SELECT mr.assigned_by_user_id FROM membership_roles mr
     JOIN org_memberships om ON om.id = mr.org_membership_id
     WHERE om.organization_id = ? AND om.user_id = ? AND mr.role_code = 'org_admin' AND mr.status = 'active' FOR SHARE`,
        [organizationId, actorUserId],
      );
      return rows;
    },

    async lockMembershipRolesByMembershipIds(tx, membershipIds) {
      if (!membershipIds.length) return [];
      const placeholders = membershipIds.map(() => '?').join(', ');
      const [rows] = await tx.execute(
        `SELECT id, org_membership_id, role_code, status
       FROM membership_roles WHERE org_membership_id IN (${placeholders})
       ORDER BY id ASC FOR UPDATE`,
        membershipIds,
      );
      return rows;
    },

    async lockMembershipRolesByMembershipId(tx, membershipId) {
      const [rows] = await tx.execute(
        'SELECT id, role_code, status FROM membership_roles WHERE org_membership_id = ? ORDER BY id ASC FOR UPDATE',
        [membershipId],
      );
      return rows;
    },

    async revokeMembershipRoleById(tx, { roleId, actorUserId }) {
      return tx.execute(
        "UPDATE membership_roles SET status = 'revoked', revoked_by_user_id = ?, revoked_at = UTC_TIMESTAMP(3), updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND status = 'active'",
        [actorUserId, roleId],
      );
    },

    async revokeAllActiveMembershipRoles(tx, { membershipId, actorUserId }) {
      return tx.execute(
        `UPDATE membership_roles SET status = 'revoked', revoked_by_user_id = ?, revoked_at = UTC_TIMESTAMP(3), updated_at = UTC_TIMESTAMP(3)
     WHERE org_membership_id = ? AND status = 'active'`,
        [actorUserId, membershipId],
      );
    },

    async reactivateMembershipRoleById(tx, { roleId, actorUserId, requireRevoked = true }) {
      const sql = requireRevoked
        ? "UPDATE membership_roles SET status = 'active', assigned_by_user_id = ?, revoked_by_user_id = NULL, revoked_at = NULL, updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND status = 'revoked'"
        : `UPDATE membership_roles SET status = 'active', assigned_by_user_id = ?, revoked_by_user_id = NULL,
             revoked_at = NULL, updated_at = UTC_TIMESTAMP(3) WHERE id = ?`;
      return tx.execute(sql, [actorUserId, roleId]);
    },

    async insertMembershipRole(tx, { membershipId, roleCode, assignedByUserId, includeTimestamps = true }) {
      if (includeTimestamps) {
        return tx.execute(
          "INSERT INTO membership_roles (org_membership_id, role_code, status, assigned_by_user_id, created_at, updated_at) VALUES (?, ?, 'active', ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))",
          [membershipId, roleCode, assignedByUserId],
        );
      }
      return tx.execute(
        `INSERT INTO membership_roles (org_membership_id, role_code, status, assigned_by_user_id)
             VALUES (?, 'org_admin', 'active', ?)`,
        [membershipId, assignedByUserId],
      );
    },

    // --- Org member listing ---
    async listOrgMembers(tx, { organizationId, limit, offset, list = null, includeRoleCounts = false }) {
      const select = `SELECT om.id AS membershipId, u.public_id AS userPublicId, u.display_name AS displayName, u.email_display AS email
             FROM org_memberships om JOIN users u ON u.id = om.user_id
             WHERE om.organization_id = ? AND om.status = 'active'`;
      const found = list ? await runListQuery(tx, select, [organizationId], list) : null;
      const [counts] = await tx.execute(
        "SELECT COUNT(*) AS total FROM org_memberships WHERE organization_id = ? AND status = 'active'",
        [organizationId],
      );
      const members = found
        ? found.rows
        : (await tx.execute(
          `${select}
             ORDER BY u.display_name ASC, om.id ASC LIMIT ? OFFSET ?`,
          [organizationId, limit, offset],
        ))[0];
      const ids = members.map((member) => member.membershipId);
      const [roleRows] = ids.length
        ? await tx.execute(
          `SELECT org_membership_id, role_code FROM membership_roles WHERE status = 'active' AND org_membership_id IN (${ids.map(() => '?').join(', ')}) ORDER BY org_membership_id ASC, role_code ASC`,
          ids,
        )
        : [[]];
      const rolesByMembership = new Map();
      for (const row of roleRows) {
        const key = String(row.org_membership_id);
        rolesByMembership.set(key, [...(rolesByMembership.get(key) ?? []), row.role_code]);
      }
      const employerIds = members
        .map((member) => member.membershipId)
        .filter((id) => rolesByMembership.get(String(id))?.includes('employer'));
      const [shareRows] = employerIds.length
        ? await tx.execute(
          `SELECT org_membership_id, share_code FROM org_share_grants WHERE status = 'active' AND org_membership_id IN (${employerIds.map(() => '?').join(', ')}) ORDER BY org_membership_id ASC, share_code ASC`,
          employerIds,
        )
        : [[]];
      const [totals] = includeRoleCounts
        ? await tx.execute(
          `SELECT mr.role_code, COUNT(*) AS total FROM membership_roles mr JOIN org_memberships om ON om.id = mr.org_membership_id
               WHERE om.organization_id = ? AND om.status = 'active' AND mr.status = 'active' GROUP BY mr.role_code`,
          [organizationId],
        )
        : [null];
      return {
        members,
        rolesByMembership,
        employerIds,
        shareRows,
        total: Number(counts[0]?.total ?? 0),
        foundPagination: found?.pagination ?? null,
        totals,
      };
    },

    // --- Share grants ---
    async findActiveShareGrant(tx, { organizationId, membershipId, shareCode }) {
      const [rows] = await tx.execute(
        "SELECT id FROM org_share_grants WHERE organization_id = ? AND org_membership_id = ? AND share_code = ? AND status = 'active' FOR SHARE",
        [organizationId, membershipId, shareCode],
      );
      return rows;
    },

    async grantShare(tx, { organizationId, membershipId, shareCode, actorUserId }) {
      return tx.execute(
        `INSERT INTO org_share_grants (organization_id, org_membership_id, share_code, status, granted_by_user_id, granted_at)
               VALUES (?, ?, ?, 'active', ?, UTC_TIMESTAMP(3))
               ON DUPLICATE KEY UPDATE status = 'active', granted_by_user_id = VALUES(granted_by_user_id), granted_at = VALUES(granted_at), revoked_by_user_id = NULL, revoked_at = NULL`,
        [organizationId, membershipId, shareCode, actorUserId],
      );
    },

    async revokeShare(tx, { membershipId, shareCode, actorUserId }) {
      return tx.execute(
        "UPDATE org_share_grants SET status = 'revoked', revoked_by_user_id = ?, revoked_at = UTC_TIMESTAMP(3) WHERE org_membership_id = ? AND share_code = ? AND status = 'active'",
        [actorUserId, membershipId, shareCode],
      );
    },

    async revokeAllShares(tx, { membershipId, actorUserId }) {
      return tx.execute(
        "UPDATE org_share_grants SET status = 'revoked', revoked_by_user_id = ?, revoked_at = UTC_TIMESTAMP(3) WHERE org_membership_id = ? AND status = 'active'",
        [actorUserId, membershipId],
      );
    },

    // --- Role / membership duty release ---
    async revokeInstructorAssignmentByRole(tx, { membershipId, role }) {
      return tx.execute(
        "UPDATE instructor_assignments SET status = 'revoked', revoked_at = UTC_TIMESTAMP(3) WHERE org_membership_id = ? AND role_scope = ? AND status = 'active'",
        [membershipId, role],
      );
    },

    async revokeAllInstructorAssignments(tx, membershipId) {
      return tx.execute(
        "UPDATE instructor_assignments SET status = 'revoked', revoked_at = UTC_TIMESTAMP(3) WHERE org_membership_id = ? AND status = 'active'",
        [membershipId],
      );
    },

    async lockInstructorAssignmentsByMembership(tx, membershipId) {
      return tx.execute(
        'SELECT id FROM instructor_assignments WHERE org_membership_id = ? ORDER BY id FOR UPDATE',
        [membershipId],
      );
    },

    async lockCohortMembershipsByMembership(tx, membershipId) {
      return tx.execute(
        'SELECT id FROM cohort_memberships WHERE org_membership_id = ? ORDER BY id FOR UPDATE',
        [membershipId],
      );
    },

    async revokeAllCohortMemberships(tx, membershipId) {
      return tx.execute(
        "UPDATE cohort_memberships SET status = 'revoked', revoked_at = UTC_TIMESTAMP(3) WHERE org_membership_id = ? AND status = 'active'",
        [membershipId],
      );
    },

    async revokeGranteeConsents(tx, { organizationId, userId }) {
      return tx.execute(
        "UPDATE consent_records SET status = 'revoked', revoked_at = UTC_TIMESTAMP(3) WHERE org_scope_id = ? AND grantee_user_id = ? AND status = 'active'",
        [organizationId, userId],
      );
    },

    async lockActiveOrgConsents(tx, { organizationId, userId }) {
      const [rows] = await tx.execute(
        `SELECT id FROM consent_records
     WHERE org_scope_id = ? AND status = 'active' AND (owner_user_id = ? OR grantee_user_id = ?)
     ORDER BY id FOR UPDATE`,
        [organizationId, userId, userId],
      );
      return rows;
    },

    async revokeOrgConsents(tx, { organizationId, userId }) {
      return tx.execute(
        `UPDATE consent_records SET status = 'revoked', revoked_at = UTC_TIMESTAMP(3)
     WHERE org_scope_id = ? AND status = 'active' AND (owner_user_id = ? OR grantee_user_id = ?)`,
        [organizationId, userId, userId],
      );
    },

    async lockActiveScopedShares(tx, membershipId) {
      const [rows] = await tx.execute(
        "SELECT id FROM membership_scoped_shares WHERE org_membership_id = ? AND share_status = 'active' ORDER BY id FOR UPDATE",
        [membershipId],
      );
      return rows;
    },

    async revokeActiveScopedShares(tx, membershipId) {
      return tx.execute(
        `UPDATE membership_scoped_shares SET share_status = 'revoked', revoked_at = UTC_TIMESTAMP(3)
     WHERE org_membership_id = ? AND share_status = 'active'`,
        [membershipId],
      );
    },

    async lockSupportCasesForHandler(tx, { organizationId, userId }) {
      const [rows] = await tx.execute(
        `SELECT id, status FROM support_cases
     WHERE organization_id = ? AND assigned_handler_user_id = ? ORDER BY id FOR UPDATE`,
        [organizationId, userId],
      );
      return rows;
    },

    async unassignSupportCasesForHandler(tx, { organizationId, userId }) {
      return tx.execute(
        `UPDATE support_cases SET assigned_handler_user_id = NULL, updated_at = UTC_TIMESTAMP(3)
     WHERE organization_id = ? AND assigned_handler_user_id = ?`,
        [organizationId, userId],
      );
    },

    async insertCaseStatusHistory(tx, { supportCaseId, fromStatus, toStatus, changedByUserId, reason }) {
      return tx.execute(
        `INSERT INTO case_status_history
         (support_case_id, from_status, to_status, changed_by_user_id, actor_role_label, reason_text, created_at)
       VALUES (?, ?, ?, ?, 'org_admin', ?, UTC_TIMESTAMP(3))`,
        [supportCaseId, fromStatus, toStatus, changedByUserId, reason],
      );
    },

    async lockImprovementProposalsForOwner(tx, { organizationId, userId }) {
      const [rows] = await tx.execute(
        `SELECT id FROM improvement_proposals
     WHERE organization_id = ? AND owner_user_id = ? ORDER BY id FOR UPDATE`,
        [organizationId, userId],
      );
      return rows;
    },

    async clearImprovementProposalOwners(tx, { organizationId, userId }) {
      return tx.execute(
        'UPDATE improvement_proposals SET owner_user_id = NULL, updated_at = UTC_TIMESTAMP(3) WHERE organization_id = ? AND owner_user_id = ?',
        [organizationId, userId],
      );
    },

    // --- Platform governance requests & security incidents ---
    async lockPlatformRoleRequestByPublicId(tx, publicId) {
      const [rows] = await tx.execute(
        `SELECT id, public_id, target_user_id, role_code, action, status, requested_by_user_id, expires_at <= UTC_TIMESTAMP(3) AS expired
       FROM platform_role_requests WHERE public_id = ? FOR UPDATE`,
        [publicId],
      );
      return rows[0] ?? null;
    },

    async readPlatformRoleRequestDecisionsForShare(tx, requestId) {
      const [rows] = await tx.execute(
        'SELECT approver_user_id AS approverId, decision FROM platform_role_request_approvals WHERE request_id = ? FOR SHARE',
        [requestId],
      );
      return rows;
    },

    async cancelExpiredPendingPlatformRoleRequests(tx, { targetUserId, roleCode }) {
      return tx.execute(
        "UPDATE platform_role_requests SET status = 'cancelled', decided_at = UTC_TIMESTAMP(3) WHERE target_user_id = ? AND role_code = ? AND status = 'pending' AND expires_at <= UTC_TIMESTAMP(3)",
        [targetUserId, roleCode],
      );
    },

    async insertPlatformRoleRequest(tx, {
      publicId,
      targetUserId,
      roleCode,
      action,
      requestedByUserId,
      reason,
      evidenceRef,
      ttlDays,
    }) {
      return tx.execute(
        `INSERT INTO platform_role_requests (public_id, target_user_id, role_code, action, status, requested_by_user_id, reason, evidence_ref, requested_at, expires_at)
             VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, UTC_TIMESTAMP(3), DATE_ADD(UTC_TIMESTAMP(3), INTERVAL ${Number(ttlDays)} DAY))`,
        [publicId, targetUserId, roleCode, action, requestedByUserId, reason, evidenceRef],
      );
    },

    async updatePlatformRoleRequestStatus(tx, { requestId, status, decidedByUserId, operatorRef = null, includeOperatorRef = false }) {
      const allowedStatuses = new Set(['approved', 'rejected', 'cancelled']);
      if (!allowedStatuses.has(status)) {
        throw new Error(`Invalid platform_role_requests status: ${String(status)}`);
      }
      if (includeOperatorRef) {
        return tx.execute(
          `UPDATE platform_role_requests SET status = '${status}', decided_by_user_id = ?, operator_ref = ?, decided_at = UTC_TIMESTAMP(3) WHERE id = ?`,
          [decidedByUserId, operatorRef, requestId],
        );
      }
      return tx.execute(
        `UPDATE platform_role_requests SET status = '${status}', decided_by_user_id = ?, decided_at = UTC_TIMESTAMP(3) WHERE id = ?`,
        [decidedByUserId, requestId],
      );
    },

    async insertPlatformRoleRequestApproval(tx, { requestId, approverUserId, decision }) {
      return tx.execute(
        'INSERT INTO platform_role_request_approvals (request_id, approver_user_id, decision, decided_at) VALUES (?, ?, ?, UTC_TIMESTAMP(3))',
        [requestId, approverUserId, decision],
      );
    },

    async lockSecurityIncidentByPublicId(tx, incidentPublicId) {
      const [rows] = await tx.execute(
        'SELECT id, user_id, opened_by_user_id, reviewed_at FROM account_security_incidents WHERE public_id = ? FOR UPDATE',
        [incidentPublicId],
      );
      return rows[0] ?? null;
    },

    async markSecurityIncidentReviewed(tx, { incidentId, reviewedByUserId, reviewNote }) {
      return tx.execute(
        'UPDATE account_security_incidents SET reviewed_by_user_id = ?, review_note = ?, reviewed_at = UTC_TIMESTAMP(3) WHERE id = ?',
        [reviewedByUserId, reviewNote, incidentId],
      );
    },

    async getEscalatedReportCounts(tx, { overdueHighHours, overdueNormalHours }) {
      const [rows] = await tx.execute(
        `SELECT COUNT(*) AS escalated,
                  COALESCE(SUM(severity = 'high'), 0) AS high,
                  COALESCE(SUM(assigned_to_user_id IS NULL), 0) AS unclaimed,
                  COALESCE(SUM(COALESCE(escalated_at, created_at) <= DATE_SUB(UTC_TIMESTAMP(3), INTERVAL IF(severity = 'high', ${Number(overdueHighHours)}, ${Number(overdueNormalHours)}) HOUR)), 0) AS overdue
             FROM content_reports WHERE status = 'escalated'`,
      );
      return rows[0] ?? null;
    },

    async listPendingPlatformRoleRequests(tx) {
      const [rows] = await tx.execute(
        `SELECT r.id, r.public_id, r.role_code, r.action, r.reason, r.evidence_ref, r.requested_at, r.expires_at,
                  r.requested_by_user_id, r.target_user_id,
                  target.display_name AS targetName, target.email_display AS targetEmail, asker.display_name AS requesterName
             FROM platform_role_requests r
             JOIN users target ON target.id = r.target_user_id
             JOIN users asker ON asker.id = r.requested_by_user_id
            WHERE r.status = 'pending' AND r.expires_at > UTC_TIMESTAMP(3)
            ORDER BY r.requested_at ASC`,
      );
      return rows;
    },

    async listPlatformRoleRequestApprovals(tx, requestId) {
      const [rows] = await tx.execute(
        `SELECT a.decision, a.decided_at AS decidedAt, u.display_name AS approverName, a.operator_ref IS NOT NULL AS byOperator
               FROM platform_role_request_approvals a LEFT JOIN users u ON u.id = a.approver_user_id
              WHERE a.request_id = ? ORDER BY a.decided_at ASC, a.id ASC`,
        [requestId],
      );
      return rows;
    },

    async listActivePlatformAdminIds(tx) {
      const [rows] = await tx.execute(
        `SELECT DISTINCT u.id FROM platform_role_grants g JOIN users u ON u.id = g.user_id
          WHERE g.role_code = 'platform_admin' AND g.status = 'active' AND u.status = 'active' AND u.email_verified_at IS NOT NULL`,
      );
      return rows.map((row) => String(row.id));
    },

    async listPendingClosureRequests(tx) {
      const [rows] = await tx.execute(
        `SELECT r.public_id AS requestId, r.reason, r.requested_at AS requestedAt, r.expires_at AS expiresAt,
                  r.target_user_id, r.requested_by_user_id, target.public_id AS targetUserId,
                  target.display_name AS targetName, target.email_display AS targetEmail, asker.display_name AS requesterName
             FROM account_closure_requests r
             JOIN users target ON target.id = r.target_user_id
             JOIN users asker ON asker.id = r.requested_by_user_id
            WHERE r.status = 'pending' AND r.expires_at > UTC_TIMESTAMP(3)
            ORDER BY r.requested_at ASC`,
      );
      return rows;
    },

    async listUnreviewedSecurityIncidents(tx) {
      const [rows] = await tx.execute(
        `SELECT i.public_id AS incidentId, i.incident_ref AS incidentRef, i.external_ref AS externalRef, i.reason, i.opened_at AS openedAt,
                  i.user_id, i.opened_by_user_id, u.display_name AS accountName, o.display_name AS openedByName
             FROM account_security_incidents i
             JOIN users u ON u.id = i.user_id JOIN users o ON o.id = i.opened_by_user_id
            WHERE i.reviewed_at IS NULL ORDER BY i.opened_at ASC`,
      );
      return rows;
    },

    // --- Platform Admin read lists ---
    async listOrganizations(tx, { term, rawSearch, status, sortColumn, direction, limit, offset }) {
      const where = [];
      const params = [];
      if (term) {
        where.push(`(LOCATE(?, LOWER(o.name)) > 0 OR ${asText('o.public_id')} = ?)`);
        params.push(term, rawSearch);
      }
      if (status) {
        where.push('o.status = ?');
        params.push(status);
      }
      const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const [countRows] = await tx.execute(`SELECT COUNT(*) AS total FROM organizations o ${clause}`, params);
      const [rows] = await tx.execute(
        `SELECT o.public_id AS organizationPublicId, o.name, o.status, o.created_at AS createdAt,
           (SELECT COUNT(DISTINCT om.user_id)
            FROM org_memberships om
            JOIN membership_roles mr ON mr.org_membership_id = om.id AND mr.role_code = 'org_admin' AND mr.status = 'active'
            JOIN users u ON u.id = om.user_id AND u.status = 'active' AND u.email_verified_at IS NOT NULL
            WHERE om.organization_id = o.id AND om.status = 'active') AS activeOrgAdminCount
         FROM organizations o ${clause}
         ORDER BY ${sortColumn} ${direction === 'asc' ? 'ASC' : 'DESC'}, o.id ASC
         LIMIT ? OFFSET ?`,
        [...params, limit, offset],
      );
      return { rows, total: Number(countRows[0]?.total ?? 0) };
    },

    async listUsers(tx, { term, rawTerm, status, emailVerified, platformRole, sortColumn, direction, limit, offset }) {
      const where = [];
      const params = [];
      if (term) {
        where.push(`(${asText('u.public_id')} = ? OR LOCATE(?, LOWER(u.email_normalized)) > 0 OR LOCATE(?, LOWER(u.display_name)) > 0)`);
        params.push(rawTerm, term, term);
      }
      if (status) {
        where.push('u.status = ?');
        params.push(status);
      }
      if (emailVerified !== null) {
        where.push(emailVerified ? 'u.email_verified_at IS NOT NULL' : 'u.email_verified_at IS NULL');
      }
      if (platformRole) {
        where.push("EXISTS (SELECT 1 FROM platform_role_grants rf WHERE rf.user_id = u.id AND rf.role_code = ? AND rf.status = 'active')");
        params.push(platformRole);
      }
      const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const [countRows] = await tx.execute(`SELECT COUNT(*) AS total FROM users u ${clause}`, params);
      const [rows] = await tx.execute(
        `SELECT u.id, u.public_id AS userPublicId, u.display_name AS displayName, u.email_display AS email,
           (u.email_verified_at IS NOT NULL) AS emailVerified, u.status, u.created_at AS createdAt
         FROM users u ${clause}
         ORDER BY ${sortColumn} ${direction === 'asc' ? 'ASC' : 'DESC'}, u.id ASC
         LIMIT ? OFFSET ?`,
        [...params, limit, offset],
      );
      return { rows, total: Number(countRows[0]?.total ?? 0) };
    },

    // --- Audit log query ---
    async listAuditLogs(tx, {
      platformScope,
      orgId = null,
      scopedActions,
      dateFrom,
      dateTo,
      actionType,
      outcome,
      q,
      matchingActions = [],
      matchingTargetTypes = [],
      withheldActorCodes = [],
      sortColumn,
      sortDirection,
      limit,
      offset,
    }) {
      const params = platformScope ? [...scopedActions] : [orgId, ...scopedActions];
      const actionPlaceholders = scopedActions.map(() => '?').join(', ');
      const where = platformScope
        ? `WHERE a.action_code IN (${actionPlaceholders})`
        : `WHERE a.organization_id = ? AND a.action_code IN (${actionPlaceholders})`;
      const clauses = [];
      if (dateFrom) {
        clauses.push('a.created_at >= ?');
        params.push(`${dateFrom} 00:00:00.000`);
      }
      if (dateTo) {
        clauses.push('a.created_at < DATE_ADD(?, INTERVAL 1 DAY)');
        params.push(`${dateTo} 00:00:00.000`);
      }
      if (actionType) {
        clauses.push('a.action_code = ?');
        params.push(actionType);
      }
      if (outcome) {
        clauses.push('a.outcome = ?');
        params.push(outcome);
      }
      // A name nobody may see is not searchable either, or the search itself would give it away.
      const actorName = `CASE WHEN a.action_code IN (${withheldActorCodes.map((code) => `'${code}'`).join(', ')})${platformScope ? '' : " OR LEFT(a.action_code, 9) = 'PLATFORM_'"}
        THEN NULL ELSE au.display_name END`;
      if (q) {
        const pattern = `%${q.replace(/[\\%_]/gu, '\\$&')}%`;
        const matches = [asText('a.action_code'), asText('a.target_type'), actorName, asText(AUDIT_TARGET_NAME)].map((text) => `${text} LIKE ?`);
        params.push(pattern, pattern, pattern, pattern);
        if (platformScope) {
          matches.push('o.name LIKE ?');
          params.push(pattern);
        }
        for (const [column, values] of [['a.action_code', matchingActions], ['a.target_type', matchingTargetTypes]]) {
          if (values.length === 0) continue;
          matches.push(`${column} IN (${values.map(() => '?').join(', ')})`);
          params.push(...values);
        }
        clauses.push(`(${matches.join(' OR ')})`);
      }
      const clause = clauses.length ? ` AND ${clauses.join(' AND ')}` : '';
      const joins = 'LEFT JOIN users au ON au.id = a.actor_user_id LEFT JOIN organizations o ON o.id = a.organization_id';
      const [counts] = await tx.execute(`SELECT COUNT(*) AS total FROM audit_logs a ${q ? joins : ''} ${where}${clause}`, params);
      const [rows] = await tx.execute(
        `SELECT a.id AS auditId, a.action_code AS actionCode, a.target_type AS targetType, a.outcome, a.created_at AS createdAt,
                ${actorName} AS actorName, ${AUDIT_TARGET_NAME} AS targetName${platformScope ? ', o.name AS organizationName' : ''}
           FROM audit_logs a ${joins} ${where}${clause}
           ORDER BY ${sortColumn} ${sortDirection}, a.id ${sortDirection} LIMIT ? OFFSET ?`,
        [...params, limit, offset],
      );
      return { rows, total: Number(counts[0]?.total ?? 0) };
    },
  });
}
