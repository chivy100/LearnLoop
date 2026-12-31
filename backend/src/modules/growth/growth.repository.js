import { runListQuery } from '../../shared/list-query.js';

/**
 * Persistence layer for the Growth module (profile, skills, evidence, reviews,
 * skill checks, career goals, gap analysis, market demand, roadmaps, journals, consents).
 * Every method executes parameterized SQL inside the caller's transaction/connection (`tx`).
 */
const ROLE_POSTINGS = `FROM job_postings j JOIN data_sources s ON s.id = j.data_source_id
  WHERE j.canonical_role_id = ? AND s.source_kind = ? AND j.is_active = 1 AND s.status = 'verified_active'`;

/**
 * Who may open the profile of `target`: its owner, or someone who shares an active study group with them.
 * Takes the viewer's user id three times. Community names link to a profile only when this holds.
 */
export const PROFILE_OPEN_TO_VIEWER = `(target.id = ? OR EXISTS (
                SELECT 1 FROM group_memberships viewer_group
                JOIN study_groups sg ON sg.id = viewer_group.study_group_id AND sg.status = 'active'
                JOIN group_memberships target_group ON target_group.study_group_id = sg.id
                WHERE viewer_group.user_id = ? AND viewer_group.status = 'active'
                  AND target_group.user_id = target.id AND target_group.status = 'active'
                  AND (sg.visibility <> 'org_restricted' OR EXISTS (
                    SELECT 1 FROM organizations org
                    JOIN org_memberships viewer_org ON viewer_org.organization_id = org.id AND viewer_org.user_id = ? AND viewer_org.status = 'active'
                    JOIN org_memberships target_org ON target_org.organization_id = org.id AND target_org.user_id = target.id AND target_org.status = 'active'
                    WHERE org.id = sg.organization_id AND org.status = 'approved'
                      AND EXISTS (SELECT 1 FROM membership_roles mr WHERE mr.org_membership_id = viewer_org.id AND mr.status = 'active' AND mr.role_code IN ('learner', 'instructor', 'mentor', 'org_admin'))
                      AND EXISTS (SELECT 1 FROM membership_roles mr WHERE mr.org_membership_id = target_org.id AND mr.status = 'active' AND mr.role_code IN ('learner', 'instructor', 'mentor', 'org_admin'))
                  ))
              ))`;

const PROFILE_COLUMNS = Object.freeze({
  headline: 'headline',
  bio: 'bio',
  headlineVisibility: 'headline_visibility',
  bioVisibility: 'bio_visibility',
});

const EVIDENCE_COLUMNS = Object.freeze({
  title: 'title',
  evidenceType: 'evidence_type',
  description: 'description',
  evidenceUrl: 'evidence_url',
  completedOn: 'completed_on',
});

const GOAL_COLUMNS = Object.freeze({
  currentLevel: 'current_level',
  targetDate: 'target_date',
  weeklyTimeBudget: 'weekly_time_budget_hours',
  isPrimary: 'is_primary',
  status: 'status',
});

const ROADMAP_ITEM_COLUMNS = Object.freeze({
  canonicalSkillId: 'canonical_skill_id',
  title: 'title',
  priority: 'priority',
  dueDate: 'due_date',
  status: 'status',
});

const JOURNAL_COLUMNS = Object.freeze({
  title: 'title',
  body: 'body',
});

export function createGrowthRepository() {
  return Object.freeze({
    // --- Authorization & shared scope lookups ---
    async findOrganizationByPublicId(tx, organizationPublicId) {
      const [rows] = await tx.execute(
        'SELECT id, public_id, status FROM organizations WHERE public_id = ? LIMIT 1',
        [organizationPublicId],
      );
      return rows[0] ?? null;
    },

    async lockOrganizationByIdAndPublicId(tx, organizationId, organizationPublicId) {
      const [rows] = await tx.execute(
        'SELECT id, public_id, status FROM organizations WHERE id = ? AND public_id = ? LIMIT 1 FOR SHARE',
        [organizationId, organizationPublicId],
      );
      return rows[0] ?? null;
    },

    async findUserAuthById(tx, userId) {
      const [rows] = await tx.execute(
        'SELECT id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ? LIMIT 1',
        [userId],
      );
      return rows[0] ?? null;
    },

    async lockUserAuthByIdForShare(tx, userId) {
      const [rows] = await tx.execute(
        'SELECT id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ? LIMIT 1 FOR SHARE',
        [userId],
      );
      return rows[0] ?? null;
    },

    async lockUserAuthByIdForUpdate(tx, userId) {
      const [rows] = await tx.execute(
        'SELECT id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ? LIMIT 1 FOR UPDATE',
        [userId],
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

    async lockOrgMembershipForShare(tx, membershipId, organizationId, userId) {
      const [rows] = await tx.execute(
        `SELECT id, organization_id, user_id, status, CAST(permission_version AS CHAR) AS permission_version
           FROM org_memberships WHERE id = ? AND organization_id = ? AND user_id = ? LIMIT 1 FOR SHARE`,
        [membershipId, organizationId, userId],
      );
      return rows[0] ?? null;
    },

    async findActiveMembershipRoles(tx, orgMembershipId, { lock = false } = {}) {
      const [rows] = await tx.execute(
        `SELECT role_code FROM membership_roles WHERE org_membership_id = ? AND status = 'active' ORDER BY role_code ASC${lock ? ' FOR SHARE' : ''}`,
        [orgMembershipId],
      );
      return rows.map((row) => row.role_code);
    },

    async findActiveUserRoleCodes(tx, userId) {
      const [rows] = await tx.execute(
        "SELECT mr.role_code FROM org_memberships om JOIN membership_roles mr ON mr.org_membership_id = om.id WHERE om.user_id = ? AND om.status = 'active' AND mr.status = 'active'",
        [userId],
      );
      return rows.map((row) => row.role_code);
    },

    async hasReviewerAssignment(tx, { organizationId, reviewerUserId, ownerUserId, ownerMembershipId, lock = false }) {
      const [rows] = await tx.execute(
        `SELECT ia.id FROM cohort_memberships cm
       JOIN cohorts c ON c.id = cm.cohort_id
       JOIN instructor_assignments ia ON ia.cohort_id = cm.cohort_id AND ia.organization_id = c.organization_id
       WHERE c.organization_id = ? AND cm.user_id = ? AND cm.org_membership_id = ? AND cm.status = 'active'
         AND ia.user_id = ? AND ia.status = 'active' LIMIT 1${lock ? ' FOR SHARE' : ''}`,
        [organizationId, ownerUserId, ownerMembershipId, reviewerUserId],
      );
      return rows.length > 0;
    },

    async listAssignedReviewerIds(tx, { organizationId, ownerUserId, ownerMembershipId }) {
      const [rows] = await tx.execute(
        `SELECT DISTINCT ia.user_id AS userId FROM cohort_memberships cm
       JOIN cohorts c ON c.id = cm.cohort_id
       JOIN instructor_assignments ia ON ia.cohort_id = cm.cohort_id AND ia.organization_id = c.organization_id
       WHERE c.organization_id = ? AND cm.user_id = ? AND cm.org_membership_id = ? AND cm.status = 'active' AND ia.status = 'active'`,
        [organizationId, ownerUserId, ownerMembershipId],
      );
      return rows.map((row) => row.userId);
    },

    // --- Market demand ---
    async countRolePostings(tx, roleId, sourceKind) {
      const [totals] = await tx.execute(`SELECT COUNT(*) AS total ${ROLE_POSTINGS}`, [roleId, sourceKind]);
      return Number(totals?.[0]?.total ?? 0);
    },

    async listRolePostingSkillDemand(tx, roleId, sourceKind) {
      const [rows] = await tx.execute(
        `SELECT cs.id, cs.name, COUNT(DISTINCT p.id) AS postings
       FROM (SELECT j.id ${ROLE_POSTINGS}) p
       JOIN job_posting_skills js ON js.job_posting_id = p.id
       JOIN canonical_skills cs ON cs.id = js.canonical_skill_id AND cs.status = 'active'
      GROUP BY cs.id, cs.name ORDER BY postings DESC, cs.name ASC LIMIT 10`,
        [roleId, sourceKind],
      );
      return rows;
    },

    // --- Evidence submission service ---
    async findOwnedUserSkillId(tx, userSkillId, ownerUserId) {
      const [rows] = await tx.execute(
        'SELECT id, archived_at FROM user_skills WHERE id = ? AND owner_user_id = ? LIMIT 1',
        [userSkillId, ownerUserId],
      );
      return rows?.[0] ?? null;
    },

    async insertEvidence(tx, {
      ownerUserId,
      userSkillId,
      title,
      evidenceType,
      description,
      evidenceUrl,
      completedOn,
      visibility,
    }) {
      const [result] = await tx.execute(
        `INSERT INTO skill_evidence
          (owner_user_id, user_skill_id, title, evidence_type, description, evidence_url, completed_on, visibility)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          ownerUserId,
          userSkillId,
          title,
          evidenceType,
          description ?? null,
          evidenceUrl,
          completedOn ?? null,
          visibility,
        ],
      );
      return result.insertId;
    },

    async findEvidenceByIdAndOwner(tx, evidenceId, ownerUserId) {
      const [rows] = await tx.execute(
        `SELECT id, user_skill_id, title, evidence_type, description, evidence_url, completed_on,
                visibility, review_status, status, created_at, updated_at
           FROM skill_evidence
          WHERE id = ? AND owner_user_id = ? LIMIT 1`,
        [evidenceId, ownerUserId],
      );
      return rows?.[0] ?? null;
    },

    // --- Skill checks ---
    async findSkillCheckUserSkill(tx, userSkillId, ownerUserId) {
      const [rows] = await tx.execute(
        `SELECT us.id, us.canonical_skill_id, cs.code AS skill_code, cs.name AS skill_name,
                  us.proficiency_level, us.verification_status, us.last_assessed_at, us.archived_at
             FROM user_skills us
             JOIN canonical_skills cs ON cs.id = us.canonical_skill_id
            WHERE us.id = ? AND us.owner_user_id = ? LIMIT 1`,
        [userSkillId, ownerUserId],
      );
      return rows[0] ?? null;
    },

    async listSkillCheckAttempts(tx, ownerUserId, userSkillId) {
      const [rows] = await tx.execute(
        `SELECT id, user_skill_id, skill_check_code, skill_check_version, score_pct, passed, submitted_at
             FROM skill_check_attempts
            WHERE owner_user_id = ? AND user_skill_id = ?
            ORDER BY submitted_at DESC, id DESC LIMIT 50`,
        [ownerUserId, userSkillId],
      );
      return rows;
    },

    async lockSkillCheckAttemptByIdempotencyKey(tx, ownerUserId, idempotencyKey) {
      const [rows] = await tx.execute(
        `SELECT id, user_skill_id, skill_check_code, skill_check_version, score_pct, passed, submitted_at
             FROM skill_check_attempts
            WHERE owner_user_id = ? AND idempotency_key = ? LIMIT 1 FOR UPDATE`,
        [ownerUserId, idempotencyKey],
      );
      return rows[0] ?? null;
    },

    async findUserSkillVerificationStatus(tx, userSkillId, ownerUserId) {
      const [rows] = await tx.execute(
        'SELECT id, verification_status FROM user_skills WHERE id = ? AND owner_user_id = ? LIMIT 1',
        [userSkillId, ownerUserId],
      );
      return rows[0] ?? null;
    },

    async lockUserSkillWithCode(tx, userSkillId, ownerUserId) {
      const [rows] = await tx.execute(
        `SELECT us.id, us.verification_status, us.archived_at, cs.code AS skill_code
             FROM user_skills us
             JOIN canonical_skills cs ON cs.id = us.canonical_skill_id
            WHERE us.id = ? AND us.owner_user_id = ? LIMIT 1 FOR UPDATE`,
        [userSkillId, ownerUserId],
      );
      return rows[0] ?? null;
    },

    async insertSkillCheckAttempt(tx, {
      ownerUserId,
      userSkillId,
      skillCheckCode,
      skillCheckVersion,
      idempotencyKey,
      scorePct,
      passed,
    }) {
      const [result] = await tx.execute(
        `INSERT INTO skill_check_attempts
            (owner_user_id, user_skill_id, skill_check_code, skill_check_version, idempotency_key, score_pct, passed, submitted_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(3))`,
        [
          ownerUserId,
          userSkillId,
          skillCheckCode,
          skillCheckVersion,
          idempotencyKey,
          scorePct,
          passed ? 1 : 0,
        ],
      );
      return result.insertId;
    },

    async markUserSkillAssessed(tx, userSkillId, ownerUserId) {
      await tx.execute(
        `UPDATE user_skills
                  SET verification_status = 'assessed', last_assessed_at = UTC_TIMESTAMP(3), updated_at = UTC_TIMESTAMP(3)
                WHERE id = ? AND owner_user_id = ?`,
        [userSkillId, ownerUserId],
      );
    },

    async touchUserSkillAssessedAt(tx, userSkillId, ownerUserId) {
      await tx.execute(
        `UPDATE user_skills
                  SET last_assessed_at = UTC_TIMESTAMP(3), updated_at = UTC_TIMESTAMP(3)
                WHERE id = ? AND owner_user_id = ?`,
        [userSkillId, ownerUserId],
      );
    },

    // --- Learner profiles ---
    async findPublicProfileTarget(tx, publicUserRef, viewerUserId) {
      const [rows] = await tx.execute(
        `SELECT target.id, target.display_name
             FROM users target
            WHERE target.public_id = ? AND target.status = 'active'
              AND ${PROFILE_OPEN_TO_VIEWER} LIMIT 1`,
        [publicUserRef, viewerUserId, viewerUserId, viewerUserId],
      );
      return rows[0] ?? null;
    },

    async findPublicLearnerProfile(tx, targetUserId) {
      const [rows] = await tx.execute(
        'SELECT headline, bio, headline_visibility, bio_visibility FROM learner_profiles WHERE user_id = ? LIMIT 1',
        [targetUserId],
      );
      return rows[0] ?? null;
    },

    async findLearnerProfile(tx, ownerUserId) {
      const [rows] = await tx.execute(
        'SELECT user_id, headline, bio, headline_visibility, bio_visibility, updated_at FROM learner_profiles WHERE user_id = ? LIMIT 1',
        [ownerUserId],
      );
      return rows[0] ?? null;
    },

    async lockLearnerProfileId(tx, ownerUserId) {
      const [rows] = await tx.execute(
        'SELECT user_id FROM learner_profiles WHERE user_id = ? FOR UPDATE',
        [ownerUserId],
      );
      return rows[0] ?? null;
    },

    async insertEmptyLearnerProfile(tx, ownerUserId) {
      await tx.execute(
        'INSERT INTO learner_profiles (user_id, headline, bio) VALUES (?, NULL, NULL)',
        [ownerUserId],
      );
    },

    async updateLearnerProfile(tx, ownerUserId, dto) {
      const entries = Object.entries(dto);
      const assignments = entries.map(([key]) => `${PROFILE_COLUMNS[key]} = ?`);
      const values = entries.map(([, value]) => value);
      await tx.execute(
        `UPDATE learner_profiles SET ${assignments.join(', ')}, updated_at = UTC_TIMESTAMP(3) WHERE user_id = ?`,
        [...values, ownerUserId],
      );
    },

    async findUpdatedLearnerProfile(tx, ownerUserId) {
      const [rows] = await tx.execute(
        'SELECT headline, bio, headline_visibility, bio_visibility, updated_at FROM learner_profiles WHERE user_id = ? LIMIT 1',
        [ownerUserId],
      );
      return rows[0] ?? null;
    },

    // --- User skills ---
    async listSkills(tx, { ownerUserId, decoded, limit, list }) {
      const params = [ownerUserId];
      const cursorClause = decoded ? ' AND (cs.name > ? OR (cs.name = ? AND us.id > ?))' : '';
      if (decoded) params.push(decoded[0], decoded[0], decoded[1]);
      params.push(limit + 1);
      const select = `SELECT us.id, us.canonical_skill_id, cs.code AS skill_code, cs.name AS skill_name, cs.status AS skill_status,
                  us.proficiency_level, us.verification_status, us.last_assessed_at, us.last_verified_at,
                  us.verified_level, org.name AS verified_organization_name, us.archived_at,
                  IF(us.archived_at IS NULL, 'no', 'yes') AS archive_state,
                  us.created_at, us.updated_at
             FROM user_skills us JOIN canonical_skills cs ON cs.id = us.canonical_skill_id
             LEFT JOIN organizations org ON org.id = us.verified_organization_id
            WHERE us.owner_user_id = ?${cursorClause}`;
      if (list) return runListQuery(tx, select, params.slice(0, -1), list);
      const [rows] = await tx.execute(`${select}\n            ORDER BY cs.name ASC, us.id ASC LIMIT ?`, params);
      return { rows, pagination: null };
    },

    async listSkillEvidenceRows(tx, { skillId, ownerUserId, decoded, limit }) {
      const params = [skillId, ownerUserId];
      const cursorClause = decoded ? ' AND (updated_at < ? OR (updated_at = ? AND id < ?))' : '';
      if (decoded) params.push(decoded[0], decoded[0], decoded[1]);
      params.push(limit + 1);
      const [rows] = await tx.execute(
        `SELECT id, title, evidence_type, description, evidence_url, completed_on, visibility, review_status, withdrawn_at, created_at, updated_at
             FROM skill_evidence
            WHERE user_skill_id = ? AND owner_user_id = ? AND redaction_state = 'active'${cursorClause}
            ORDER BY updated_at DESC, id DESC LIMIT ?`,
        params,
      );
      return rows;
    },

    async listActiveSharesForEvidenceIds(tx, ownerUserId, ids) {
      const placeholders = ids.map(() => '?').join(', ');
      const [rows] = await tx.execute(
        `SELECT share.skill_evidence_id, org.public_id FROM membership_scoped_shares share
             JOIN organizations org ON org.id = share.organization_id
             WHERE share.owner_user_id = ? AND share.share_status = 'active' AND share.skill_evidence_id IN (${placeholders})
             ORDER BY org.public_id`,
        [ownerUserId, ...ids],
      );
      return rows;
    },

    async listReviewsForEvidenceIds(tx, ownerUserId, ids) {
      const placeholders = ids.map(() => '?').join(', ');
      // Batched read of latest review per evidence; never selects reviewer_user_id or evidence_url_snapshot.
      const [rows] = await tx.execute(
        `SELECT skill_evidence_id, assessment_outcome, reviewer_comment, reviewed_at
               FROM skill_evidence_reviews
              WHERE owner_user_id = ? AND skill_evidence_id IN (${placeholders})
              ORDER BY reviewed_at DESC, id DESC`,
        [ownerUserId, ...ids],
      );
      return rows;
    },

    async findActiveCanonicalSkill(tx, canonicalSkillId) {
      const [rows] = await tx.execute(
        "SELECT id, code, name FROM canonical_skills WHERE id = ? AND status = 'active' LIMIT 1",
        [canonicalSkillId],
      );
      return rows[0] ?? null;
    },

    async lockExistingUserSkill(tx, ownerUserId, canonicalSkillId) {
      const [rows] = await tx.execute(
        'SELECT id, proficiency_level, verification_status, archived_at FROM user_skills WHERE owner_user_id = ? AND canonical_skill_id = ? FOR UPDATE',
        [ownerUserId, canonicalSkillId],
      );
      return rows[0] ?? null;
    },

    async insertUserSkill(tx, { ownerUserId, canonicalSkillId, proficiencyLevel }) {
      const [result] = await tx.execute(
        "INSERT INTO user_skills (owner_user_id, canonical_skill_id, proficiency_level, verification_status) VALUES (?, ?, ?, 'self_reported')",
        [ownerUserId, canonicalSkillId, proficiencyLevel],
      );
      return result.insertId;
    },

    async lockUserSkill(tx, skillId, ownerUserId) {
      const [rows] = await tx.execute(
        'SELECT id, archived_at FROM user_skills WHERE id = ? AND owner_user_id = ? FOR UPDATE',
        [skillId, ownerUserId],
      );
      return rows[0] ?? null;
    },

    // A verification covers the level that was reviewed; any other level is the learner's own claim.
    async updateUserSkillProficiency(tx, { skillId, ownerUserId, proficiencyLevel }) {
      const [result] = await tx.execute(
        `UPDATE user_skills us
            SET us.verification_status = CASE
                  WHEN us.verified_level = ? THEN 'verified'
                  WHEN EXISTS (SELECT 1 FROM skill_check_attempts a WHERE a.user_skill_id = us.id AND a.passed = 1) THEN 'assessed'
                  ELSE 'self_reported' END,
                us.proficiency_level = ?, us.updated_at = UTC_TIMESTAMP(3)
          WHERE us.id = ? AND us.owner_user_id = ?`,
        [proficiencyLevel, proficiencyLevel, skillId, ownerUserId],
      );
      return result.affectedRows;
    },

    async setUserSkillArchived(tx, { skillId, ownerUserId, archived }) {
      await tx.execute(
        `UPDATE user_skills SET archived_at = ${archived ? 'UTC_TIMESTAMP(3)' : 'NULL'}, updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND owner_user_id = ?`,
        [skillId, ownerUserId],
      );
    },

    async listActiveSharesForOwnerScope(tx, { ownerUserId, userSkillId, evidenceId = null }) {
      const [rows] = await tx.execute(
        `SELECT share.id, share.organization_id, share.skill_evidence_id FROM membership_scoped_shares share
           JOIN skill_evidence se ON se.id = share.skill_evidence_id AND se.owner_user_id = share.owner_user_id
          WHERE share.owner_user_id = ? AND se.user_skill_id = ?${evidenceId ? ' AND se.id = ?' : ''} AND share.share_status = 'active' FOR UPDATE`,
        evidenceId ? [ownerUserId, userSkillId, evidenceId] : [ownerUserId, userSkillId],
      );
      return rows;
    },

    // Nothing that is put away stays in anyone's review queue; a waiting one goes back to its last outcome.
    async settleUnsharedEvidence(tx, { evidenceId, ownerUserId }) {
      await tx.execute(
        `UPDATE skill_evidence se
            SET se.visibility = 'private',
                se.review_status = IF(se.review_status = 'pending_review', COALESCE((SELECT r.assessment_outcome FROM skill_evidence_reviews r
                  WHERE r.skill_evidence_id = se.id ORDER BY r.reviewed_at DESC, r.id DESC LIMIT 1), 'unreviewed'), se.review_status),
                se.updated_at = UTC_TIMESTAMP(3)
          WHERE se.id = ? AND se.owner_user_id = ?`,
        [evidenceId, ownerUserId],
      );
    },

    async setEvidenceArchived(tx, { evidenceId, ownerUserId, archived }) {
      await tx.execute(
        `UPDATE skill_evidence SET status = ?, withdrawn_at = ${archived ? 'UTC_TIMESTAMP(3)' : 'NULL'}, updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND owner_user_id = ?`,
        [archived ? 'withdrawn' : 'active', evidenceId, ownerUserId],
      );
    },

    async hasOtherEvidenceWithUrl(tx, { ownerUserId, evidenceUrl, evidenceId }) {
      const [rows] = await tx.execute(
        "SELECT id FROM skill_evidence WHERE owner_user_id = ? AND evidence_url = ? AND status = 'active' AND id <> ? LIMIT 1",
        [ownerUserId, evidenceUrl, evidenceId],
      );
      return Boolean(rows[0]);
    },

    async hasOtherActiveGoalForRole(tx, { ownerUserId, canonicalRoleId, goalId }) {
      const [rows] = await tx.execute(
        "SELECT id FROM career_goals WHERE owner_user_id = ? AND canonical_role_id = ? AND status = 'active' AND id <> ? LIMIT 1",
        [ownerUserId, canonicalRoleId, goalId],
      );
      return Boolean(rows[0]);
    },

    async findUserSkillWithCanonical(tx, skillId, ownerUserId) {
      const [rows] = await tx.execute(
        'SELECT us.id, us.canonical_skill_id, cs.code AS skill_code, cs.name AS skill_name, us.proficiency_level, us.verification_status FROM user_skills us JOIN canonical_skills cs ON cs.id = us.canonical_skill_id WHERE us.id = ? AND us.owner_user_id = ?',
        [skillId, ownerUserId],
      );
      return rows[0] ?? null;
    },

    async hasSkillEvidenceForSkill(tx, skillId, ownerUserId) {
      const [rows] = await tx.execute(
        'SELECT id FROM skill_evidence WHERE user_skill_id = ? AND owner_user_id = ? LIMIT 1 FOR SHARE',
        [skillId, ownerUserId],
      );
      return Boolean(rows[0]);
    },

    async hasSkillCheckAttemptsForSkill(tx, skillId, ownerUserId) {
      const [rows] = await tx.execute(
        'SELECT id FROM skill_check_attempts WHERE user_skill_id = ? AND owner_user_id = ? LIMIT 1 FOR SHARE',
        [skillId, ownerUserId],
      );
      return Boolean(rows[0]);
    },

    async deleteUserSkill(tx, skillId, ownerUserId) {
      const [result] = await tx.execute(
        'DELETE FROM user_skills WHERE id = ? AND owner_user_id = ?',
        [skillId, ownerUserId],
      );
      return result.affectedRows;
    },

    // --- Gap analysis ---
    async findGapGoal(tx, ownerUserId, goalId = null) {
      const [rows] = await tx.execute(
        `SELECT g.id, g.canonical_role_id, g.is_primary, g.status, r.code AS role_code, r.name AS role_name
             FROM career_goals g JOIN canonical_roles r ON r.id = g.canonical_role_id
            WHERE g.owner_user_id = ? ${goalId ? 'AND g.id = ?' : "AND g.status = 'active' AND g.is_primary = 1"}
            LIMIT 1`,
        goalId ? [ownerUserId, goalId] : [ownerUserId],
      );
      return rows[0] ?? null;
    },

    async listRoleSkillRequirements(tx, canonicalRoleId) {
      const [rows] = await tx.execute(
        `SELECT rsr.canonical_skill_id, rsr.importance_tier, rsr.weight_pct, cs.code, cs.name
             FROM role_skill_requirements rsr JOIN canonical_skills cs ON cs.id = rsr.canonical_skill_id
            WHERE rsr.canonical_role_id = ? ORDER BY rsr.importance_tier ASC, cs.code ASC`,
        [canonicalRoleId],
      );
      return rows;
    },

    async listOwnerSkillsForGap(tx, ownerUserId) {
      const [rows] = await tx.execute(
        `SELECT us.canonical_skill_id, us.proficiency_level, us.verification_status,
                  EXISTS(SELECT 1 FROM skill_check_attempts sca WHERE sca.user_skill_id = us.id AND sca.owner_user_id = us.owner_user_id AND sca.passed = 1) AS has_assessment,
                  EXISTS(SELECT 1 FROM skill_evidence se WHERE se.user_skill_id = us.id AND se.owner_user_id = us.owner_user_id AND se.status = 'active' AND se.redaction_state = 'active') AS has_evidence,
                  EXISTS(SELECT 1 FROM skill_evidence se JOIN skill_evidence_reviews ser ON ser.skill_evidence_id = se.id AND ser.owner_user_id = se.owner_user_id WHERE se.user_skill_id = us.id AND us.owner_user_id = ? AND se.status = 'active' AND se.redaction_state = 'active' AND ser.assessment_outcome = 'approved') AS has_approved_evidence
             FROM user_skills us WHERE us.owner_user_id = ? AND us.archived_at IS NULL`,
        [ownerUserId, ownerUserId],
      );
      return rows;
    },

    // --- Evidence mutations, sharing & reviews ---
    async lockEvidenceForUpdate(tx, { evidenceId, userSkillId, ownerUserId }) {
      const [rows] = await tx.execute(
        `SELECT id, user_skill_id, title, evidence_type, description, evidence_url, completed_on,
                  visibility, review_status, status, redaction_state
             FROM skill_evidence
            WHERE id = ? AND user_skill_id = ? AND owner_user_id = ? LIMIT 1 FOR UPDATE`,
        [evidenceId, userSkillId, ownerUserId],
      );
      return rows[0] ?? null;
    },

    async updateEvidenceFields(tx, { evidenceId, userSkillId, ownerUserId, dto }) {
      const entries = Object.entries(dto);
      await tx.execute(
        `UPDATE skill_evidence
              SET ${entries.map(([key]) => `${EVIDENCE_COLUMNS[key]} = ?`).join(', ')}, updated_at = UTC_TIMESTAMP(3)
            WHERE id = ? AND user_skill_id = ? AND owner_user_id = ?`,
        [...entries.map(([, value]) => value), evidenceId, userSkillId, ownerUserId],
      );
    },

    async findEvidenceAfterUpdate(tx, { evidenceId, userSkillId, ownerUserId }) {
      const [rows] = await tx.execute(
        `SELECT id, user_skill_id, title, evidence_type, description, evidence_url, completed_on,
                  visibility, review_status, created_at, updated_at
             FROM skill_evidence
            WHERE id = ? AND user_skill_id = ? AND owner_user_id = ? LIMIT 1`,
        [evidenceId, userSkillId, ownerUserId],
      );
      return rows[0] ?? null;
    },

    async lockEvidenceStateForDelete(tx, { evidenceId, userSkillId, ownerUserId }) {
      const [rows] = await tx.execute(
        `SELECT id, status, redaction_state
             FROM skill_evidence
            WHERE id = ? AND user_skill_id = ? AND owner_user_id = ? LIMIT 1 FOR UPDATE`,
        [evidenceId, userSkillId, ownerUserId],
      );
      return rows[0] ?? null;
    },

    async hasEvidenceReview(tx, evidenceId) {
      const [rows] = await tx.execute(
        'SELECT id FROM skill_evidence_reviews WHERE skill_evidence_id = ? LIMIT 1 FOR SHARE',
        [evidenceId],
      );
      return Boolean(rows[0]);
    },

    async deleteEvidence(tx, { evidenceId, userSkillId, ownerUserId }) {
      await tx.execute(
        'DELETE FROM skill_evidence WHERE id = ? AND user_skill_id = ? AND owner_user_id = ?',
        [evidenceId, userSkillId, ownerUserId],
      );
    },

    async lockEvidenceForShare(tx, { evidenceId, userSkillId, ownerUserId }) {
      const [rows] = await tx.execute(
        'SELECT id, user_skill_id, review_status, status, redaction_state FROM skill_evidence WHERE id = ? AND user_skill_id = ? AND owner_user_id = ? LIMIT 1 FOR UPDATE',
        [evidenceId, userSkillId, ownerUserId],
      );
      return rows[0] ?? null;
    },

    async lockActiveEvidenceShare(tx, { evidenceId, organizationId }) {
      const [rows] = await tx.execute(
        "SELECT id FROM membership_scoped_shares WHERE skill_evidence_id = ? AND organization_id = ? AND share_status = 'active' LIMIT 1 FOR UPDATE",
        [evidenceId, organizationId],
      );
      return rows[0] ?? null;
    },

    async resubmitEvidenceForReview(tx, { evidenceId, ownerUserId }) {
      await tx.execute(
        "UPDATE skill_evidence SET visibility = 'shared_scoped', review_status = 'pending_review', updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND owner_user_id = ? AND review_status = 'needs_revision'",
        [evidenceId, ownerUserId],
      );
    },

    async insertEvidenceShare(tx, { evidenceId, ownerUserId, membershipId, organizationId }) {
      const [inserted] = await tx.execute(
        "INSERT INTO membership_scoped_shares (skill_evidence_id, owner_user_id, org_membership_id, organization_id, share_status, shared_at) VALUES (?, ?, ?, ?, 'active', UTC_TIMESTAMP(3))",
        [evidenceId, ownerUserId, membershipId, organizationId],
      );
      return inserted.insertId;
    },

    async markEvidencePendingReview(tx, { evidenceId, ownerUserId }) {
      await tx.execute(
        "UPDATE skill_evidence SET visibility = 'shared_scoped', review_status = 'pending_review', updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND owner_user_id = ?",
        [evidenceId, ownerUserId],
      );
    },

    async lockActiveShareForRevoke(tx, { userSkillId, ownerUserId, evidenceId, organizationId }) {
      const [rows] = await tx.execute(
        `SELECT share.id, share.organization_id, se.review_status FROM membership_scoped_shares share
             JOIN skill_evidence se ON se.id = share.skill_evidence_id AND se.user_skill_id = ? AND se.owner_user_id = ?
             WHERE se.id = ? AND share.organization_id = ? AND share.owner_user_id = ? AND share.share_status = 'active' LIMIT 1 FOR UPDATE`,
        [userSkillId, ownerUserId, evidenceId, organizationId, ownerUserId],
      );
      return rows[0] ?? null;
    },

    async revokeShareById(tx, { shareId, ownerUserId }) {
      await tx.execute(
        "UPDATE membership_scoped_shares SET share_status = 'revoked', revoked_at = UTC_TIMESTAMP(3) WHERE id = ? AND owner_user_id = ? AND share_status = 'active'",
        [shareId, ownerUserId],
      );
    },

    async hasAnyActiveShareForEvidence(tx, evidenceId) {
      const [rows] = await tx.execute(
        "SELECT id FROM membership_scoped_shares WHERE skill_evidence_id = ? AND share_status = 'active' LIMIT 1",
        [evidenceId],
      );
      return Boolean(rows[0]);
    },

    async findLatestReviewOutcomeForShare(tx, evidenceId) {
      const [rows] = await tx.execute(
        'SELECT assessment_outcome FROM skill_evidence_reviews WHERE skill_evidence_id = ? ORDER BY reviewed_at DESC, id DESC LIMIT 1 FOR SHARE',
        [evidenceId],
      );
      return rows[0]?.assessment_outcome ?? null;
    },

    async setEvidenceVisibilityAndReviewStatus(tx, { evidenceId, ownerUserId, reviewStatus }) {
      await tx.execute(
        "UPDATE skill_evidence SET visibility = 'private', review_status = ?, updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND owner_user_id = ?",
        [reviewStatus, evidenceId, ownerUserId],
      );
    },

    async setEvidenceVisibilityPrivate(tx, { evidenceId, ownerUserId }) {
      await tx.execute(
        "UPDATE skill_evidence SET visibility = 'private', updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND owner_user_id = ?",
        [evidenceId, ownerUserId],
      );
    },

    async listEvidenceReviewQueue(tx, { organizationId, reviewerUserId, reviewerMembershipId, decoded, limit, list }) {
      const params = [organizationId, reviewerUserId, reviewerMembershipId, reviewerUserId];
      const cursorClause = decoded ? ' AND (se.created_at > ? OR (se.created_at = ? AND se.id > ?))' : '';
      if (decoded) params.push(decoded[0], decoded[0], decoded[1]);
      params.push(limit + 1);
      const select = `SELECT se.id AS evidence_id, se.owner_user_id, se.user_skill_id, se.title, se.evidence_type, se.description, se.evidence_url,
                    se.completed_on, se.review_status, se.created_at, us.proficiency_level, us.verification_status,
                    cs.name AS skill_name, owner.public_id AS owner_public_id, owner.display_name AS owner_display_name,
                    owner_om.id AS owner_membership_id
               FROM membership_scoped_shares share
               JOIN skill_evidence se ON se.id = share.skill_evidence_id AND se.owner_user_id = share.owner_user_id AND se.status = 'active' AND se.redaction_state = 'active'
               JOIN user_skills us ON us.id = se.user_skill_id AND us.owner_user_id = se.owner_user_id
               JOIN canonical_skills cs ON cs.id = us.canonical_skill_id
               JOIN users owner ON owner.id = se.owner_user_id AND owner.status = 'active'
               JOIN org_memberships owner_om ON owner_om.id = share.org_membership_id AND owner_om.organization_id = share.organization_id AND owner_om.user_id = share.owner_user_id AND owner_om.status = 'active'
              WHERE share.organization_id = ? AND share.share_status = 'active' AND se.review_status = 'pending_review'
                AND se.owner_user_id <> ? AND owner_om.id <> ?
                AND EXISTS (
                  SELECT 1 FROM cohort_memberships cm
                  JOIN cohorts c ON c.id = cm.cohort_id
                  JOIN instructor_assignments ia ON ia.cohort_id = cm.cohort_id AND ia.organization_id = c.organization_id
                  WHERE c.organization_id = share.organization_id
                    AND cm.user_id = share.owner_user_id
                    AND cm.org_membership_id = share.org_membership_id
                    AND cm.status = 'active'
                    AND ia.user_id = ?
                    AND ia.status = 'active'
                )${cursorClause}`;
      if (list) return runListQuery(tx, select, params.slice(0, -1), list);
      const [rows] = await tx.execute(`${select}\n              ORDER BY se.created_at ASC, se.id ASC LIMIT ?`, params);
      return { rows, pagination: null };
    },

    async lockEvidenceForReviewDecision(tx, { evidenceId, organizationId }) {
      const [rows] = await tx.execute(
        `SELECT se.id, se.user_skill_id, se.owner_user_id, se.review_status, se.status, se.redaction_state, se.evidence_url,
                    share.org_membership_id, us.verification_status, us.proficiency_level
               FROM skill_evidence se
               JOIN membership_scoped_shares share ON share.skill_evidence_id = se.id AND share.owner_user_id = se.owner_user_id
               JOIN user_skills us ON us.id = se.user_skill_id AND us.owner_user_id = se.owner_user_id
               JOIN users owner ON owner.id = se.owner_user_id AND owner.status = 'active'
               JOIN org_memberships owner_om ON owner_om.id = share.org_membership_id AND owner_om.organization_id = share.organization_id AND owner_om.user_id = share.owner_user_id AND owner_om.status = 'active'
              WHERE se.id = ? AND share.organization_id = ? AND share.share_status = 'active'
                AND se.status = 'active' AND se.redaction_state = 'active' LIMIT 1 FOR UPDATE`,
        [evidenceId, organizationId],
      );
      return rows[0] ?? null;
    },

    async insertEvidenceReview(tx, {
      evidenceId,
      userSkillId,
      ownerUserId,
      reviewerUserId,
      organizationId,
      evidenceUrlSnapshot,
      outcome,
      notes,
    }) {
      await tx.execute(
        'INSERT INTO skill_evidence_reviews (skill_evidence_id, user_skill_id, owner_user_id, reviewer_user_id, organization_id, evidence_url_snapshot, assessment_outcome, reviewer_comment, reviewed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(3))',
        [evidenceId, userSkillId, ownerUserId, reviewerUserId, organizationId, evidenceUrlSnapshot, outcome, notes ?? null],
      );
    },

    async updateEvidenceReviewStatus(tx, { evidenceId, outcome }) {
      await tx.execute(
        'UPDATE skill_evidence SET review_status = ?, updated_at = UTC_TIMESTAMP(3) WHERE id = ?',
        [outcome, evidenceId],
      );
    },

    async markUserSkillVerified(tx, { userSkillId, ownerUserId, organizationId, reviewerUserId }) {
      await tx.execute(
        "UPDATE user_skills SET verification_status = 'verified', verified_level = proficiency_level, verified_organization_id = ?, verified_by_user_id = ?, last_verified_at = UTC_TIMESTAMP(3), updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND owner_user_id = ?",
        [organizationId, reviewerUserId, userSkillId, ownerUserId],
      );
    },

    // --- Career goals ---
    async findOwnerGoal(tx, ownerUserId, goalId, lock = false) {
      const [rows] = await tx.execute(
        `SELECT g.id, g.canonical_role_id, r.code AS role_code, r.name AS role_name, r.status AS role_status,
              g.current_level, g.target_date, g.weekly_time_budget_hours, g.is_primary, g.status, g.created_at, g.updated_at
         FROM career_goals g JOIN canonical_roles r ON r.id = g.canonical_role_id
        WHERE g.id = ? AND g.owner_user_id = ?${lock ? ' FOR UPDATE' : ''}`,
        [goalId, ownerUserId],
      );
      return rows[0] ?? null;
    },

    async listGoals(tx, { ownerUserId, decoded, limit, list }) {
      const params = [ownerUserId];
      const cursorClause = decoded
        ? ' AND (g.is_primary < ? OR (g.is_primary = ? AND g.updated_at < ?) OR (g.is_primary = ? AND g.updated_at = ? AND g.id < ?))'
        : '';
      if (decoded) params.push(decoded[0], decoded[0], decoded[1], decoded[0], decoded[1], decoded[2]);
      params.push(limit + 1);
      const select = `SELECT g.id, g.canonical_role_id, r.code AS role_code, r.name AS role_name, r.status AS role_status,
                  g.current_level, g.target_date, g.weekly_time_budget_hours, g.is_primary, g.status, g.created_at, g.updated_at
             FROM career_goals g JOIN canonical_roles r ON r.id = g.canonical_role_id
            WHERE g.owner_user_id = ?${cursorClause}`;
      if (list) return runListQuery(tx, select, params.slice(0, -1), list);
      const [rows] = await tx.execute(`${select}\n            ORDER BY g.is_primary DESC, g.updated_at DESC, g.id DESC LIMIT ?`, params);
      return { rows, pagination: null };
    },

    async findActiveCanonicalRole(tx, canonicalRoleId) {
      const [rows] = await tx.execute(
        "SELECT id, name FROM canonical_roles WHERE id = ? AND status = 'active' LIMIT 1",
        [canonicalRoleId],
      );
      return rows[0] ?? null;
    },

    async clearPrimaryActiveGoals(tx, ownerUserId, excludeGoalId = null) {
      if (excludeGoalId !== null) {
        await tx.execute(
          "UPDATE career_goals SET is_primary = 0, updated_at = UTC_TIMESTAMP(3) WHERE owner_user_id = ? AND status = 'active' AND is_primary = 1 AND id <> ?",
          [ownerUserId, excludeGoalId],
        );
        return;
      }
      await tx.execute(
        "UPDATE career_goals SET is_primary = 0, updated_at = UTC_TIMESTAMP(3) WHERE owner_user_id = ? AND status = 'active' AND is_primary = 1",
        [ownerUserId],
      );
    },

    async insertCareerGoal(tx, {
      ownerUserId,
      canonicalRoleId,
      title,
      currentLevel,
      targetDate,
      weeklyTimeBudget,
      isPrimary,
      status,
    }) {
      const [result] = await tx.execute(
        `INSERT INTO career_goals (owner_user_id, canonical_role_id, title, current_level, target_date, weekly_time_budget_hours, is_primary, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [ownerUserId, canonicalRoleId, title, currentLevel ?? null, targetDate, weeklyTimeBudget ?? null, isPrimary ? 1 : 0, status],
      );
      return result.insertId;
    },

    async updateCareerGoal(tx, { ownerUserId, goalId, dto }) {
      const entries = Object.entries(dto);
      await tx.execute(
        `UPDATE career_goals SET ${entries.map(([key]) => `${GOAL_COLUMNS[key]} = ?`).join(', ')}, updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND owner_user_id = ?`,
        [...entries.map(([key, value]) => (key === 'isPrimary' ? (value ? 1 : 0) : value)), goalId, ownerUserId],
      );
    },

    async hasRoadmapForGoal(tx, goalId, ownerUserId) {
      const [rows] = await tx.execute(
        'SELECT id FROM roadmaps WHERE career_goal_id = ? AND owner_user_id = ? LIMIT 1 FOR SHARE',
        [goalId, ownerUserId],
      );
      return Boolean(rows[0]);
    },

    async deleteCareerGoal(tx, goalId, ownerUserId) {
      const [result] = await tx.execute(
        'DELETE FROM career_goals WHERE id = ? AND owner_user_id = ?',
        [goalId, ownerUserId],
      );
      return result.affectedRows;
    },

    // --- Roadmaps & roadmap items ---
    async findOwnerRoadmap(tx, ownerUserId, roadmapId, lock = false) {
      const [rows] = await tx.execute(
        `SELECT id, owner_user_id, career_goal_id, title, created_at, updated_at FROM roadmaps WHERE id = ? AND owner_user_id = ?${lock ? ' FOR UPDATE' : ''}`,
        [roadmapId, ownerUserId],
      );
      return rows[0] ?? null;
    },

    async listRoadmaps(tx, { ownerUserId, decoded, limit, list }) {
      const params = [ownerUserId];
      const cursorClause = decoded ? ' AND (updated_at < ? OR (updated_at = ? AND id < ?))' : '';
      if (decoded) params.push(decoded[0], decoded[0], decoded[1]);
      params.push(limit + 1);
      const select = `SELECT id, career_goal_id, title, created_at, updated_at
             FROM roadmaps
            WHERE owner_user_id = ?${cursorClause}`;
      if (list) return runListQuery(tx, select, params.slice(0, -1), list);
      const [rows] = await tx.execute(`${select}\n            ORDER BY updated_at DESC, id DESC LIMIT ?`, params);
      return { rows, pagination: null };
    },

    async findOwnerGoalId(tx, goalId, ownerUserId) {
      const [rows] = await tx.execute(
        'SELECT id FROM career_goals WHERE id = ? AND owner_user_id = ? LIMIT 1',
        [goalId, ownerUserId],
      );
      return rows[0] ?? null;
    },

    async insertRoadmap(tx, { ownerUserId, careerGoalId, title }) {
      const [result] = await tx.execute(
        'INSERT INTO roadmaps (owner_user_id, career_goal_id, title) VALUES (?, ?, ?)',
        [ownerUserId, careerGoalId ?? null, title],
      );
      return result.insertId;
    },

    async findRoadmapByIdAndOwner(tx, roadmapId, ownerUserId) {
      const [rows] = await tx.execute(
        'SELECT id, career_goal_id, title, created_at, updated_at FROM roadmaps WHERE id = ? AND owner_user_id = ?',
        [roadmapId, ownerUserId],
      );
      return rows[0] ?? null;
    },

    async updateRoadmap(tx, { ownerUserId, roadmapId, title, careerGoalId }) {
      await tx.execute(
        'UPDATE roadmaps SET title = ?, career_goal_id = ?, updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND owner_user_id = ?',
        [title, careerGoalId, roadmapId, ownerUserId],
      );
    },

    async deleteRoadmap(tx, roadmapId, ownerUserId) {
      const [result] = await tx.execute(
        'DELETE FROM roadmaps WHERE id = ? AND owner_user_id = ?',
        [roadmapId, ownerUserId],
      );
      return result.affectedRows;
    },

    async listRoadmapItems(tx, { roadmapId, decoded, limit }) {
      const params = [roadmapId];
      const cursorClause = decoded ? ' AND (ri.item_order > ? OR (ri.item_order = ? AND ri.id > ?))' : '';
      if (decoded) params.push(decoded[0], decoded[0], decoded[1]);
      params.push(limit + 1);
      const [rows] = await tx.execute(
        `SELECT ri.id, ri.canonical_skill_id, cs.name AS skill_name, ri.title, ri.item_order, ri.priority, ri.due_date, ri.status, ri.created_at, ri.updated_at
             FROM roadmap_items ri LEFT JOIN canonical_skills cs ON cs.id = ri.canonical_skill_id
            WHERE ri.roadmap_id = ?${cursorClause}
            ORDER BY ri.item_order ASC, ri.id ASC LIMIT ?`,
        params,
      );
      return rows;
    },

    async findCanonicalSkillForRoadmapItem(tx, canonicalSkillId) {
      const [rows] = await tx.execute(
        "SELECT id FROM canonical_skills WHERE id = ? AND status IN ('active', 'deprecated') LIMIT 1",
        [canonicalSkillId],
      );
      return rows[0] ?? null;
    },

    async lockRoadmapMaxItemOrder(tx, roadmapId) {
      const [rows] = await tx.execute(
        'SELECT COALESCE(MAX(item_order), 0) AS last_order FROM roadmap_items WHERE roadmap_id = ? FOR UPDATE',
        [roadmapId],
      );
      return Number(rows[0]?.last_order ?? 0);
    },

    async insertRoadmapItem(tx, { roadmapId, canonicalSkillId, title, itemOrder, priority, dueDate, status }) {
      const [result] = await tx.execute(
        'INSERT INTO roadmap_items (roadmap_id, canonical_skill_id, title, item_order, priority, due_date, status) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [roadmapId, canonicalSkillId ?? null, title, itemOrder, priority ?? 'medium', dueDate ?? null, status ?? 'not_started'],
      );
      return result.insertId;
    },

    async findRoadmapItemById(tx, itemId, roadmapId) {
      const [rows] = await tx.execute(
        'SELECT ri.id, ri.canonical_skill_id, cs.name AS skill_name, ri.title, ri.item_order, ri.priority, ri.due_date, ri.status, ri.created_at, ri.updated_at FROM roadmap_items ri LEFT JOIN canonical_skills cs ON cs.id = ri.canonical_skill_id WHERE ri.id = ? AND ri.roadmap_id = ?',
        [itemId, roadmapId],
      );
      return rows[0] ?? null;
    },

    async updateRoadmapItem(tx, { itemId, roadmapId, dto }) {
      const entries = Object.entries(dto);
      const [result] = await tx.execute(
        `UPDATE roadmap_items SET ${entries.map(([key]) => `${ROADMAP_ITEM_COLUMNS[key]} = ?`).join(', ')}, updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND roadmap_id = ?`,
        [...entries.map(([, value]) => value), itemId, roadmapId],
      );
      return result.affectedRows;
    },

    async lockRoadmapItemOrder(tx, itemId, roadmapId) {
      const [rows] = await tx.execute(
        'SELECT item_order FROM roadmap_items WHERE id = ? AND roadmap_id = ? FOR UPDATE',
        [itemId, roadmapId],
      );
      return rows[0] ?? null;
    },

    async deleteRoadmapItem(tx, itemId, roadmapId) {
      await tx.execute('DELETE FROM roadmap_items WHERE id = ? AND roadmap_id = ?', [itemId, roadmapId]);
    },

    async decrementRoadmapItemOrdersAfter(tx, roadmapId, deletedOrder) {
      await tx.execute(
        'UPDATE roadmap_items SET item_order = item_order - 1, updated_at = UTC_TIMESTAMP(3) WHERE roadmap_id = ? AND item_order > ?',
        [roadmapId, deletedOrder],
      );
    },

    async lockRoadmapItemIds(tx, roadmapId) {
      const [rows] = await tx.execute(
        'SELECT id FROM roadmap_items WHERE roadmap_id = ? ORDER BY item_order ASC, id ASC FOR UPDATE',
        [roadmapId],
      );
      return rows;
    },

    async reorderRoadmapItems(tx, roadmapId, itemIds) {
      const cases = itemIds.map(() => 'WHEN ? THEN ?').join(' ');
      const params = itemIds.flatMap((id, index) => [id, index + 1]);
      await tx.execute(
        `UPDATE roadmap_items SET item_order = CASE id ${cases} ELSE item_order END, updated_at = UTC_TIMESTAMP(3) WHERE roadmap_id = ?`,
        [...params, roadmapId],
      );
    },

    // --- Journals & consents ---
    async listJournals(tx, { ownerUserId, decoded, limit, list }) {
      const params = [ownerUserId];
      const cursorClause = decoded ? ' AND (created_at < ? OR (created_at = ? AND id < ?))' : '';
      if (decoded) params.push(decoded[0], decoded[0], decoded[1]);
      params.push(limit + 1);
      // `is_shared` says whether anyone may read the entry now, so the list never calls a shared one private.
      const select = `SELECT id, title, body, is_private, created_at, updated_at,
                  EXISTS (SELECT 1 FROM consent_records c WHERE c.learning_journal_id = learning_journals.id AND c.status = 'active') AS is_shared
             FROM learning_journals
            WHERE owner_user_id = ?${cursorClause}`;
      if (list) return runListQuery(tx, select, params.slice(0, -1), list);
      const [rows] = await tx.execute(`${select}\n            ORDER BY created_at DESC, id DESC LIMIT ?`, params);
      return { rows, pagination: null };
    },

    async insertJournal(tx, { ownerUserId, title, body }) {
      const [result] = await tx.execute(
        'INSERT INTO learning_journals (owner_user_id, title, body, is_private) VALUES (?, ?, ?, 1)',
        [ownerUserId, title, body],
      );
      return result.insertId;
    },

    async findJournalByIdAndOwner(tx, journalId, ownerUserId) {
      const [rows] = await tx.execute(
        'SELECT id, title, body, is_private, created_at, updated_at FROM learning_journals WHERE id = ? AND owner_user_id = ?',
        [journalId, ownerUserId],
      );
      return rows[0] ?? null;
    },

    async updateJournal(tx, { ownerUserId, journalId, dto }) {
      const entries = Object.entries(dto);
      const [result] = await tx.execute(
        `UPDATE learning_journals SET ${entries.map(([key]) => `${JOURNAL_COLUMNS[key]} = ?`).join(', ')}, updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND owner_user_id = ?`,
        [...entries.map(([, value]) => value), journalId, ownerUserId],
      );
      return result.affectedRows;
    },

    async listActiveJournalConsents(tx, journalId, ownerUserId) {
      const [rows] = await tx.execute(
        "SELECT org_scope_id, grantee_user_id FROM consent_records WHERE learning_journal_id = ? AND owner_user_id = ? AND status = 'active'",
        [journalId, ownerUserId],
      );
      return rows;
    },

    async deleteJournal(tx, journalId, ownerUserId) {
      const [result] = await tx.execute(
        'DELETE FROM learning_journals WHERE id = ? AND owner_user_id = ?',
        [journalId, ownerUserId],
      );
      return result.affectedRows;
    },

    async findOwnerJournalId(tx, journalId, ownerUserId) {
      const [rows] = await tx.execute(
        'SELECT id FROM learning_journals WHERE id = ? AND owner_user_id = ? LIMIT 1',
        [journalId, ownerUserId],
      );
      return rows[0] ?? null;
    },

    async lockGranteeUserForShare(tx, granteeUserId) {
      const [rows] = await tx.execute(
        'SELECT id, status, email_verified_at FROM users WHERE id = ? LIMIT 1 FOR SHARE',
        [granteeUserId],
      );
      return rows[0] ?? null;
    },

    async lockGranteeMembershipForShare(tx, organizationId, granteeUserId) {
      const [rows] = await tx.execute(
        'SELECT id, status FROM org_memberships WHERE organization_id = ? AND user_id = ? LIMIT 1 FOR SHARE',
        [organizationId, granteeUserId],
      );
      return rows[0] ?? null;
    },

    async findGranteeReviewerRoleForShare(tx, orgMembershipId) {
      const [rows] = await tx.execute(
        "SELECT role_code FROM membership_roles WHERE org_membership_id = ? AND status = 'active' AND role_code IN ('instructor', 'mentor') LIMIT 1 FOR SHARE",
        [orgMembershipId],
      );
      return rows[0] ?? null;
    },

    async lockOwnerJournalIdForUpdate(tx, journalId, ownerUserId) {
      const [rows] = await tx.execute(
        'SELECT id FROM learning_journals WHERE id = ? AND owner_user_id = ? LIMIT 1 FOR UPDATE',
        [journalId, ownerUserId],
      );
      return rows[0] ?? null;
    },

    async lockActiveJournalConsent(tx, { ownerUserId, granteeUserId, journalId, organizationId }) {
      const [rows] = await tx.execute(
        "SELECT id FROM consent_records WHERE owner_user_id = ? AND grantee_user_id = ? AND learning_journal_id = ? AND org_scope_id = ? AND status = 'active' LIMIT 1 FOR UPDATE",
        [ownerUserId, granteeUserId, journalId, organizationId],
      );
      return rows[0] ?? null;
    },

    async insertJournalConsent(tx, { ownerUserId, granteeUserId, journalId, organizationId, purpose }) {
      const [inserted] = await tx.execute(
        "INSERT INTO consent_records (owner_user_id, grantee_user_id, learning_journal_id, org_scope_id, purpose_code, status, granted_at) VALUES (?, ?, ?, ?, ?, 'active', UTC_TIMESTAMP(3))",
        [ownerUserId, granteeUserId, journalId, organizationId, purpose],
      );
      return inserted.insertId;
    },

    async lockConsentForRevoke(tx, consentId, ownerUserId) {
      const [rows] = await tx.execute(
        'SELECT id, status, org_scope_id, grantee_user_id, learning_journal_id FROM consent_records WHERE id = ? AND owner_user_id = ? LIMIT 1 FOR UPDATE',
        [consentId, ownerUserId],
      );
      return rows[0] ?? null;
    },

    async revokeConsentById(tx, consentId, ownerUserId) {
      await tx.execute(
        "UPDATE consent_records SET status = 'revoked', revoked_at = UTC_TIMESTAMP(3) WHERE id = ? AND owner_user_id = ? AND status = 'active'",
        [consentId, ownerUserId],
      );
    },

    async listJournalConsents(tx, { ownerUserId, journalId, decoded, limit }) {
      const params = [ownerUserId, journalId];
      const cursorClause = decoded ? ' AND (c.granted_at < ? OR (c.granted_at = ? AND c.id < ?))' : '';
      if (decoded) params.push(decoded[0], decoded[0], decoded[1]);
      params.push(limit + 1);
      const [rows] = await tx.execute(
        `SELECT c.id, c.grantee_user_id, c.org_scope_id, c.purpose_code, c.status, c.granted_at, c.revoked_at,
                  u.public_id AS grantee_public_id, u.display_name AS grantee_display_name, org.public_id AS organization_public_id
             FROM consent_records c JOIN users u ON u.id = c.grantee_user_id
             LEFT JOIN organizations org ON org.id = c.org_scope_id
            WHERE c.owner_user_id = ? AND c.learning_journal_id = ?${cursorClause}
            ORDER BY c.granted_at DESC, c.id DESC LIMIT ?`,
        params,
      );
      return rows;
    },

    async findSharedJournalForReader(tx, { organizationId, readerUserId, journalId }) {
      const [rows] = await tx.execute(
        `SELECT j.id, j.title, j.body, j.created_at, j.updated_at, c.purpose_code, c.granted_at,
                    owner.public_id AS owner_public_id, owner.display_name AS owner_display_name
               FROM consent_records c
               JOIN learning_journals j ON j.id = c.learning_journal_id AND j.owner_user_id = c.owner_user_id
               JOIN users owner ON owner.id = c.owner_user_id AND owner.status = 'active'
              WHERE c.org_scope_id = ? AND c.grantee_user_id = ? AND c.learning_journal_id = ?
                AND c.status = 'active' AND j.is_private = 1
              ORDER BY c.granted_at DESC LIMIT 1`,
        [organizationId, readerUserId, journalId],
      );
      return rows[0] ?? null;
    },

    async listSharedJournalsForReader(tx, { organizationId, readerUserId, decoded, limit, list = null }) {
      const params = [organizationId, readerUserId];
      const cursorClause = decoded ? ' AND (c.granted_at < ? OR (c.granted_at = ? AND c.id < ?))' : '';
      if (decoded) params.push(decoded[0], decoded[0], decoded[1]);
      params.push(limit + 1);
      const select = `SELECT c.id AS consent_id, j.id, j.title, j.updated_at, c.purpose_code, c.granted_at,
                    owner.public_id AS owner_public_id, owner.display_name AS owner_display_name
               FROM consent_records c
               JOIN learning_journals j ON j.id = c.learning_journal_id AND j.owner_user_id = c.owner_user_id
               JOIN users owner ON owner.id = c.owner_user_id AND owner.status = 'active'
              WHERE c.org_scope_id = ? AND c.grantee_user_id = ?
                AND c.status = 'active' AND j.is_private = 1${cursorClause}`;
      if (list) return runListQuery(tx, select, params.slice(0, -1), list);
      const [rows] = await tx.execute(`${select} ORDER BY c.granted_at DESC, c.id DESC LIMIT ?`, params);
      return { rows, pagination: null };
    },
  });
}
