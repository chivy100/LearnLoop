import { AppError } from '../../http/error-envelope.js';
import { parseCreateEvidenceBody, parsePositiveId } from './evidence.schemas.js';

function mapEvidence(row) {
  return {
    id: String(row.id),
    userSkillId: String(row.user_skill_id),
    title: row.title,
    evidenceType: row.evidence_type,
    description: row.description,
    evidenceUrl: row.evidence_url,
    completedOn: row.completed_on,
    visibility: row.visibility,
    reviewStatus: row.review_status,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function createEvidenceService({ dbGateway } = {}) {
  if (!dbGateway || typeof dbGateway.withTransaction !== 'function') {
    throw new Error('createEvidenceService requires a transactional dbGateway');
  }

  async function submit({ authContext, userSkillId: rawUserSkillId, payload }) {
    if (!authContext || !Number.isSafeInteger(authContext.userId) || authContext.userId < 1) {
      throw new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication is required' });
    }
    const userSkillId = parsePositiveId(rawUserSkillId, 'userSkillId');
    const dto = parseCreateEvidenceBody(payload);

    return dbGateway.withTransaction(async (query) => {
      const [ownedSkills] = await query.execute(
        'SELECT id FROM user_skills WHERE id = ? AND owner_user_id = ? LIMIT 1',
        [userSkillId, authContext.userId],
      );
      if (!ownedSkills?.length) {
        throw new AppError({ statusCode: 404, code: 'NOT_FOUND', message: 'Skill was not found' });
      }

      const [insertResult] = await query.execute(
        `INSERT INTO skill_evidence
          (owner_user_id, user_skill_id, title, evidence_type, description, evidence_url, completed_on, visibility)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          authContext.userId,
          userSkillId,
          dto.title,
          dto.evidenceType,
          dto.description ?? null,
          dto.evidenceUrl,
          dto.completedOn ?? null,
          dto.shareScope,
        ],
      );
      const [rows] = await query.execute(
        `SELECT id, user_skill_id, title, evidence_type, description, evidence_url, completed_on,
                visibility, review_status, status, created_at, updated_at
           FROM skill_evidence
          WHERE id = ? AND owner_user_id = ? LIMIT 1`,
        [insertResult.insertId, authContext.userId],
      );
      if (!rows?.[0]) {
        throw new AppError({ statusCode: 500, code: 'INTERNAL_ERROR', message: 'Evidence could not be loaded after creation' });
      }
      return mapEvidence(rows[0]);
    });
  }

  return Object.freeze({ submit });
}
