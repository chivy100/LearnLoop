import { AppError } from '../../http/error-envelope.js';
import { normalizeTokenVersionDecimal } from '../identity/jwt.service.js';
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
        const [userRows] = await tx.execute(
          'SELECT id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ? LIMIT 1',
          [ownerUserId],
        );
        assertActiveUser(userRows[0], authContext.tokenVersion);

        const [skillRows] = await tx.execute(
          `SELECT us.id, us.canonical_skill_id, cs.code AS skill_code, cs.name AS skill_name,
                  us.proficiency_level, us.verification_status, us.last_assessed_at
             FROM user_skills us
             JOIN canonical_skills cs ON cs.id = us.canonical_skill_id
            WHERE us.id = ? AND us.owner_user_id = ? LIMIT 1`,
          [userSkillId, ownerUserId],
        );
        const skill = skillRows[0];
        if (!skill) throw notFound('Skill was not found');

        const check = catalogPort.findActiveBySkillCode(skill.skill_code);
        const [attemptRows] = await tx.execute(
          `SELECT id, user_skill_id, skill_check_code, skill_check_version, score_pct, passed, submitted_at
             FROM skill_check_attempts
            WHERE owner_user_id = ? AND user_skill_id = ?
            ORDER BY submitted_at DESC, id DESC LIMIT 50`,
          [ownerUserId, userSkillId],
        );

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
        const [userRows] = await tx.execute(
          'SELECT id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ? LIMIT 1 FOR SHARE',
          [ownerUserId],
        );
        assertActiveUser(userRows[0], authContext.tokenVersion);

        const [existingRows] = await tx.execute(
          `SELECT id, user_skill_id, skill_check_code, skill_check_version, score_pct, passed, submitted_at
             FROM skill_check_attempts
            WHERE owner_user_id = ? AND idempotency_key = ? LIMIT 1 FOR UPDATE`,
          [ownerUserId, idempotencyKey],
        );
        const existing = existingRows[0];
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
          const [skillStateRows] = await tx.execute(
            'SELECT id, verification_status FROM user_skills WHERE id = ? AND owner_user_id = ? LIMIT 1',
            [dto.userSkillId, ownerUserId],
          );
          return {
            replayed: true,
            attempt: mapAttempt(existing),
            userSkill: {
              id: dto.userSkillId,
              verificationStatus: skillStateRows[0]?.verification_status ?? null,
            },
            disclaimer: SKILL_CHECK_DISCLAIMER,
          };
        }

        const [skillRows] = await tx.execute(
          `SELECT us.id, us.verification_status, cs.code AS skill_code
             FROM user_skills us
             JOIN canonical_skills cs ON cs.id = us.canonical_skill_id
            WHERE us.id = ? AND us.owner_user_id = ? LIMIT 1 FOR UPDATE`,
          [dto.userSkillId, ownerUserId],
        );
        const skill = skillRows[0];
        if (!skill) throw notFound('Skill was not found');

        if (check.canonicalSkillCode !== String(skill.skill_code ?? '').trim().toLowerCase()) {
          throw new AppError({
            statusCode: 422,
            code: 'VALIDATION_ERROR',
            message: 'Selected skill check does not match the specified user skill',
          });
        }

        const graded = catalogPort.gradeAttempt(check, dto.answers);
        const [insertResult] = await tx.execute(
          `INSERT INTO skill_check_attempts
            (owner_user_id, user_skill_id, skill_check_code, skill_check_version, idempotency_key, score_pct, passed, submitted_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(3))`,
          [
            ownerUserId,
            dto.userSkillId,
            check.code,
            check.version,
            idempotencyKey,
            graded.scorePct,
            graded.passed ? 1 : 0,
          ],
        );

        let nextVerificationStatus = skill.verification_status;
        if (graded.passed) {
          if (skill.verification_status === 'self_reported') {
            nextVerificationStatus = 'assessed';
            await tx.execute(
              `UPDATE user_skills
                  SET verification_status = 'assessed', last_assessed_at = UTC_TIMESTAMP(3), updated_at = UTC_TIMESTAMP(3)
                WHERE id = ? AND owner_user_id = ?`,
              [dto.userSkillId, ownerUserId],
            );
          } else {
            await tx.execute(
              `UPDATE user_skills
                  SET last_assessed_at = UTC_TIMESTAMP(3), updated_at = UTC_TIMESTAMP(3)
                WHERE id = ? AND owner_user_id = ?`,
              [dto.userSkillId, ownerUserId],
            );
          }
        }

        return {
          replayed: false,
          attempt: {
            id: String(insertResult.insertId),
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
