import { runListQuery } from '../../shared/list-query.js';
import { createSupportRepository } from './support.repository.js';

function pulseDto(row) {
  return Object.freeze({
    id: String(row.id),
    confidenceLevel: row.confidence_score === null ? null : Number(row.confidence_score),
    difficultyLevel: row.difficulty_level === null ? null : Number(row.difficulty_level),
    progressNote: row.progress_note,
    difficultTopic: row.difficult_topic,
    needsHelp: row.needs_help === null ? null : Boolean(row.needs_help),
    submittedAt: row.submitted_at,
    // Both are null for an entry only its author can see.
    organizationPublicId: row.organization_public_id ?? null,
    organizationName: row.organization_name ?? null,
    cohortName: row.cohort_name ?? null,
  });
}

const PULSE_SELECT = `SELECT p.id, p.confidence_score, p.difficulty_level, p.progress_note, p.difficult_topic, p.needs_help, p.submitted_at,
       o.public_id AS organization_public_id, o.name AS organization_name, c.name AS cohort_name
  FROM learning_pulses p
  LEFT JOIN organizations o ON o.id = p.organization_id
  LEFT JOIN cohorts c ON c.id = p.cohort_id`;

export function createLearningPulseRepository({ support = createSupportRepository() } = {}) {
  return Object.freeze({
    listLearningCohorts: (tx, scope) => support.listLearningCohorts(tx, scope),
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
    async create(tx, { userId, organizationId, cohortId, input }) {
      const [result] = await tx.execute(
        `INSERT INTO learning_pulses
           (user_id, organization_id, cohort_id, confidence_score, difficulty_level, notes,
            progress_note, difficult_topic, needs_help, submitted_at)
         VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, UTC_TIMESTAMP(3))`,
        [userId, organizationId, cohortId, input.confidenceLevel, input.difficultyLevel, input.progressNote, input.difficultTopic, input.needsHelp],
      );
      const [rows] = await tx.execute(`${PULSE_SELECT}
         WHERE p.id = ? AND p.user_id = ? AND p.organization_id <=> ? LIMIT 1`, [result.insertId, userId, organizationId]);
      if (!rows[0]) throw new Error('Learning Pulse insert did not return its own row');
      return pulseDto(rows[0]);
    },
    // Without an organization this is everything the person has written, counted anywhere or not.
    async list(tx, { userId, organizationId, list = null }) {
      const select = `${PULSE_SELECT}
         WHERE p.user_id = ?${organizationId === null ? '' : ' AND p.organization_id = ?'}`;
      const params = organizationId === null ? [userId] : [userId, organizationId];
      if (list) {
        const found = await runListQuery(tx, select, params, list);
        return { items: found.rows.map(pulseDto), pagination: found.pagination };
      }
      const [rows] = await tx.execute(`${select}
         ORDER BY p.submitted_at DESC, p.id DESC`, params);
      return rows.map(pulseDto);
    },
  });
}
