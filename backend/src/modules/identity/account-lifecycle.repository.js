import { eligibleOwnerSql } from '../community/group-owner-rule.js';
/**
 * Account lifecycle & transactional password step-up repository.
 * Holds all parameterized SQL queries used by account-lifecycle.service.js and
 * transactional-password-step-up.js. Every method accepts `tx` so callers control
 * transaction boundaries and locking order.
 */
export function createAccountLifecycleRepository() {
  async function findUserById(tx, userId, { lock = false } = {}) {
    const [rows] = await tx.execute(
      `SELECT id, public_id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ? LIMIT 1${lock ? ' FOR UPDATE' : ''}`,
      [userId],
    );
    return rows[0] ?? null;
  }

  async function findActivePlatformRolesByUserId(tx, userId, { lock = false } = {}) {
    const [rows] = await tx.execute(
      `SELECT role_code FROM platform_role_grants WHERE user_id = ? AND status = 'active' ORDER BY role_code ASC${lock ? ' FOR UPDATE' : ''}`,
      [userId],
    );
    return rows.map((row) => row.role_code);
  }

  async function findUserRefByPublicId(tx, publicId) {
    const [rows] = await tx.execute(
      'SELECT id, public_id FROM users WHERE public_id = ? LIMIT 1',
      [publicId],
    );
    return rows[0] ?? null;
  }

  async function findUserRefById(tx, id) {
    const [rows] = await tx.execute(
      'SELECT id, public_id FROM users WHERE id = ? LIMIT 1',
      [id],
    );
    return rows[0] ?? null;
  }

  async function findActiveOrgAdminOrganizationIdsByUserId(tx, userId, { lockShare = false } = {}) {
    const [rows] = await tx.execute(
      `SELECT DISTINCT om.organization_id FROM org_memberships om
       JOIN membership_roles mr ON mr.org_membership_id = om.id
       WHERE om.user_id = ? AND om.status = 'active' AND mr.role_code = 'org_admin' AND mr.status = 'active'
       ORDER BY om.organization_id ASC${lockShare ? ' FOR SHARE' : ''}`,
      [userId],
    );
    return rows.map((row) => String(row.organization_id));
  }

  async function findActiveMemberUserIdsByOrganizationIds(tx, organizationIds) {
    if (!organizationIds.length) return [];
    const [rows] = await tx.execute(
      `SELECT DISTINCT user_id FROM org_memberships WHERE organization_id IN (${organizationIds.map(() => '?').join(', ')}) AND status = 'active' ORDER BY user_id ASC`,
      organizationIds,
    );
    return rows.map((row) => String(row.user_id));
  }

  async function findActivePlatformAdminUserIds(tx) {
    const [rows] = await tx.execute(
      "SELECT DISTINCT user_id FROM platform_role_grants WHERE role_code = 'platform_admin' AND status = 'active' ORDER BY user_id ASC",
    );
    return rows.map((row) => String(row.user_id));
  }

  async function lockOrganizationsByIds(tx, organizationIds) {
    if (!organizationIds.length) return [];
    const [rows] = await tx.execute(
      `SELECT id, public_id, status, name FROM organizations WHERE id IN (${organizationIds.map(() => '?').join(', ')}) ORDER BY id ASC FOR UPDATE`,
      organizationIds,
    );
    return rows;
  }

  async function lockUsersByIds(tx, userIds) {
    if (!userIds.length) return [];
    const [rows] = await tx.execute(
      `SELECT id, public_id, status, email_verified_at, CAST(token_version AS CHAR) AS token_version FROM users WHERE id IN (${userIds.map(() => '?').join(', ')}) ORDER BY id ASC FOR UPDATE`,
      userIds,
    );
    return rows;
  }

  async function lockActiveOrgMembershipsByOrganizationIds(tx, organizationIds) {
    if (!organizationIds.length) return [];
    const [rows] = await tx.execute(
      `SELECT id, user_id, organization_id, status FROM org_memberships WHERE organization_id IN (${organizationIds.map(() => '?').join(', ')}) AND status = 'active' ORDER BY id ASC FOR UPDATE`,
      organizationIds,
    );
    return rows;
  }

  async function lockMembershipRolesByMembershipIds(tx, membershipIds) {
    if (!membershipIds.length) return [];
    const [rows] = await tx.execute(
      `SELECT id, org_membership_id, role_code, status FROM membership_roles WHERE org_membership_id IN (${membershipIds.map(() => '?').join(', ')}) ORDER BY id ASC FOR UPDATE`,
      membershipIds,
    );
    return rows;
  }

  async function lockPlatformAdminRoleGrants(tx) {
    const [rows] = await tx.execute(
      "SELECT id, user_id, role_code, status FROM platform_role_grants WHERE role_code = 'platform_admin' ORDER BY user_id ASC, id ASC FOR UPDATE",
    );
    return rows;
  }

  async function findCredentialPasswordHashForShare(tx, userId) {
    const [rows] = await tx.execute(
      'SELECT password_hash FROM credentials WHERE user_id = ? FOR SHARE',
      [userId],
    );
    return rows[0]?.password_hash ?? null;
  }

  async function revokeAndDeleteSessions(tx, userId) {
    // Move rows out of the `rotated` state before clearing its required self-FK pointer.
    await tx.execute(
      "UPDATE auth_sessions SET status = 'revoked', revoked_at = COALESCE(revoked_at, UTC_TIMESTAMP(3)), revoke_reason = 'account_closed' WHERE user_id = ? AND status IN ('active', 'rotated')",
      [userId],
    );
    await tx.execute('UPDATE auth_sessions SET replaced_by_session_id = NULL WHERE user_id = ?', [userId]);
    await tx.execute('DELETE FROM auth_sessions WHERE user_id = ?', [userId]);
  }

  async function revokeActiveAndRotatedSessions(tx, userId) {
    await tx.execute(
      "UPDATE auth_sessions SET status = 'revoked', revoked_at = UTC_TIMESTAMP(3), revoke_reason = 'account_status_change' WHERE user_id = ? AND status IN ('active', 'rotated')",
      [userId],
    );
  }

  async function revokeUserSecurityTokens(tx, userId) {
    await tx.execute(
      'UPDATE user_security_tokens SET revoked_at = UTC_TIMESTAMP(3), updated_at = UTC_TIMESTAMP(3) WHERE user_id = ? AND consumed_at IS NULL AND revoked_at IS NULL',
      [userId],
    );
  }

  async function deleteUserSecurityTokens(tx, userId) {
    await tx.execute('DELETE FROM user_security_tokens WHERE user_id = ?', [userId]);
  }

  async function deleteCredentials(tx, userId) {
    await tx.execute('DELETE FROM credentials WHERE user_id = ?', [userId]);
  }

  async function redactPersonalData(tx, userId) {
    await tx.execute(
      "UPDATE consent_records SET status = 'revoked', revoked_at = COALESCE(revoked_at, UTC_TIMESTAMP(3)) WHERE (owner_user_id = ? OR grantee_user_id = ?) AND status = 'active'",
      [userId, userId],
    );
    await tx.execute('DELETE FROM learning_journals WHERE owner_user_id = ?', [userId]);
    await tx.execute('DELETE FROM watchlists WHERE owner_user_id = ?', [userId]);
    await tx.execute('DELETE FROM roadmaps WHERE owner_user_id = ?', [userId]);
    await tx.execute('DELETE FROM career_goals WHERE owner_user_id = ?', [userId]);
    await tx.execute('DELETE FROM learner_profiles WHERE user_id = ?', [userId]);
    await tx.execute('DELETE FROM user_contextual_dismissals WHERE user_id = ?', [userId]);
    await tx.execute('DELETE FROM user_notifications WHERE user_id = ?', [userId]);
    await tx.execute('DELETE FROM user_onboarding_progress WHERE user_id = ?', [userId]);
    await tx.execute('UPDATE learning_pulses SET notes = NULL, progress_note = NULL, difficult_topic = NULL, needs_help = NULL WHERE user_id = ?', [userId]);
    await tx.execute(
      "UPDATE membership_scoped_shares SET share_status = 'revoked', revoked_at = COALESCE(revoked_at, UTC_TIMESTAMP(3)) WHERE owner_user_id = ? AND share_status = 'active'",
      [userId],
    );
    await tx.execute(
      'UPDATE skill_evidence_reviews SET evidence_url_snapshot = NULL, snapshot_redacted_at = UTC_TIMESTAMP(3) WHERE owner_user_id = ? AND evidence_url_snapshot IS NOT NULL',
      [userId],
    );
    await tx.execute(
      `UPDATE skill_evidence se SET evidence_url = NULL, redaction_state = 'redacted', redacted_at = UTC_TIMESTAMP(3),
       redaction_reason = 'account_closed', status = 'withdrawn', withdrawn_at = COALESCE(withdrawn_at, UTC_TIMESTAMP(3))
       WHERE se.owner_user_id = ? AND EXISTS (SELECT 1 FROM skill_evidence_reviews r WHERE r.skill_evidence_id = se.id)`,
      [userId],
    );
    await tx.execute(
      `DELETE FROM skill_evidence WHERE owner_user_id = ?
       AND NOT EXISTS (SELECT 1 FROM skill_evidence_reviews r WHERE r.skill_evidence_id = skill_evidence.id)`,
      [userId],
    );
    await tx.execute('DELETE FROM skill_check_attempts WHERE owner_user_id = ?', [userId]);
    await tx.execute(
      `DELETE FROM user_skills WHERE owner_user_id = ?
       AND NOT EXISTS (SELECT 1 FROM skill_evidence e WHERE e.user_skill_id = user_skills.id)
       AND NOT EXISTS (SELECT 1 FROM skill_check_attempts a WHERE a.user_skill_id = user_skills.id)`,
      [userId],
    );
  }

  async function revokeActiveOrgMemberships(tx, { actorUserId, reason, userId }) {
    await tx.execute(
      "UPDATE org_memberships SET status = 'revoked', permission_version = permission_version + 1, revoked_by_user_id = ?, revoked_at = UTC_TIMESTAMP(3), revoke_reason = ?, updated_at = UTC_TIMESTAMP(3) WHERE user_id = ? AND status = 'active'",
      [actorUserId, reason, userId],
    );
  }

  async function revokeActiveMembershipRolesByUserId(tx, { actorUserId, userId }) {
    await tx.execute(
      `UPDATE membership_roles mr
       JOIN org_memberships om ON om.id = mr.org_membership_id
       SET mr.status = 'revoked', mr.revoked_by_user_id = ?, mr.revoked_at = UTC_TIMESTAMP(3), mr.updated_at = UTC_TIMESTAMP(3)
       WHERE om.user_id = ? AND mr.status = 'active'`,
      [actorUserId, userId],
    );
  }

  async function revokeActivePlatformRoleGrantsByUserId(tx, { actorUserId, userId }) {
    await tx.execute(
      "UPDATE platform_role_grants SET status = 'revoked', revoked_by_user_id = ?, revoked_at = UTC_TIMESTAMP(3) WHERE user_id = ? AND status = 'active'",
      [actorUserId, userId],
    );
  }

  async function pseudonymizeUser(tx, { emailNormalized, deletionSource, userId }) {
    await tx.execute(
      `UPDATE users SET email_normalized = ?, email_display = '[Deleted]', display_name = '[Deleted User]',
       status = 'disabled_pseudonymized', token_version = token_version + 1,
       pseudonymized_at = UTC_TIMESTAMP(3), deletion_source = ?, updated_at = UTC_TIMESTAMP(3) WHERE id = ?`,
      [emailNormalized, deletionSource, userId],
    );
  }

  async function updateUserStatus(tx, { status, userId }) {
    await tx.execute(
      "UPDATE users SET status = ?, suspended_at = CASE WHEN ? = 'suspended' THEN UTC_TIMESTAMP(3) ELSE NULL END, token_version = token_version + 1, updated_at = UTC_TIMESTAMP(3) WHERE id = ?",
      [status, status, userId],
    );
  }

  async function insertAccountSecurityIncident(tx, { publicId, userId, incidentRef, externalRef, reason, openedByUserId }) {
    await tx.execute(
      'INSERT INTO account_security_incidents (public_id, user_id, incident_ref, external_ref, reason, opened_by_user_id, opened_at) VALUES (?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(3))',
      [publicId, userId, incidentRef, externalRef, reason, openedByUserId],
    );
  }

  // --- Closing someone else's account: one admin asks, another confirms ---
  const CLOSURE_REQUEST_COLUMNS = `id, public_id, target_user_id, requested_by_user_id, reason, successors_json, status,
       expires_at <= UTC_TIMESTAMP(3) AS expired`;

  async function findClosureRequestByPublicId(tx, publicId, { lock = false } = {}) {
    const [rows] = await tx.execute(
      `SELECT ${CLOSURE_REQUEST_COLUMNS} FROM account_closure_requests WHERE public_id = ? LIMIT 1${lock ? ' FOR UPDATE' : ''}`,
      [publicId],
    );
    return rows[0] ?? null;
  }

  async function findPendingClosureRequest(tx, targetUserId, { lock = false } = {}) {
    const [rows] = await tx.execute(
      `SELECT r.id, r.requested_by_user_id, r.requested_at AS requestedAt, r.expires_at AS expiresAt,
              r.expires_at <= UTC_TIMESTAMP(3) AS expired, asker.display_name AS requesterName
         FROM account_closure_requests r JOIN users asker ON asker.id = r.requested_by_user_id
        WHERE r.target_user_id = ? AND r.status = 'pending' LIMIT 1${lock ? ' FOR UPDATE OF r' : ''}`,
      [targetUserId],
    );
    return rows[0] ?? null;
  }

  async function insertClosureRequest(tx, { publicId, targetUserId, requestedByUserId, reason, successors, ttlDays }) {
    await tx.execute(
      `INSERT INTO account_closure_requests (public_id, target_user_id, requested_by_user_id, reason, successors_json, status, requested_at, expires_at)
       VALUES (?, ?, ?, ?, ?, 'pending', UTC_TIMESTAMP(3), DATE_ADD(UTC_TIMESTAMP(3), INTERVAL ${Number(ttlDays)} DAY))`,
      [publicId, targetUserId, requestedByUserId, reason, JSON.stringify(successors)],
    );
  }

  async function finishClosureRequest(tx, { id, status, decidedByUserId = null }) {
    await tx.execute(
      `UPDATE account_closure_requests SET status = ?, decided_by_user_id = ?, decided_at = UTC_TIMESTAMP(3), updated_at = UTC_TIMESTAMP(3)
        WHERE id = ? AND status = 'pending'`,
      [status, decidedByUserId, id],
    );
  }

  // --- What closing an account would do ---
  /** Groups this account owns, with how many people could keep each one running. The closure checks again under lock. */
  async function listOwnedGroupsForClosure(tx, userId) {
    const eligible = (roles) => `(SELECT COUNT(*) FROM group_memberships o JOIN users u ON u.id = o.user_id
        WHERE o.study_group_id = sg.id AND o.status = 'active' AND o.user_id <> gm.user_id AND o.role_code IN (${roles})
          AND ${eligibleOwnerSql({ user: 'u', group: 'sg' })})`;
    const [rows] = await tx.execute(
      `SELECT sg.public_id AS groupId, sg.name, ${eligible("'group_owner'")} AS otherOwners, ${eligible("'group_moderator', 'member'")} AS candidates
         FROM group_memberships gm JOIN study_groups sg ON sg.id = gm.study_group_id AND sg.status = 'active'
        WHERE gm.user_id = ? AND gm.status = 'active' AND gm.role_code = 'group_owner' ORDER BY sg.name ASC, sg.id ASC`,
      [userId],
    );
    return rows;
  }

  async function listOrganizationsForClosure(tx, userId) {
    const [rows] = await tx.execute(
      `SELECT o.public_id AS organizationId, o.name, o.status, GROUP_CONCAT(mr.role_code ORDER BY mr.role_code) AS roles,
              EXISTS (SELECT 1 FROM org_memberships om2
                        JOIN membership_roles mr2 ON mr2.org_membership_id = om2.id AND mr2.role_code = 'org_admin' AND mr2.status = 'active'
                        JOIN users u2 ON u2.id = om2.user_id AND u2.status = 'active' AND u2.email_verified_at IS NOT NULL
                       WHERE om2.organization_id = o.id AND om2.status = 'active' AND om2.user_id <> om.user_id) AS hasOtherAdmin
         FROM org_memberships om JOIN organizations o ON o.id = om.organization_id
         LEFT JOIN membership_roles mr ON mr.org_membership_id = om.id AND mr.status = 'active'
        WHERE om.user_id = ? AND om.status = 'active'
        GROUP BY o.id, o.public_id, o.name, o.status, om.user_id ORDER BY o.name ASC, o.id ASC`,
      [userId],
    );
    return rows;
  }

  async function countContentKeptAfterClosure(tx, userId) {
    const [rows] = await tx.execute(
      `SELECT (SELECT COUNT(*) FROM community_posts WHERE author_user_id = ?) AS posts,
              (SELECT COUNT(*) FROM post_comments WHERE author_user_id = ?) AS comments`,
      [userId, userId],
    );
    return { posts: Number(rows[0]?.posts ?? 0), comments: Number(rows[0]?.comments ?? 0) };
  }

  async function insertAccountStatusHistory(tx, { userId, previousStatus, newStatus, actorUserId, reason, requestId }) {
    await tx.execute(
      `INSERT INTO account_status_history (user_id, previous_status, new_status, actor_user_id, reason_text, request_id)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [userId, previousStatus, newStatus, actorUserId, reason, requestId],
    );
  }

  return Object.freeze({
    findUserById,
    findActivePlatformRolesByUserId,
    findUserRefByPublicId,
    findUserRefById,
    findActiveOrgAdminOrganizationIdsByUserId,
    findActiveMemberUserIdsByOrganizationIds,
    findActivePlatformAdminUserIds,
    lockOrganizationsByIds,
    lockUsersByIds,
    lockActiveOrgMembershipsByOrganizationIds,
    lockMembershipRolesByMembershipIds,
    lockPlatformAdminRoleGrants,
    findCredentialPasswordHashForShare,
    revokeAndDeleteSessions,
    revokeActiveAndRotatedSessions,
    revokeUserSecurityTokens,
    deleteUserSecurityTokens,
    deleteCredentials,
    redactPersonalData,
    revokeActiveOrgMemberships,
    revokeActiveMembershipRolesByUserId,
    revokeActivePlatformRoleGrantsByUserId,
    pseudonymizeUser,
    updateUserStatus,
    insertAccountSecurityIncident,
    findClosureRequestByPublicId,
    findPendingClosureRequest,
    insertClosureRequest,
    finishClosureRequest,
    listOwnedGroupsForClosure,
    listOrganizationsForClosure,
    countContentKeptAfterClosure,
    insertAccountStatusHistory,
  });
}
