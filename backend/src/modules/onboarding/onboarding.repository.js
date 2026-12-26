/**
 * Persistence layer for onboarding progress, step progress, contextual dismissals,
 * and read-only scope lookup queries used by onboarding authorization.
 * All queries are parameterized and execute inside the caller's transaction/connection.
 */
export function createOnboardingRepository() {
  return Object.freeze({
    async findUserById(tx, userId) {
      const [rows] = await tx.execute(
        'SELECT id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ? LIMIT 1',
        [userId],
      );
      return rows[0] ?? null;
    },

    async findActivePlatformRoles(tx, userId) {
      const [rows] = await tx.execute(
        "SELECT role_code FROM platform_role_grants WHERE user_id = ? AND status = 'active' ORDER BY role_code ASC",
        [userId],
      );
      return rows.map((row) => row.role_code);
    },

    async findGroupByPublicId(tx, groupPublicId) {
      const [rows] = await tx.execute(
        'SELECT id, public_id, status FROM study_groups WHERE public_id = ? LIMIT 1',
        [groupPublicId],
      );
      return rows[0] ?? null;
    },

    async findGroupMembership(tx, groupId, userId) {
      const [rows] = await tx.execute(
        `SELECT role_code, status FROM group_memberships
         WHERE study_group_id = ? AND user_id = ? LIMIT 1`,
        [groupId, userId],
      );
      return rows[0] ?? null;
    },

    async findOrganizationByPublicId(tx, organizationPublicId) {
      const [rows] = await tx.execute(
        'SELECT id, public_id, status FROM organizations WHERE public_id = ? LIMIT 1',
        [organizationPublicId],
      );
      return rows[0] ?? null;
    },

    async findOrgMembership(tx, organizationId, userId) {
      const [rows] = await tx.execute(
        `SELECT id, organization_id, user_id, status, CAST(permission_version AS CHAR) AS permission_version
         FROM org_memberships WHERE organization_id = ? AND user_id = ? LIMIT 1`,
        [organizationId, userId],
      );
      return rows[0] ?? null;
    },

    async findActiveOrgRoles(tx, orgMembershipId) {
      const [rows] = await tx.execute(
        "SELECT role_code FROM membership_roles WHERE org_membership_id = ? AND status = 'active' ORDER BY role_code ASC",
        [orgMembershipId],
      );
      return rows.map((row) => row.role_code);
    },

    async findProgress(tx, userId, programKey) {
      const [rows] = await tx.execute(
        `SELECT id, latest_completed_version AS latestCompletedVersion,
            dismissed_major_version AS dismissedMajorVersion
         FROM user_onboarding_progress WHERE user_id = ? AND program_key = ? LIMIT 1`,
        [userId, programKey],
      );
      return rows[0] ?? null;
    },

    async ensureAndLockProgress(tx, userId, programKey) {
      await tx.execute(
        `INSERT INTO user_onboarding_progress (user_id, program_key, created_at, updated_at)
         VALUES (?, ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))
         ON DUPLICATE KEY UPDATE updated_at = updated_at`,
        [userId, programKey],
      );
      const [rows] = await tx.execute(
        `SELECT id, latest_completed_version AS latestCompletedVersion,
            dismissed_major_version AS dismissedMajorVersion
         FROM user_onboarding_progress WHERE user_id = ? AND program_key = ? LIMIT 1 FOR UPDATE`,
        [userId, programKey],
      );
      return rows[0] ?? null;
    },

    async listStepProgress(tx, progressId) {
      const [rows] = await tx.execute(
        `SELECT program_version AS programVersion, step_key AS stepKey, status, completed_at AS completedAt
         FROM user_onboarding_step_progress WHERE user_onboarding_progress_id = ?
         ORDER BY program_version ASC, step_key ASC`,
        [progressId],
      );
      return rows;
    },

    async listRecordedStepKeys(tx, progressId, programVersion, stepKeys) {
      if (!stepKeys.length) return [];
      const placeholders = stepKeys.map(() => '?').join(', ');
      const [rows] = await tx.execute(
        `SELECT step_key FROM user_onboarding_step_progress
         WHERE user_onboarding_progress_id = ? AND program_version = ? AND status IN ('completed', 'skipped') AND step_key IN (${placeholders})`,
        [progressId, programVersion, ...stepKeys],
      );
      return rows;
    },

    async upsertStepStatus(tx, progressId, programVersion, stepKey, status) {
      await tx.execute(
        `INSERT INTO user_onboarding_step_progress (user_onboarding_progress_id, program_version, step_key, status, completed_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))
         ON DUPLICATE KEY UPDATE status = VALUES(status), completed_at = UTC_TIMESTAMP(3), updated_at = UTC_TIMESTAMP(3)`,
        [progressId, programVersion, stepKey, status],
      );
    },

    async skipTourStepIfUnset(tx, progressId, programVersion, stepKey) {
      await tx.execute(
        `INSERT INTO user_onboarding_step_progress (user_onboarding_progress_id, program_version, step_key, status, completed_at, created_at, updated_at)
         VALUES (?, ?, ?, 'skipped', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))
         ON DUPLICATE KEY UPDATE status = IF(status = 'completed', status, 'skipped'), updated_at = UTC_TIMESTAMP(3)`,
        [progressId, programVersion, stepKey],
      );
    },

    async markCompletedVersion(tx, progressId, programVersion) {
      await tx.execute(
        `UPDATE user_onboarding_progress SET latest_completed_version = ?, updated_at = UTC_TIMESTAMP(3) WHERE id = ?`,
        [programVersion, progressId],
      );
    },

    async markMajorTourDismissed(tx, progressId, programVersion, majorVersion) {
      await tx.execute(
        `UPDATE user_onboarding_progress SET latest_completed_version = ?, dismissed_major_version = GREATEST(COALESCE(dismissed_major_version, 0), ?), updated_at = UTC_TIMESTAMP(3) WHERE id = ?`,
        [programVersion, majorVersion, progressId],
      );
    },

    async listContextualDismissals(tx, userId, dismissalKeys) {
      if (!dismissalKeys.length) return [];
      const placeholders = dismissalKeys.map(() => '?').join(', ');
      const [rows] = await tx.execute(
        `SELECT context_key AS contextKey FROM user_contextual_dismissals
         WHERE user_id = ? AND context_key IN (${placeholders})`,
        [userId, ...dismissalKeys],
      );
      return rows.map((row) => row.contextKey);
    },

    async insertContextualDismissalIfMissing(tx, userId, persistedKey) {
      await tx.execute(
        `INSERT INTO user_contextual_dismissals (user_id, context_key, dismissed_at, created_at, updated_at)
         VALUES (?, ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))
         ON DUPLICATE KEY UPDATE dismissed_at = dismissed_at`,
        [userId, persistedKey],
      );
    },

    async insertSimpleContextualDismissalIfMissing(tx, userId, contextKey) {
      await tx.execute(
        `INSERT INTO user_contextual_dismissals (user_id, context_key)
         VALUES (?, ?)
         ON DUPLICATE KEY UPDATE dismissed_at = dismissed_at`,
        [userId, contextKey],
      );
    },
  });
}
