import { runListQuery } from '../../shared/list-query.js';
import { ACTIVE_COHORT_SQL } from './support.repository.js';

function pulseDto(row) {
  return Object.freeze({
    id: String(row.id),
    confidenceLevel: row.confidence_score === null ? null : Number(row.confidence_score),
    difficultyLevel: row.difficulty_level === null ? null : Number(row.difficulty_level),
    progressNote: row.progress_note,
    difficultTopic: row.difficult_topic,
    needsHelp: row.needs_help === null ? null : Boolean(row.needs_help),
    submittedAt: row.submitted_at,
  });
}

export function createLearningPulseRepository() {
  return Object.freeze({
    async findOrganizationByPublicId(tx, organizationPublicId, { lock = false } = {}) {
      const lockClause = lock ? ' FOR SHARE' : '';
      const [rows] = await tx.execute(
        `SELECT id, public_id, status FROM organizations WHERE public_id = ? LIMIT 1${lockClause}`,
        [organizationPublicId],
      );
      return rows[0] ?? null;
    },
    async findUserById(tx, userId, { lock = false } = {}) {
      const lockClause = lock ? ' FOR SHARE' : '';
      const [rows] = await tx.execute(
        `SELECT id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ? LIMIT 1${lockClause}`,
        [userId],
      );
      return rows[0] ?? null;
    },
    async findOrgMembership(tx, organizationId, userId, { lock = false } = {}) {
      const lockClause = lock ? ' FOR SHARE' : '';
      const [rows] = await tx.execute(
        `SELECT id, organization_id, user_id, status, CAST(permission_version AS CHAR) AS permission_version
     FROM org_memberships WHERE organization_id = ? AND user_id = ? LIMIT 1${lockClause}`,
        [organizationId, userId],
      );
      return rows[0] ?? null;
    },
    async findActiveOrgRoles(tx, orgMembershipId, { lock = false } = {}) {
      const lockClause = lock ? ' FOR SHARE' : '';
      const [rows] = await tx.execute(
        `SELECT role_code FROM membership_roles
       WHERE org_membership_id = ? AND status = 'active' ORDER BY role_code ASC${lockClause}`,
        [orgMembershipId],
      );
      return rows.map((row) => row.role_code);
    },
    async create(tx, { userId, organizationId, input }) {
      const [result] = await tx.execute(
        `INSERT INTO learning_pulses
           (user_id, organization_id, cohort_id, confidence_score, difficulty_level, notes,
            progress_note, difficult_topic, needs_help, submitted_at)
         VALUES (?, ?, ${ACTIVE_COHORT_SQL}, ?, ?, NULL, ?, ?, ?, UTC_TIMESTAMP(3))`,
        [userId, organizationId, userId, organizationId, input.confidenceLevel, input.difficultyLevel, input.progressNote, input.difficultTopic, input.needsHelp],
      );
      const [rows] = await tx.execute(
        `SELECT id, confidence_score, difficulty_level, progress_note, difficult_topic, needs_help, submitted_at
         FROM learning_pulses WHERE id = ? AND user_id = ? AND organization_id <=> ? LIMIT 1`,
        [result.insertId, userId, organizationId],
      );
      if (!rows[0]) throw new Error('Learning Pulse insert did not return its own row');
      return pulseDto(rows[0]);
    },
    async list(tx, { userId, organizationId, list = null }) {
      const select = `SELECT id, confidence_score, difficulty_level, progress_note, difficult_topic, needs_help, submitted_at
         FROM learning_pulses
         WHERE user_id = ? AND organization_id <=> ?`;
      if (list) {
        const found = await runListQuery(tx, select, [userId, organizationId], list);
        return { items: found.rows.map(pulseDto), pagination: found.pagination };
      }
      const [rows] = await tx.execute(`${select}
         ORDER BY submitted_at DESC, id DESC`, [userId, organizationId]);
      return rows.map(pulseDto);
    },
  });
}
