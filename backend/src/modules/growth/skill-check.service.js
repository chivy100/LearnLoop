import { AppError } from '../../shared/errors/app-error.js';
import { normalizeTokenVersionDecimal } from '../identity/jwt.service.js';
import { createGrowthRepository } from './growth.repository.js';
import { parseSkillCheckSubmitBody } from './growth.schemas.js';
import { createSkillCheckCatalogPort, SKILL_CHECK_DISCLAIMER } from './skill-check.catalog.js';

const IDEMPOTENCY_KEY_REGEX = /^[\x21-\x7E]{1,128}$/u;
const POSITIVE_ID_REGEX = /^[1-9]\d{0,19}$/u;

function unauthorized() {
  return new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication is required' });
}
function notFound(message = 'Skill check resource was not found') {
  return new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message });
}
function requireOwner(authContext) {
  if (!Number.isSafeInteger(authContext?.userId) || authContext.userId < 1) throw unauthorized();
  return authContext.userId;
}
function parsePositiveId(value) {
  if (typeof value !== 'string' || !POSITIVE_ID_REGEX.test(value)) throw notFound();
  return value;
}
function parseIdempotencyKey(value) {
  if (typeof value !== 'string' || !IDEMPOTENCY_KEY_REGEX.test(value.trim())) {
    throw new AppError({
      statusCode: 422,
      code: 'VALIDATION_ERROR',
      message: 'A valid Idempotency-Key header is required',
      details: [{ field: 'Idempotency-Key', issue: 'INVALID_IDEMPOTENCY_KEY', message: 'Provide 1 to 128 visible ASCII characters.' }],
    });
  }
  return value.trim();
}
function assertActiveUser(userRow, expectedTokenVersion) {
  if (!userRow) throw unauthorized();
  if (userRow.status === 'pending_verification') {
    throw new AppError({ statusCode: 403, code: 'ACCOUNT_PENDING_VERIFICATION', message: 'Account email verification is pending' });
  }
  if (userRow.status === 'suspended') {
    throw new AppError({ statusCode: 403, code: 'ACCOUNT_SUSPENDED', message: 'Account is suspended' });
  }
  if (userRow.status === 'disabled_pseudonymized') {
    throw new AppError({ statusCode: 401, code: 'SESSION_REVOKED', message: 'Account is closed' });
  }
  if (userRow.status !== 'active') {
    throw new AppError({ statusCode: 403, code: 'FORBIDDEN', message: 'Account is not active' });
  }
  if (
    expectedTokenVersion !== undefined &&
    normalizeTokenVersionDecimal(userRow.token_version) !== normalizeTokenVersionDecimal(expectedTokenVersion)
  ) {
    throw new AppError({ statusCode: 401, code: 'TOKEN_VERSION_STALE', message: 'Session token version is stale' });
  }
}
function mapAttempt(row) {
  return {
    id: String(row.id),
    userSkillId: row.user_skill_id !== undefined ? String(row.user_skill_id) : undefined,
    skillCheckCode: row.skill_check_code,
    skillCheckVersion: row.skill_check_version,
    scorePct: Number(row.score_pct),
    passed: Boolean(row.passed),
    submittedAt: row.submitted_at,
  };
}

export function createSkillCheckService({
  dbGateway,
  catalogPort = createSkillCheckCatalogPort(),
  repository = createGrowthRepository(),
  now = () => new Date(),
} = {}) {
  if (typeof dbGateway?.withTransaction !== 'function') {
    throw new Error('createSkillCheckService requires a transactional dbGateway');
  }

  return Object.freeze({
    async getSkillCheck({ authContext, userSkillId: rawUserSkillId }) {
      const ownerUserId = requireOwner(authContext);
      const userSkillId = parsePositiveId(rawUserSkillId);
      return dbGateway.withTransaction(async (tx) => {
        const user = await repository.findUserAuthById(tx, ownerUserId);
        assertActiveUser(user, authContext.tokenVersion);

        const skill = await repository.findSkillCheckUserSkill(tx, userSkillId, ownerUserId);
        if (!skill) throw notFound('Skill was not found');

        const check = catalogPort.findActiveBySkillCode(skill.skill_code);
        const attemptRows = await repository.listSkillCheckAttempts(tx, ownerUserId, userSkillId);

        return {
          userSkill: {
            id: String(skill.id),
            canonicalSkillId: String(skill.canonical_skill_id),
            skillCode: skill.skill_code,
            skillName: skill.skill_name,
            proficiencyLevel: skill.proficiency_level,
            verificationStatus: skill.verification_status,
            lastAssessedAt: skill.last_assessed_at,
          },
          check: check ? catalogPort.toLearnerCheckDto(check) : null,
          attempts: attemptRows.map(mapAttempt),
          disclaimer: SKILL_CHECK_DISCLAIMER,
        };
      });
    },

    async submitSkillCheckAttempt({ authContext, checkCode, payload, idempotencyKey: rawKey }) {
      const ownerUserId = requireOwner(authContext);
      const idempotencyKey = parseIdempotencyKey(rawKey);
      const dto = parseSkillCheckSubmitBody(payload);
      const check = catalogPort.findByCode(checkCode);
      if (!check) throw notFound('Skill check was not found');

      return dbGateway.withTransaction(async (tx) => {
        const user = await repository.lockUserAuthByIdForShare(tx, ownerUserId);
        assertActiveUser(user, authContext.tokenVersion);

        const existing = await repository.lockSkillCheckAttemptByIdempotencyKey(tx, ownerUserId, idempotencyKey);
        if (existing) {
          if (
            String(existing.user_skill_id) !== String(dto.userSkillId) ||
            existing.skill_check_code !== check.code
          ) {
            throw new AppError({
              statusCode: 409,
              code: 'IDEMPOTENCY_CONFLICT',
              message: 'This Idempotency-Key was already used for a different skill check submission',
            });
          }
          const skillState = await repository.findUserSkillVerificationStatus(tx, dto.userSkillId, ownerUserId);
          return {
            replayed: true,
            attempt: mapAttempt(existing),
            userSkill: {
              id: dto.userSkillId,
              verificationStatus: skillState?.verification_status ?? null,
            },
            disclaimer: SKILL_CHECK_DISCLAIMER,
          };
        }

        const skill = await repository.lockUserSkillWithCode(tx, dto.userSkillId, ownerUserId);
        if (!skill) throw notFound('Skill was not found');
        if (skill.archived_at) throw new AppError({ statusCode: 409, code: 'CONFLICT', message: 'Restore this archived skill before changing it' });

        if (check.canonicalSkillCode !== String(skill.skill_code ?? '').trim().toLowerCase()) {
          throw new AppError({
            statusCode: 422,
            code: 'VALIDATION_ERROR',
            message: 'Selected skill check does not match the specified user skill',
          });
        }

        const graded = catalogPort.gradeAttempt(check, dto.answers);
        const insertId = await repository.insertSkillCheckAttempt(tx, {
          ownerUserId,
          userSkillId: dto.userSkillId,
          skillCheckCode: check.code,
          skillCheckVersion: check.version,
          idempotencyKey,
          scorePct: graded.scorePct,
          passed: graded.passed,
        });

        let nextVerificationStatus = skill.verification_status;
        if (graded.passed) {
          if (skill.verification_status === 'self_reported') {
            nextVerificationStatus = 'assessed';
            await repository.markUserSkillAssessed(tx, dto.userSkillId, ownerUserId);
          } else {
            await repository.touchUserSkillAssessedAt(tx, dto.userSkillId, ownerUserId);
          }
        }

        return {
          replayed: false,
          attempt: {
            id: String(insertId),
            userSkillId: dto.userSkillId,
            skillCheckCode: check.code,
            skillCheckVersion: check.version,
            scorePct: graded.scorePct,
            passed: graded.passed,
            submittedAt: now().toISOString(),
          },
          userSkill: {
            id: dto.userSkillId,
            verificationStatus: nextVerificationStatus,
          },
          passingScorePct: graded.passingScorePct,
          correctCount: graded.correctCount,
          totalQuestions: graded.totalQuestions,
          reviewGuidance: [...graded.reviewGuidance],
          disclaimer: SKILL_CHECK_DISCLAIMER,
        };
      });
    },
  });
}
