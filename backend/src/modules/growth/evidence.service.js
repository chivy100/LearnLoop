import { AppError } from '../../shared/errors/app-error.js';
import { parseCreateEvidenceBody, parsePositiveId } from './evidence.schemas.js';
import { createGrowthRepository } from './growth.repository.js';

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

export function createEvidenceService({
  dbGateway,
  repository = createGrowthRepository(),
} = {}) {
  if (!dbGateway || typeof dbGateway.withTransaction !== 'function') {
    throw new Error('createEvidenceService requires a transactional dbGateway');
  }

  async function submit({ authContext, userSkillId: rawUserSkillId, payload }) {
    if (!authContext || !Number.isSafeInteger(authContext.userId) || authContext.userId < 1) {
      throw new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication is required' });
    }
    const userSkillId = parsePositiveId(rawUserSkillId, 'userSkillId');
    const dto = parseCreateEvidenceBody(payload);

    return dbGateway.withTransaction(async (tx) => {
      const ownedSkill = await repository.findOwnedUserSkillId(tx, userSkillId, authContext.userId);
      if (!ownedSkill) {
        throw new AppError({ statusCode: 404, code: 'NOT_FOUND', message: 'Skill was not found' });
      }
      if (ownedSkill.archived_at) {
        throw new AppError({ statusCode: 409, code: 'CONFLICT', message: 'Restore this archived skill before changing it' });
      }

      const insertId = await repository.insertEvidence(tx, {
        ownerUserId: authContext.userId,
        userSkillId,
        title: dto.title,
        evidenceType: dto.evidenceType,
        description: dto.description ?? null,
        evidenceUrl: dto.evidenceUrl,
        completedOn: dto.completedOn ?? null,
        visibility: dto.shareScope,
      });
      const row = await repository.findEvidenceByIdAndOwner(tx, insertId, authContext.userId);
      if (!row) {
        throw new AppError({ statusCode: 500, code: 'INTERNAL_ERROR', message: 'Evidence could not be loaded after creation' });
      }
      const duplicate = await repository.hasOtherEvidenceWithUrl(tx, { ownerUserId: authContext.userId, evidenceUrl: dto.evidenceUrl, evidenceId: insertId });
      return { ...mapEvidence(row), warnings: duplicate ? ['DUPLICATE_EVIDENCE_LINK'] : [] };
    });
  }

  return Object.freeze({ submit });
}
