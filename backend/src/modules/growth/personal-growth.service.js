import { parseListQuery } from '../../shared/list-query.js';
import { AppError } from '../../shared/errors/app-error.js';
import { normalizeTokenVersionDecimal } from '../identity/jwt.service.js';
import { isFutureCalendarDate, isPastCalendarDate, isValidCalendarDateString } from '../../shared/date-helpers.js';
import { isInternalHost } from '../../shared/public-url.js';
import { createGrowthRepository } from './growth.repository.js';
import { createNotificationWriter } from '../notifications/notification.writer.js';
import {
  parseCareerGoalCreateBody, parseCareerGoalPatchBody, parseJournalBody, parseJournalPatchBody,
  parseProfilePatchBody, parseRoadmapBody, parseRoadmapPatchBody, parseRoadmapItemBody, parseRoadmapItemPatchBody, parseReorderBody,
  parseConsentGrantBody, parseSkillCreateBody, parseSkillPatchBody,
  parseEvidencePatchBody, parseGapAiExplainBody,
  parseEvidenceShareBody, parseEvidenceReviewDecisionBody,
} from './growth.schemas.js';
import { hasInternalOrgRole } from '../trust-governance/permission-policy.js';
import { buildDeterministicGap } from './gap-analysis.js';
import { loadMarketDemand } from './market-demand.js';
import {
  buildCursorPage,
  decodeCursor,
  isNonEmptySortString,
  isNonNegativeInt,
  isPositiveIdString,
  isTimestampCursorValue,
  normalizeServicePagination,
  toCursorTimestamp,
} from './growth.pagination.js';

function unauthorized() { return new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication is required' }); }
function notFound() { return new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Growth resource was not found' }); }
function forbidden() { return new AppError({ statusCode: 403, code: 'FORBIDDEN', message: 'This growth resource is not available in the current scope' }); }
function conflict(message = 'The growth resource has changed') { return new AppError({ statusCode: 409, code: 'CONFLICT', message }); }
function positiveId(value) {
  if (typeof value !== 'string' || !/^[1-9]\d{0,19}$/u.test(value)) throw notFound();
  return value;
}
function requireOwner(authContext) {
  if (!Number.isSafeInteger(authContext?.userId) || authContext.userId < 1) throw unauthorized();
  return authContext.userId;
}
function dateOrNull(value) {
  if (value === undefined || value === null) return null;
  if (!isValidCalendarDateString(value)) throw new AppError({ statusCode: 422, code: 'INVALID_CALENDAR_DATE', message: 'A real calendar date is required' });
  return value;
}
function invalidValue(code, field, message) {
  return new AppError({ statusCode: 422, code, message, details: [{ field, issue: code, message }] });
}
// Only a value the person is changing now is judged, so records made before the rule can still be edited.
function assertNotPast(value, current, field, at) {
  if (value && value !== current && isPastCalendarDate(value, at)) throw invalidValue('DATE_IN_PAST', field, 'Choose today or a later date');
}
const ARCHIVED_SKILL = 'Restore this archived skill before changing it';
function mapGoal(row) {
  return { id: String(row.id), canonicalRoleId: String(row.canonical_role_id), roleCode: row.role_code, roleName: row.role_name, currentLevel: row.current_level, targetDate: row.target_date, weeklyTimeBudget: row.weekly_time_budget_hours === null ? null : Number(row.weekly_time_budget_hours), isPrimary: Boolean(row.is_primary), status: row.status, createdAt: row.created_at, updatedAt: row.updated_at };
}
function mapRoadmapItem(row) {
  return { id: String(row.id), canonicalSkillId: row.canonical_skill_id === null ? null : String(row.canonical_skill_id), skillName: row.skill_name ?? null, title: row.title, displayOrder: Number(row.item_order), priority: row.priority, dueDate: row.due_date, status: row.status, createdAt: row.created_at, updatedAt: row.updated_at };
}
function mapRoadmap(row) {
  return { id: String(row.id), careerGoalId: row.career_goal_id === null ? null : String(row.career_goal_id), title: row.title, createdAt: row.created_at, updatedAt: row.updated_at };
}
function mapJournal(row) {
  return { id: String(row.id), title: row.title, body: row.body, isPrivate: Boolean(row.is_private), isShared: Boolean(row.is_shared), createdAt: row.created_at, updatedAt: row.updated_at };
}

const SKILL_LIST = Object.freeze({ search: ['skill_name', 'skill_code'], sorts: { name: 'skill_name', level: 'proficiency_level', createdAt: 'created_at' }, filters: { proficiencyLevel: 'proficiency_level', verificationStatus: 'verification_status', archived: 'archive_state' }, defaultSort: 'name', defaultOrder: 'asc', tiebreak: 'id', ownsPaging: false });
const REVIEW_LIST = Object.freeze({ search: ['title', 'skill_name', 'owner_display_name'], sorts: { createdAt: 'created_at', title: 'title' }, defaultSort: 'createdAt', defaultOrder: 'asc', tiebreak: 'evidence_id', ownsPaging: false });
const GOAL_LIST = Object.freeze({ search: ['role_name', 'role_code'], sorts: { updatedAt: 'updated_at', targetDate: 'target_date', role: 'role_name' }, filters: { status: 'status' }, defaultSort: 'updatedAt', defaultOrder: 'desc', tiebreak: 'id', ownsPaging: false });
const ROADMAP_LIST = Object.freeze({ search: ['title'], sorts: { updatedAt: 'updated_at', createdAt: 'created_at', title: 'title' }, defaultSort: 'updatedAt', defaultOrder: 'desc', tiebreak: 'id', ownsPaging: false });
const SHARED_JOURNAL_LIST = Object.freeze({ search: ['title', 'owner_display_name'], sorts: { sharedAt: 'granted_at', title: 'title' }, defaultSort: 'sharedAt', defaultOrder: 'desc', tiebreak: 'consent_id', ownsPaging: false });
const JOURNAL_LIST = Object.freeze({ search: ['title', 'body'], sorts: { createdAt: 'created_at', updatedAt: 'updated_at', title: 'title' }, defaultSort: 'createdAt', defaultOrder: 'desc', tiebreak: 'id', ownsPaging: false });

export function createPersonalGrowthService({
  dbGateway,
  coordinator = null,
  auditWriter = null,
  aiUc03Enabled = false,
  aiGapExplainer = null,
  repository = createGrowthRepository(),
  notifier = createNotificationWriter(),
  now = () => new Date(),
} = {}) {
  if (typeof dbGateway?.withTransaction !== 'function') throw new Error('Personal Growth service requires a transactional DbGateway');

  function requireCoordinator() {
    if (!coordinator || typeof coordinator.runAuthorizedTransaction !== 'function') {
      throw new AppError({
        statusCode: 500,
        code: 'INTERNAL_ERROR',
        message: 'Authorization transaction coordinator is required for organization-scoped evidence operations',
      });
    }
    return coordinator;
  }

  function toOrgScope({ organization, user, membership, roles, organizationPublicId }) {
    return {
      user: user
        ? {
            id: user.id,
            status: user.status,
            tokenVersion: normalizeTokenVersionDecimal(user.token_version),
          }
        : null,
      orgScope: {
        requestedOrgId: organization?.id ?? null,
        organization: organization ? { id: organization.id, status: organization.status } : null,
        membership: membership
          ? {
              id: membership.id,
              organizationId: membership.organization_id,
              userId: membership.user_id,
              status: membership.status,
              permissionVersion: normalizeTokenVersionDecimal(membership.permission_version),
              roles,
            }
          : null,
        organizationPublicId,
      },
    };
  }

  async function loadOrgActorContext(tx, { actorUserId, organizationPublicId }) {
    const organization = await repository.findOrganizationByPublicId(tx, organizationPublicId);
    const user = await repository.findUserAuthById(tx, actorUserId);
    if (!organization || !user) {
      return toOrgScope({ organization, user, membership: null, roles: [], organizationPublicId });
    }
    const membership = await repository.findOrgMembership(tx, organization.id, actorUserId);
    const roles = membership ? await repository.findActiveMembershipRoles(tx, membership.id) : [];
    return toOrgScope({ organization, user, membership, roles, organizationPublicId });
  }

  async function lockOrgActorContext(tx, { actorUserId, organizationPublicId, initialContext }) {
    const organizationId = initialContext?.orgScope?.requestedOrgId;
    const organization = organizationId !== undefined && organizationId !== null
      ? await repository.lockOrganizationByIdAndPublicId(tx, organizationId, organizationPublicId)
      : null;
    const user = await repository.lockUserAuthByIdForShare(tx, actorUserId);
    if (!organization || !user) {
      return toOrgScope({ organization, user, membership: null, roles: [], organizationPublicId });
    }
    const initialMembershipId = initialContext?.orgScope?.membership?.id;
    let membership = null;
    let roles = [];
    if (initialMembershipId !== undefined && initialMembershipId !== null) {
      membership = await repository.lockOrgMembershipForShare(tx, initialMembershipId, organization.id, actorUserId);
      if (membership) {
        roles = await repository.findActiveMembershipRoles(tx, membership.id, { lock: true });
      }
    }
    return toOrgScope({ organization, user, membership, roles, organizationPublicId });
  }

  async function lockOwner(tx, authContext) {
    const ownerUserId = requireOwner(authContext);
    const user = await repository.lockUserAuthByIdForUpdate(tx, ownerUserId);
    if (!user || user.status !== 'active') throw forbidden();
    if (
      authContext.tokenVersion !== undefined &&
      normalizeTokenVersionDecimal(user.token_version) !== normalizeTokenVersionDecimal(authContext.tokenVersion)
    ) {
      throw new AppError({ statusCode: 401, code: 'TOKEN_VERSION_STALE', message: 'Session token version is stale' });
    }
  }

  async function recordGrowthAudit(tx, input) {
    if (!auditWriter || typeof auditWriter.record !== 'function') throw new AppError({ statusCode: 500, code: 'INTERNAL_ERROR', message: 'Growth audit writer is unavailable' });
    await auditWriter.record({ tx, ...input });
  }

  // The reviewers of a learner's classes; the notice does not say whose evidence it is.
  async function notifyReviewers(tx, { organizationId, membershipId, ownerUserId }) {
    const reviewers = await repository.listAssignedReviewerIds(tx, { organizationId, ownerUserId, ownerMembershipId: membershipId });
    await notifier.notify(tx, { event: 'EVIDENCE_WAITING', to: reviewers, actorUserId: ownerUserId, organizationId, subjectRef: `org:${organizationId}` });
  }

  async function stopSharing(tx, { ownerUserId, userSkillId, evidenceId = null, requestId }) {
    for (const share of await repository.listActiveSharesForOwnerScope(tx, { ownerUserId, userSkillId, evidenceId })) {
      await repository.revokeShareById(tx, { shareId: share.id, ownerUserId });
      if (!await repository.hasAnyActiveShareForEvidence(tx, share.skill_evidence_id)) {
        await repository.settleUnsharedEvidence(tx, { evidenceId: share.skill_evidence_id, ownerUserId });
      }
      await recordGrowthAudit(tx, {
        requestId, actorUserId: ownerUserId, organizationId: share.organization_id, actionCode: 'GROWTH_EVIDENCE_SHARE_REVOKED',
        targetType: 'skill_evidence', targetRef: String(share.skill_evidence_id), outcome: 'success', reasonText: 'Owner archived shared evidence.',
      });
    }
  }

  async function assertNonEmployerOwner(tx, userId) {
    const roles = await repository.findActiveUserRoleCodes(tx, userId);
    if (roles.includes('employer') && !hasInternalOrgRole(roles)) throw forbidden();
  }

  return Object.freeze({
    async getPublicProfile({ authContext, publicUserRef }) {
      const viewerUserId = requireOwner(authContext);
      if (typeof publicUserRef !== 'string' || !/^[\x21-\x7e]{1,64}$/u.test(publicUserRef)) throw notFound();
      return dbGateway.withTransaction(async (tx) => {
        const target = await repository.findPublicProfileTarget(tx, publicUserRef, viewerUserId);
        if (!target) throw notFound();
        const profile = await repository.findPublicLearnerProfile(tx, target.id);
        return {
          displayName: target.display_name,
          ...(profile?.headline_visibility === 'public_in_community' && profile.headline ? { headline: profile.headline } : {}),
          ...(profile?.bio_visibility === 'public_in_community' && profile.bio ? { bio: profile.bio } : {}),
        };
      });
    },
    async getProfile({ authContext }) {
      const ownerUserId = requireOwner(authContext);
      return dbGateway.withTransaction(async (tx) => {
        const row = await repository.findLearnerProfile(tx, ownerUserId);
        return row ? { headline: row.headline, bio: row.bio, headlineVisibility: row.headline_visibility, bioVisibility: row.bio_visibility, updatedAt: row.updated_at } : { headline: null, bio: null, headlineVisibility: 'private', bioVisibility: 'private', updatedAt: null };
      });
    },
    async patchProfile({ authContext, payload }) {
      const ownerUserId = requireOwner(authContext);
      const dto = parseProfilePatchBody(payload);
      return dbGateway.withTransaction(async (tx) => {
        await lockOwner(tx, authContext);
        const existing = await repository.lockLearnerProfileId(tx, ownerUserId);
        if (!existing) await repository.insertEmptyLearnerProfile(tx, ownerUserId);
        await repository.updateLearnerProfile(tx, ownerUserId, dto);
        const row = await repository.findUpdatedLearnerProfile(tx, ownerUserId);
        return { headline: row.headline, bio: row.bio, headlineVisibility: row.headline_visibility, bioVisibility: row.bio_visibility, updatedAt: row.updated_at };
      });
    },
    async listSkills({ query = undefined, authContext, pagination = null, paginated = false }) {
      const ownerUserId = requireOwner(authContext);
      const { limit, cursor } = normalizeServicePagination(pagination);
      const list = parseListQuery(query, SKILL_LIST);
      const decoded = decodeCursor(cursor, (tuple) => tuple.length === 2 && isNonEmptySortString(tuple[0], 160) && isPositiveIdString(tuple[1]));
      return dbGateway.withTransaction(async (tx) => {
        const toItem = (row) => ({ id: String(row.id), canonicalSkillId: String(row.canonical_skill_id), skillCode: row.skill_code, skillName: row.skill_name, skillStatus: row.skill_status, proficiencyLevel: row.proficiency_level, verificationStatus: row.verification_status, lastAssessedAt: row.last_assessed_at, lastVerifiedAt: row.last_verified_at, verifiedLevel: row.verified_level ?? null, verifiedOrganizationName: row.verified_organization_name ?? null, archivedAt: row.archived_at ?? null, createdAt: row.created_at, updatedAt: row.updated_at });
        const found = await repository.listSkills(tx, { ownerUserId, decoded, limit, list });
        if (list) return { items: found.rows.map(toItem), pagination: found.pagination };
        const page = buildCursorPage(found.rows.map(toItem), limit, (item) => [item.skillName, item.id]);
        return paginated ? page : page.items;
      });
    },
    async listSkillEvidence({ authContext, skillId: rawSkillId, pagination = null, paginated = false }) {
      const ownerUserId = requireOwner(authContext);
      const skillId = positiveId(rawSkillId);
      const { limit, cursor } = normalizeServicePagination(pagination);
      const decoded = decodeCursor(cursor, (tuple) => tuple.length === 2 && isTimestampCursorValue(tuple[0]) && isPositiveIdString(tuple[1]));
      return dbGateway.withTransaction(async (tx) => {
        const skill = await repository.findOwnedUserSkillId(tx, skillId, ownerUserId);
        if (!skill) throw notFound();
        const rows = await repository.listSkillEvidenceRows(tx, { skillId, ownerUserId, decoded, limit });
        const pageRows = rows.length > limit ? rows.slice(0, limit) : rows;
        const sharesByEvidence = new Map();
        const latestReviewByEvidence = new Map();
        if (pageRows.length) {
          const ids = pageRows.map((row) => String(row.id));
          const shares = await repository.listActiveSharesForEvidenceIds(tx, ownerUserId, ids);
          for (const share of shares) {
            const key = String(share.skill_evidence_id);
            const current = sharesByEvidence.get(key) ?? [];
            current.push(share.public_id);
            sharesByEvidence.set(key, current);
          }
          const reviews = await repository.listReviewsForEvidenceIds(tx, ownerUserId, ids);
          for (const review of reviews) {
            const key = String(review.skill_evidence_id);
            if (!latestReviewByEvidence.has(key)) latestReviewByEvidence.set(key, review);
          }
        }
        const mapped = rows.map((row) => {
          const review = latestReviewByEvidence.get(String(row.id));
          const latestReview = review
            && ['approved', 'needs_revision', 'rejected'].includes(row.review_status)
            && review.assessment_outcome === row.review_status
            ? {
                outcome: review.assessment_outcome,
                comment: review.reviewer_comment ?? null,
                reviewedAt: review.reviewed_at,
              }
            : null;
          return {
            id: String(row.id),
            title: row.title,
            evidenceType: row.evidence_type,
            description: row.description,
            evidenceUrl: row.evidence_url,
            completedOn: row.completed_on,
            visibility: row.visibility,
            sharedOrganizationPublicIds: sharesByEvidence.get(String(row.id)) ?? [],
            reviewStatus: row.review_status,
            archivedAt: row.withdrawn_at ?? null,
            latestReview,
            createdAt: row.created_at,
            updatedAt: row.updated_at,
          };
        });
        const page = buildCursorPage(mapped, limit, (item) => [toCursorTimestamp(item.updatedAt), item.id]);
        return paginated ? page : page.items;
      });
    },
    async getGapAnalysis({ authContext, goalId: rawGoalId = null }) {
      const ownerUserId = requireOwner(authContext);
      const goalId = rawGoalId === null ? null : positiveId(rawGoalId);
      return dbGateway.withTransaction(async (tx) => {
        await assertNonEmployerOwner(tx, ownerUserId);
        const goal = await repository.findGapGoal(tx, ownerUserId, goalId);
        if (!goal) return { goal: null, items: [], formula: 'No primary active career goal is selected.', limitations: ['Set an active primary career goal to compare skills.'] };
        const required = await repository.listRoleSkillRequirements(tx, goal.canonical_role_id);
        const owned = await repository.listOwnerSkillsForGap(tx, ownerUserId);
        const result = buildDeterministicGap({ requirements: required, userSkills: owned });
        const market = await loadMarketDemand(tx, { roleId: goal.canonical_role_id, requirements: required, userSkills: owned }, { repository });
        return { goal: { id: String(goal.id), roleCode: goal.role_code, roleName: goal.role_name }, ...result, market };
      });
    },
    async explainGapWithAi({ authContext, payload = {} }) {
      const ownerUserId = requireOwner(authContext);
      const dto = parseGapAiExplainBody(payload ?? {});
      await dbGateway.withTransaction(async (tx) => {
        await assertNonEmployerOwner(tx, ownerUserId);
      });
      if (aiUc03Enabled !== true) {
        throw new AppError({
          statusCode: 403,
          code: 'FEATURE_DISABLED',
          message: 'AI gap explanation is disabled in LearnLoop V1; use deterministic gap analysis instead.',
        });
      }
      const gap = await this.getGapAnalysis({ authContext, goalId: dto.goalId ?? null });
      if (typeof aiGapExplainer !== 'function') {
        return {
          ...gap,
          aiExplanation: null,
          fallbackNotice: 'AI explanation is unavailable; showing deterministic gap analysis.',
        };
      }
      try {
        const aiExplanation = await aiGapExplainer({ gap });
        return { ...gap, aiExplanation, fallbackNotice: null };
      } catch {
        return {
          ...gap,
          aiExplanation: null,
          fallbackNotice: 'AI explanation is unavailable; showing deterministic gap analysis.',
        };
      }
    },
    async updateEvidence({ authContext, userSkillId: rawSkillId, evidenceId: rawId, payload, requestId = null }) {
      const ownerUserId = requireOwner(authContext);
      const userSkillId = positiveId(rawSkillId);
      const evidenceId = positiveId(rawId);
      const dto = parseEvidencePatchBody(payload);
      return dbGateway.withTransaction(async (tx) => {
        await lockOwner(tx, authContext);
        const skill = await repository.lockUserSkill(tx, userSkillId, ownerUserId);
        const current = await repository.lockEvidenceForUpdate(tx, { evidenceId, userSkillId, ownerUserId });
        if (!skill || !current || current.redaction_state !== 'active') throw notFound();
        if (skill.archived_at) throw conflict(ARCHIVED_SKILL);
        if (dto.archived !== undefined) {
          if (dto.archived) await stopSharing(tx, { ownerUserId, userSkillId, evidenceId, requestId });
          await repository.setEvidenceArchived(tx, { evidenceId, ownerUserId, archived: dto.archived });
        } else {
          if (current.status !== 'active') throw notFound();
          if (!['unreviewed', 'needs_revision'].includes(current.review_status)) {
            throw conflict('Only unreviewed or needs-revision evidence can be edited');
          }
          if (dto.evidenceUrl !== undefined && dto.evidenceUrl !== current.evidence_url && isInternalHost(new URL(dto.evidenceUrl).hostname)) {
            throw invalidValue('INTERNAL_URL', 'evidenceUrl', 'Links to a local or internal address are not supported');
          }
          if (dto.completedOn && dto.completedOn !== current.completed_on && isFutureCalendarDate(dto.completedOn, now())) {
            throw invalidValue('DATE_IN_FUTURE', 'completedOn', 'The completion date cannot be in the future');
          }
          await repository.updateEvidenceFields(tx, { evidenceId, userSkillId, ownerUserId, dto });
        }
        const row = await repository.findEvidenceAfterUpdate(tx, { evidenceId, userSkillId, ownerUserId });
        const duplicate = dto.evidenceUrl !== undefined && dto.evidenceUrl !== current.evidence_url
          && await repository.hasOtherEvidenceWithUrl(tx, { ownerUserId, evidenceUrl: dto.evidenceUrl, evidenceId });
        return {
          warnings: duplicate ? ['DUPLICATE_EVIDENCE_LINK'] : [],
          id: String(row.id),
          userSkillId: String(row.user_skill_id),
          title: row.title,
          evidenceType: row.evidence_type,
          description: row.description,
          evidenceUrl: row.evidence_url,
          completedOn: row.completed_on,
          visibility: row.visibility,
          reviewStatus: row.review_status,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        };
      });
    },
    async deleteEvidence({ authContext, userSkillId: rawSkillId, evidenceId: rawId }) {
      const ownerUserId = requireOwner(authContext);
      const userSkillId = positiveId(rawSkillId);
      const evidenceId = positiveId(rawId);
      return dbGateway.withTransaction(async (tx) => {
        await lockOwner(tx, authContext);
        const current = await repository.lockEvidenceStateForDelete(tx, { evidenceId, userSkillId, ownerUserId });
        if (!current || current.status !== 'active' || current.redaction_state !== 'active') throw notFound();
        if (await repository.hasEvidenceReview(tx, evidenceId)) {
          throw conflict('Reviewed evidence cannot be deleted; archive it to keep its review history');
        }
        await repository.deleteEvidence(tx, { evidenceId, userSkillId, ownerUserId });
        return { id: evidenceId, userSkillId, deleted: true };
      });
    },
    async createSkill({ authContext, payload }) {
      const ownerUserId = requireOwner(authContext); const dto = parseSkillCreateBody(payload);
      return dbGateway.withTransaction(async (tx) => {
        await lockOwner(tx, authContext);
        const skill = await repository.findActiveCanonicalSkill(tx, dto.canonicalSkillId);
        if (!skill) throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'Choose an active canonical skill' });
        const existing = await repository.lockExistingUserSkill(tx, ownerUserId, dto.canonicalSkillId);
        if (existing?.archived_at) throw conflict('This skill is in your archived skills; restore it instead');
        if (existing) throw conflict('This skill is already in your profile');
        const insertId = await repository.insertUserSkill(tx, { ownerUserId, canonicalSkillId: dto.canonicalSkillId, proficiencyLevel: dto.proficiencyLevel ?? 'beginner' });
        return { id: String(insertId), canonicalSkillId: String(skill.id), skillCode: skill.code, skillName: skill.name, proficiencyLevel: dto.proficiencyLevel ?? 'beginner', verificationStatus: 'self_reported' };
      });
    },
    async patchSkill({ authContext, skillId: rawId, payload, requestId = null }) {
      const ownerUserId = requireOwner(authContext); const skillId = positiveId(rawId); const dto = parseSkillPatchBody(payload);
      return dbGateway.withTransaction(async (tx) => {
        await lockOwner(tx, authContext);
        const skill = await repository.lockUserSkill(tx, skillId, ownerUserId);
        if (!skill) throw notFound();
        if (dto.archived !== undefined) {
          if (dto.archived) await stopSharing(tx, { ownerUserId, userSkillId: skillId, requestId });
          await repository.setUserSkillArchived(tx, { skillId, ownerUserId, archived: dto.archived });
        } else {
          if (skill.archived_at) throw conflict(ARCHIVED_SKILL);
          await repository.updateUserSkillProficiency(tx, { skillId, ownerUserId, proficiencyLevel: dto.proficiencyLevel });
        }
        const row = await repository.findUserSkillWithCanonical(tx, skillId, ownerUserId);
        return { id: String(row.id), canonicalSkillId: String(row.canonical_skill_id), skillCode: row.skill_code, skillName: row.skill_name, proficiencyLevel: row.proficiency_level, verificationStatus: row.verification_status, archived: dto.archived ?? Boolean(skill.archived_at) };
      });
    },
    async deleteSkill({ authContext, skillId: rawId }) {
      const ownerUserId = requireOwner(authContext); const skillId = positiveId(rawId);
      return dbGateway.withTransaction(async (tx) => {
        await lockOwner(tx, authContext);
        if (await repository.hasSkillEvidenceForSkill(tx, skillId, ownerUserId)) throw conflict('This skill has evidence; archive it instead of deleting it');
        if (await repository.hasSkillCheckAttemptsForSkill(tx, skillId, ownerUserId)) throw conflict('This skill has self-assessment history; archive it instead of deleting it');
        let affectedRows;
        try {
          affectedRows = await repository.deleteUserSkill(tx, skillId, ownerUserId);
        } catch (error) {
          if (error?.errno === 1451 || error?.code === 'ER_ROW_IS_REFERENCED_2') {
            throw conflict('This skill is referenced by existing records and cannot be deleted');
          }
          throw error;
        }
        if (!affectedRows) throw notFound(); return { id: skillId, deleted: true };
      });
    },
    async shareEvidence({ authContext, userSkillId: rawSkillId, evidenceId: rawId, payload, requestId = null }) {
      const ownerUserId = requireOwner(authContext); const evidenceId = positiveId(rawId); const dto = parseEvidenceShareBody(payload);
      const userSkillId = positiveId(rawSkillId);
      return requireCoordinator().runAuthorizedTransaction({
        loadContext: (tx) => loadOrgActorContext(tx, { actorUserId: ownerUserId, organizationPublicId: dto.orgId }),
        lockAuthorizedResources: ({ tx, liveContext }) => lockOrgActorContext(tx, { actorUserId: ownerUserId, organizationPublicId: dto.orgId, initialContext: liveContext }),
        authzCriteria: { expectedTokenVersion: authContext.tokenVersion, isMutation: true },
        action: async ({ tx, liveContext }) => {
          const organizationId = liveContext.orgScope.organization.id;
          const membershipId = liveContext.orgScope.membership.id;
          const evidence = await repository.lockEvidenceForShare(tx, { evidenceId, userSkillId, ownerUserId });
          if (!evidence || evidence.status !== 'active' || evidence.redaction_state !== 'active') throw notFound();
          if ((await repository.findOwnedUserSkillId(tx, userSkillId, ownerUserId))?.archived_at) throw conflict(ARCHIVED_SKILL);
          if (!['unreviewed', 'needs_revision', 'pending_review'].includes(evidence.review_status)) throw conflict('This evidence cannot be resubmitted for review');
          const activeShare = await repository.lockActiveEvidenceShare(tx, { evidenceId, organizationId });
          if (activeShare) {
            if (evidence.review_status === 'needs_revision') {
              await repository.resubmitEvidenceForReview(tx, { evidenceId, ownerUserId });
              await notifyReviewers(tx, { organizationId, membershipId, ownerUserId });
              return { evidenceId, shareId: String(activeShare.id), organizationPublicId: dto.orgId, reviewStatus: 'pending_review', visibility: 'shared_scoped', resubmitted: true };
            }
            throw conflict('This evidence is already shared with the organization');
          }
          const shareId = await repository.insertEvidenceShare(tx, { evidenceId, ownerUserId, membershipId, organizationId });
          await repository.markEvidencePendingReview(tx, { evidenceId, ownerUserId });
          await notifyReviewers(tx, { organizationId, membershipId, ownerUserId });
          return { evidenceId, shareId: String(shareId), organizationPublicId: dto.orgId, reviewStatus: 'pending_review', visibility: 'shared_scoped', resubmitted: evidence.review_status === 'needs_revision' };
        },
        auditEvent: { requestId, actionCode: 'GROWTH_EVIDENCE_SHARED', targetType: 'skill_evidence', targetRef: evidenceId, outcome: 'success', reasonText: 'Owner shared or resubmitted evidence for assigned organizational review.' },
        retrySafe: false,
      });
    },
    async revokeEvidenceShare({ authContext, userSkillId: rawSkillId, evidenceId: rawId, payload, requestId = null }) {
      const ownerUserId = requireOwner(authContext); const evidenceId = positiveId(rawId); const userSkillId = positiveId(rawSkillId); const dto = parseEvidenceShareBody(payload);
      return requireCoordinator().runAuthorizedTransaction({
        loadContext: (tx) => loadOrgActorContext(tx, { actorUserId: ownerUserId, organizationPublicId: dto.orgId }),
        lockAuthorizedResources: ({ tx, liveContext }) => lockOrgActorContext(tx, { actorUserId: ownerUserId, organizationPublicId: dto.orgId, initialContext: liveContext }),
        authzCriteria: { expectedTokenVersion: authContext.tokenVersion, isMutation: true },
        action: async ({ tx, liveContext }) => {
          const organizationId = liveContext.orgScope.organization.id;
          const share = await repository.lockActiveShareForRevoke(tx, { userSkillId, ownerUserId, evidenceId, organizationId });
          if (!share) throw notFound();
          await repository.revokeShareById(tx, { shareId: share.id, ownerUserId });
          const hasActiveShare = await repository.hasAnyActiveShareForEvidence(tx, evidenceId);
          let nextReviewStatus = share.review_status;
          if (!hasActiveShare) {
            if (share.review_status === 'pending_review') {
              const priorOutcome = await repository.findLatestReviewOutcomeForShare(tx, evidenceId);
              nextReviewStatus = priorOutcome ?? 'unreviewed';
              await repository.setEvidenceVisibilityAndReviewStatus(tx, { evidenceId, ownerUserId, reviewStatus: nextReviewStatus });
            } else {
              await repository.setEvidenceVisibilityPrivate(tx, { evidenceId, ownerUserId });
            }
          }
          return { evidenceId, organizationPublicId: dto.orgId, visibility: hasActiveShare ? 'shared_scoped' : 'private', ...(nextReviewStatus !== undefined ? { reviewStatus: nextReviewStatus } : {}) };
        },
        auditEvent: { requestId, actionCode: 'GROWTH_EVIDENCE_SHARE_REVOKED', targetType: 'skill_evidence', targetRef: evidenceId, outcome: 'success', reasonText: 'Owner revoked organization-scoped evidence sharing.' },
        retrySafe: false,
      });
    },
    async listEvidenceReviewQueue({ query = undefined, authContext, organizationPublicId, pagination = null, paginated = false }) {
      const reviewerUserId = requireOwner(authContext);
      const { limit, cursor } = normalizeServicePagination(pagination);
      const list = parseListQuery(query, REVIEW_LIST);
      const decoded = decodeCursor(cursor, (tuple) => tuple.length === 2 && isTimestampCursorValue(tuple[0]) && isPositiveIdString(tuple[1]));
      return requireCoordinator().runAuthorizedTransaction({
        loadContext: (tx) => loadOrgActorContext(tx, { actorUserId: reviewerUserId, organizationPublicId }),
        lockAuthorizedResources: ({ tx, liveContext }) => lockOrgActorContext(tx, { actorUserId: reviewerUserId, organizationPublicId, initialContext: liveContext }),
        authzCriteria: { expectedTokenVersion: authContext.tokenVersion, requiredOrgRoles: ['instructor', 'mentor'], isMutation: false },
        action: async ({ tx, liveContext }) => {
          const organizationId = liveContext.orgScope.organization.id;
          const reviewerMembershipId = liveContext.orgScope.membership.id;
          const toItem = (row) => ({ evidenceId: String(row.evidence_id), userSkillId: String(row.user_skill_id), title: row.title, evidenceType: row.evidence_type, description: row.description, evidenceUrl: row.evidence_url, completedOn: row.completed_on, reviewStatus: row.review_status, createdAt: row.created_at, skill: { name: row.skill_name, proficiencyLevel: row.proficiency_level, verificationStatus: row.verification_status }, owner: { publicId: row.owner_public_id, displayName: row.owner_display_name } });
          const found = await repository.listEvidenceReviewQueue(tx, { organizationId, reviewerUserId, reviewerMembershipId, decoded, limit, list });
          if (list) return { items: found.rows.map(toItem), pagination: found.pagination };
          const page = buildCursorPage(found.rows.map(toItem), limit, (item) => [toCursorTimestamp(item.createdAt), item.evidenceId]);
          return paginated ? page : page.items;
        },
        auditEvent: null,
        retrySafe: false,
      });
    },
    async decideEvidenceReview({ authContext, organizationPublicId, evidenceId: rawId, payload, requestId = null }) {
      const reviewerUserId = requireOwner(authContext); const evidenceId = positiveId(rawId); const dto = parseEvidenceReviewDecisionBody(payload);
      return requireCoordinator().runAuthorizedTransaction({
        loadContext: (tx) => loadOrgActorContext(tx, { actorUserId: reviewerUserId, organizationPublicId }),
        lockAuthorizedResources: ({ tx, liveContext }) => lockOrgActorContext(tx, { actorUserId: reviewerUserId, organizationPublicId, initialContext: liveContext }),
        authzCriteria: { expectedTokenVersion: authContext.tokenVersion, requiredOrgRoles: ['instructor', 'mentor'], isMutation: true },
        action: async ({ tx, liveContext }) => {
          const organizationId = liveContext.orgScope.organization.id;
          const evidence = await repository.lockEvidenceForReviewDecision(tx, { evidenceId, organizationId });
          if (!evidence) throw notFound();
          if (String(evidence.owner_user_id) === String(reviewerUserId)) throw new AppError({ statusCode: 403, code: 'SELF_VERIFY_FORBIDDEN', message: 'Evidence owners cannot review their own evidence' });
          if (evidence.review_status !== 'pending_review') throw conflict('Evidence is not awaiting review');
          if (dto.reviewedLevel && dto.reviewedLevel !== evidence.proficiency_level) throw conflict('The learner changed the skill level; reload before deciding');
          if (!await repository.hasReviewerAssignment(tx, { organizationId, reviewerUserId, ownerUserId: evidence.owner_user_id, ownerMembershipId: evidence.org_membership_id, lock: true })) throw forbidden();
          await repository.insertEvidenceReview(tx, {
            evidenceId,
            userSkillId: evidence.user_skill_id,
            ownerUserId: evidence.owner_user_id,
            reviewerUserId,
            organizationId,
            evidenceUrlSnapshot: evidence.evidence_url,
            outcome: dto.outcome,
            notes: dto.notes ?? null,
          });
          await repository.updateEvidenceReviewStatus(tx, { evidenceId, outcome: dto.outcome });
          if (dto.outcome === 'approved') await repository.markUserSkillVerified(tx, { userSkillId: evidence.user_skill_id, ownerUserId: evidence.owner_user_id, organizationId, reviewerUserId });
          await notifier.notify(tx, { event: 'EVIDENCE_REVIEWED', to: evidence.owner_user_id, actorUserId: reviewerUserId, organizationId, subjectRef: evidenceId, params: { outcome: dto.outcome } });
          return { evidenceId, outcome: dto.outcome, reviewStatus: dto.outcome, verificationStatus: dto.outcome === 'approved' ? 'verified' : evidence.verification_status };
        },
        auditEvent: { requestId, actionCode: `GROWTH_EVIDENCE_${dto.outcome.toUpperCase()}`, targetType: 'skill_evidence', targetRef: evidenceId, outcome: 'success', reasonText: 'Authorized reviewer recorded an evidence review decision.' },
        retrySafe: false,
      });
    },
    async listGoals({ query = undefined, authContext, pagination = null, paginated = false }) {
      const ownerUserId = requireOwner(authContext);
      const { limit, cursor } = normalizeServicePagination(pagination);
      const list = parseListQuery(query, GOAL_LIST);
      const decoded = decodeCursor(cursor, (tuple) => tuple.length === 3 && (tuple[0] === 0 || tuple[0] === 1) && isTimestampCursorValue(tuple[1]) && isPositiveIdString(tuple[2]));
      return dbGateway.withTransaction(async (tx) => {
        const found = await repository.listGoals(tx, { ownerUserId, decoded, limit, list });
        if (list) return { items: found.rows.map(mapGoal), pagination: found.pagination };
        const page = buildCursorPage(found.rows.map(mapGoal), limit, (item) => [item.isPrimary ? 1 : 0, toCursorTimestamp(item.updatedAt), item.id]);
        return paginated ? page : page.items;
      });
    },
    async createGoal({ authContext, payload }) {
      const ownerUserId = requireOwner(authContext);
      const dto = parseCareerGoalCreateBody(payload);
      const targetDate = dateOrNull(dto.targetDate);
      assertNotPast(targetDate, null, 'targetDate', now());
      return dbGateway.withTransaction(async (tx) => {
        await lockOwner(tx, authContext);
        const role = await repository.findActiveCanonicalRole(tx, dto.canonicalRoleId);
        if (!role) throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'Choose an active canonical role' });
        const isPrimary = dto.isPrimary ?? false;
        const status = dto.status ?? 'active';
        if (isPrimary && status === 'active') await repository.clearPrimaryActiveGoals(tx, ownerUserId);
        const insertId = await repository.insertCareerGoal(tx, {
          ownerUserId,
          canonicalRoleId: dto.canonicalRoleId,
          title: role.name,
          currentLevel: dto.currentLevel ?? null,
          targetDate,
          weeklyTimeBudget: dto.weeklyTimeBudget ?? null,
          isPrimary,
          status,
        });
        const row = await repository.findOwnerGoal(tx, ownerUserId, String(insertId));
        const duplicate = status === 'active' && await repository.hasOtherActiveGoalForRole(tx, { ownerUserId, canonicalRoleId: dto.canonicalRoleId, goalId: insertId });
        return { ...mapGoal(row), warnings: duplicate ? ['DUPLICATE_GOAL'] : [] };
      });
    },
    async patchGoal({ authContext, goalId: rawGoalId, payload }) {
      const ownerUserId = requireOwner(authContext);
      const goalId = positiveId(rawGoalId);
      const dto = parseCareerGoalPatchBody(payload);
      if (dto.targetDate !== undefined) dateOrNull(dto.targetDate);
      return dbGateway.withTransaction(async (tx) => {
        await lockOwner(tx, authContext);
        const current = await repository.findOwnerGoal(tx, ownerUserId, goalId, true);
        if (!current) throw notFound();
        assertNotPast(dto.targetDate, current.target_date, 'targetDate', now());
        const willBeActivePrimary = (dto.status ?? current.status) === 'active' && (dto.isPrimary ?? Boolean(current.is_primary));
        if (willBeActivePrimary) await repository.clearPrimaryActiveGoals(tx, ownerUserId, goalId);
        await repository.updateCareerGoal(tx, { ownerUserId, goalId, dto });
        return mapGoal(await repository.findOwnerGoal(tx, ownerUserId, goalId));
      });
    },
    async deleteGoal({ authContext, goalId: rawGoalId }) {
      const ownerUserId = requireOwner(authContext); const goalId = positiveId(rawGoalId);
      return dbGateway.withTransaction(async (tx) => {
        await lockOwner(tx, authContext);
        if (await repository.hasRoadmapForGoal(tx, goalId, ownerUserId)) throw conflict('A roadmap uses this goal; detach or delete the roadmap, or set the goal to archived');
        let affectedRows;
        try {
          affectedRows = await repository.deleteCareerGoal(tx, goalId, ownerUserId);
        } catch (error) {
          if (error?.errno === 1451 || error?.code === 'ER_ROW_IS_REFERENCED_2') {
            throw conflict('This career goal is referenced by existing roadmaps and cannot be deleted');
          }
          throw error;
        }
        if (affectedRows === 0) throw notFound();
        return { id: goalId, deleted: true };
      });
    },
    async listRoadmaps({ query = undefined, authContext, pagination = null, paginated = false }) {
      const ownerUserId = requireOwner(authContext);
      const { limit, cursor } = normalizeServicePagination(pagination);
      const list = parseListQuery(query, ROADMAP_LIST);
      const decoded = decodeCursor(cursor, (tuple) => tuple.length === 2 && isTimestampCursorValue(tuple[0]) && isPositiveIdString(tuple[1]));
      return dbGateway.withTransaction(async (tx) => {
        const found = await repository.listRoadmaps(tx, { ownerUserId, decoded, limit, list });
        if (list) return { items: found.rows.map(mapRoadmap), pagination: found.pagination };
        const page = buildCursorPage(found.rows.map(mapRoadmap), limit, (item) => [toCursorTimestamp(item.updatedAt), item.id]);
        return paginated ? page : page.items;
      });
    },
    async createRoadmap({ authContext, payload }) {
      const ownerUserId = requireOwner(authContext); const dto = parseRoadmapBody(payload);
      return dbGateway.withTransaction(async (tx) => {
        await lockOwner(tx, authContext);
        if (dto.careerGoalId) {
          const goal = await repository.findOwnerGoalId(tx, dto.careerGoalId, ownerUserId);
          if (!goal) throw notFound();
        }
        const insertId = await repository.insertRoadmap(tx, { ownerUserId, careerGoalId: dto.careerGoalId ?? null, title: dto.title });
        const row = await repository.findRoadmapByIdAndOwner(tx, insertId, ownerUserId);
        return mapRoadmap(row);
      });
    },
    async patchRoadmap({ authContext, roadmapId: rawId, payload }) {
      const ownerUserId = requireOwner(authContext); const roadmapId = positiveId(rawId); const dto = parseRoadmapPatchBody(payload);
      return dbGateway.withTransaction(async (tx) => {
        await lockOwner(tx, authContext); const current = await repository.findOwnerRoadmap(tx, ownerUserId, roadmapId, true); if (!current) throw notFound();
        if (dto.careerGoalId) {
          const goal = await repository.findOwnerGoalId(tx, dto.careerGoalId, ownerUserId);
          if (!goal) throw notFound();
        }
        await repository.updateRoadmap(tx, {
          ownerUserId,
          roadmapId,
          title: dto.title ?? current.title,
          careerGoalId: dto.careerGoalId === undefined ? current.career_goal_id : dto.careerGoalId,
        });
        return mapRoadmap(await repository.findOwnerRoadmap(tx, ownerUserId, roadmapId));
      });
    },
    async deleteRoadmap({ authContext, roadmapId: rawId }) {
      const ownerUserId = requireOwner(authContext); const roadmapId = positiveId(rawId);
      return dbGateway.withTransaction(async (tx) => {
        await lockOwner(tx, authContext);
        const affectedRows = await repository.deleteRoadmap(tx, roadmapId, ownerUserId);
        if (!affectedRows) throw notFound();
        return { id: roadmapId, deleted: true };
      });
    },
    async listRoadmapItems({ authContext, roadmapId: rawId, pagination = null, paginated = false }) {
      const ownerUserId = requireOwner(authContext);
      const roadmapId = positiveId(rawId);
      const { limit, cursor } = normalizeServicePagination(pagination);
      const decoded = decodeCursor(cursor, (tuple) => tuple.length === 2 && isNonNegativeInt(tuple[0]) && isPositiveIdString(tuple[1]));
      return dbGateway.withTransaction(async (tx) => {
        if (!await repository.findOwnerRoadmap(tx, ownerUserId, roadmapId)) throw notFound();
        const rows = await repository.listRoadmapItems(tx, { roadmapId, decoded, limit });
        const page = buildCursorPage(rows.map(mapRoadmapItem), limit, (item) => [item.displayOrder, item.id]);
        return paginated ? page : page.items;
      });
    },
    async createRoadmapItem({ authContext, roadmapId: rawId, payload }) {
      const ownerUserId = requireOwner(authContext); const roadmapId = positiveId(rawId); const dto = parseRoadmapItemBody(payload); assertNotPast(dateOrNull(dto.dueDate), null, 'dueDate', now());
      return dbGateway.withTransaction(async (tx) => {
        await lockOwner(tx, authContext); if (!await repository.findOwnerRoadmap(tx, ownerUserId, roadmapId, true)) throw notFound();
        if (dto.canonicalSkillId) {
          const skill = await repository.findCanonicalSkillForRoadmapItem(tx, dto.canonicalSkillId);
          if (!skill) throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'Choose a canonical skill' });
        }
        const lastOrder = await repository.lockRoadmapMaxItemOrder(tx, roadmapId);
        const itemOrder = lastOrder + 1;
        if (itemOrder > 65535) throw conflict('This roadmap has reached its item limit');
        const insertId = await repository.insertRoadmapItem(tx, {
          roadmapId,
          canonicalSkillId: dto.canonicalSkillId ?? null,
          title: dto.title,
          itemOrder,
          priority: dto.priority ?? 'medium',
          dueDate: dto.dueDate ?? null,
          status: dto.status ?? 'not_started',
        });
        const row = await repository.findRoadmapItemById(tx, insertId, roadmapId);
        return mapRoadmapItem(row);
      });
    },
    async patchRoadmapItem({ authContext, roadmapId: rawRoadmapId, itemId: rawItemId, payload }) {
      const ownerUserId = requireOwner(authContext); const roadmapId = positiveId(rawRoadmapId); const itemId = positiveId(rawItemId); const dto = parseRoadmapItemPatchBody(payload); if (dto.dueDate !== undefined) dateOrNull(dto.dueDate);
      return dbGateway.withTransaction(async (tx) => {
        await lockOwner(tx, authContext); if (!await repository.findOwnerRoadmap(tx, ownerUserId, roadmapId, true)) throw notFound();
        if (dto.dueDate) {
          const current = await repository.findRoadmapItemById(tx, itemId, roadmapId);
          if (!current) throw notFound();
          assertNotPast(dto.dueDate, current.due_date, 'dueDate', now());
        }
        const affectedRows = await repository.updateRoadmapItem(tx, { itemId, roadmapId, dto });
        if (!affectedRows) throw notFound();
        const row = await repository.findRoadmapItemById(tx, itemId, roadmapId);
        return mapRoadmapItem(row);
      });
    },
    async deleteRoadmapItem({ authContext, roadmapId: rawRoadmapId, itemId: rawItemId }) {
      const ownerUserId = requireOwner(authContext); const roadmapId = positiveId(rawRoadmapId); const itemId = positiveId(rawItemId);
      return dbGateway.withTransaction(async (tx) => {
        await lockOwner(tx, authContext); if (!await repository.findOwnerRoadmap(tx, ownerUserId, roadmapId, true)) throw notFound();
        const existing = await repository.lockRoadmapItemOrder(tx, itemId, roadmapId); if (!existing) throw notFound();
        await repository.deleteRoadmapItem(tx, itemId, roadmapId);
        await repository.decrementRoadmapItemOrdersAfter(tx, roadmapId, existing.item_order);
        return { id: itemId, deleted: true };
      });
    },
    async reorderRoadmapItems({ authContext, roadmapId: rawRoadmapId, payload }) {
      const ownerUserId = requireOwner(authContext); const roadmapId = positiveId(rawRoadmapId); const dto = parseReorderBody(payload);
      return dbGateway.withTransaction(async (tx) => {
        await lockOwner(tx, authContext); if (!await repository.findOwnerRoadmap(tx, ownerUserId, roadmapId, true)) throw notFound();
        const rows = await repository.lockRoadmapItemIds(tx, roadmapId);
        if (rows.length !== dto.itemIds.length || rows.some((row) => !dto.itemIds.includes(String(row.id)))) throw conflict('The roadmap changed; reload items before reordering');
        await repository.reorderRoadmapItems(tx, roadmapId, dto.itemIds);
        return { itemIds: dto.itemIds };
      });
    },
    async listJournals({ query = undefined, authContext, pagination = null, paginated = false }) {
      const ownerUserId = requireOwner(authContext);
      const { limit, cursor } = normalizeServicePagination(pagination);
      const list = parseListQuery(query, JOURNAL_LIST);
      const decoded = decodeCursor(cursor, (tuple) => tuple.length === 2 && isTimestampCursorValue(tuple[0]) && isPositiveIdString(tuple[1]));
      return dbGateway.withTransaction(async (tx) => {
        const found = await repository.listJournals(tx, { ownerUserId, decoded, limit, list });
        if (list) return { items: found.rows.map(mapJournal), pagination: found.pagination };
        const page = buildCursorPage(found.rows.map(mapJournal), limit, (item) => [toCursorTimestamp(item.createdAt), item.id]);
        return paginated ? page : page.items;
      });
    },
    async createJournal({ authContext, payload }) {
      const ownerUserId = requireOwner(authContext); const dto = parseJournalBody(payload);
      return dbGateway.withTransaction(async (tx) => {
        await lockOwner(tx, authContext);
        const insertId = await repository.insertJournal(tx, { ownerUserId, title: dto.title, body: dto.body });
        const row = await repository.findJournalByIdAndOwner(tx, insertId, ownerUserId);
        return mapJournal(row);
      });
    },
    async patchJournal({ authContext, journalId: rawId, payload }) {
      const ownerUserId = requireOwner(authContext); const journalId = positiveId(rawId); const dto = parseJournalPatchBody(payload);
      return dbGateway.withTransaction(async (tx) => {
        await lockOwner(tx, authContext);
        const affectedRows = await repository.updateJournal(tx, { ownerUserId, journalId, dto });
        if (!affectedRows) throw notFound();
        const row = await repository.findJournalByIdAndOwner(tx, journalId, ownerUserId);
        return mapJournal(row);
      });
    },
    async deleteJournal({ authContext, journalId: rawId }) {
      const ownerUserId = requireOwner(authContext); const journalId = positiveId(rawId);
      return dbGateway.withTransaction(async (tx) => {
        await lockOwner(tx, authContext);
        const consents = await repository.listActiveJournalConsents(tx, journalId, ownerUserId);
        const affectedRows = await repository.deleteJournal(tx, journalId, ownerUserId);
        if (!affectedRows) throw notFound();
        for (const consent of consents) {
          await notifier.withdraw(tx, { event: 'JOURNAL_SHARED', to: consent.grantee_user_id, organizationId: consent.org_scope_id, subjectRef: journalId });
        }
        return { id: journalId, deleted: true };
      });
    },
    async grantJournalConsent({ authContext, journalId: rawId, payload, requestId = null }) {
      const ownerUserId = requireOwner(authContext);
      const journalId = positiveId(rawId);
      const dto = parseConsentGrantBody(payload);
      if (String(dto.granteeUserId) === String(ownerUserId)) throw forbidden();
      return requireCoordinator().runAuthorizedTransaction({
        loadContext: (tx) => loadOrgActorContext(tx, { actorUserId: ownerUserId, organizationPublicId: dto.orgId }),
        lockAuthorizedResources: ({ tx, liveContext }) =>
          lockOrgActorContext(tx, { actorUserId: ownerUserId, organizationPublicId: dto.orgId, initialContext: liveContext }),
        authzCriteria: { expectedTokenVersion: authContext.tokenVersion, isMutation: true },
        action: async ({ tx, liveContext }) => {
          const organizationId = liveContext.orgScope.organization.id;
          if (!await repository.findOwnerJournalId(tx, journalId, ownerUserId)) throw notFound();
          const granteeUser = await repository.lockGranteeUserForShare(tx, dto.granteeUserId);
          if (!granteeUser || granteeUser.status !== 'active' || granteeUser.email_verified_at === null) throw forbidden();
          const granteeMembership = await repository.lockGranteeMembershipForShare(tx, organizationId, dto.granteeUserId);
          if (!granteeMembership || granteeMembership.status !== 'active') throw forbidden();
          if (!await repository.findGranteeReviewerRoleForShare(tx, granteeMembership.id)) throw forbidden();
          if (!await repository.lockOwnerJournalIdForUpdate(tx, journalId, ownerUserId)) throw notFound();
          if (await repository.lockActiveJournalConsent(tx, { ownerUserId, granteeUserId: dto.granteeUserId, journalId, organizationId })) {
            throw conflict('An active consent already exists for this journal and recipient');
          }
          const consentId = await repository.insertJournalConsent(tx, {
            ownerUserId,
            granteeUserId: dto.granteeUserId,
            journalId,
            organizationId,
            purpose: dto.purpose,
          });
          await notifier.notify(tx, { event: 'JOURNAL_SHARED', to: dto.granteeUserId, actorUserId: ownerUserId, organizationId, subjectRef: journalId, params: { journalId: String(journalId) } });
          return {
            consentId: String(consentId),
            journalId,
            granteeUserId: String(dto.granteeUserId),
            organizationId: dto.orgId,
            purpose: dto.purpose,
            status: 'active',
            grantedAt: now().toISOString(),
          };
        },
        auditEvent: {
          requestId,
          actionCode: 'GROWTH_JOURNAL_CONSENT_GRANTED',
          targetType: 'consent_record',
          targetRef: journalId,
          outcome: 'success',
          reasonText: 'Owner granted scoped journal access consent.',
        },
        retrySafe: false,
      });
    },
    async revokeJournalConsent({ authContext, consentId: rawId, requestId = null }) {
      const ownerUserId = requireOwner(authContext);
      const consentId = positiveId(rawId);
      return dbGateway.withTransaction(async (tx) => {
        const user = await repository.lockUserAuthByIdForUpdate(tx, ownerUserId);
        if (!user || user.status !== 'active') throw forbidden();
        if (
          authContext.tokenVersion !== undefined &&
          normalizeTokenVersionDecimal(user.token_version) !== normalizeTokenVersionDecimal(authContext.tokenVersion)
        ) {
          throw new AppError({ statusCode: 401, code: 'TOKEN_VERSION_STALE', message: 'Session token version is stale' });
        }
        const consent = await repository.lockConsentForRevoke(tx, consentId, ownerUserId);
        if (!consent) throw notFound();
        if (consent.status === 'active') {
          await repository.revokeConsentById(tx, consentId, ownerUserId);
          // Taking a journal back is the owner's private choice: the notice goes away, no new one is sent.
          await notifier.withdraw(tx, { event: 'JOURNAL_SHARED', to: consent.grantee_user_id, organizationId: consent.org_scope_id, subjectRef: consent.learning_journal_id });
          await recordGrowthAudit(tx, {
            requestId,
            actorUserId: ownerUserId,
            organizationId: consent.org_scope_id,
            actionCode: 'GROWTH_JOURNAL_CONSENT_REVOKED',
            targetType: 'consent_record',
            targetRef: consentId,
            outcome: 'success',
            reasonText: 'Owner revoked scoped journal access consent.',
          });
        }
        return { consentId, status: 'revoked' };
      });
    },
    async listJournalConsents({ authContext, journalId: rawId, pagination = null, paginated = false }) {
      const ownerUserId = requireOwner(authContext);
      const journalId = positiveId(rawId);
      const { limit, cursor } = normalizeServicePagination(pagination);
      const decoded = decodeCursor(cursor, (tuple) => tuple.length === 2 && isTimestampCursorValue(tuple[0]) && isPositiveIdString(tuple[1]));
      return dbGateway.withTransaction(async (tx) => {
        if (!await repository.findOwnerJournalId(tx, journalId, ownerUserId)) throw notFound();
        const rows = await repository.listJournalConsents(tx, { ownerUserId, journalId, decoded, limit });
        const mapped = rows.map((row) => ({ consentId: String(row.id), grantee: { publicId: row.grantee_public_id, displayName: row.grantee_display_name }, organizationPublicId: row.organization_public_id, purpose: row.purpose_code, status: row.status, grantedAt: row.granted_at, revokedAt: row.revoked_at }));
        const page = buildCursorPage(mapped, limit, (item) => [toCursorTimestamp(item.grantedAt), item.consentId]);
        return paginated ? page : page.items;
      });
    },
    async listSharedJournals({ query = undefined, authContext, organizationPublicId, pagination = null, paginated = false }) {
      const readerUserId = requireOwner(authContext);
      const { limit, cursor } = normalizeServicePagination(pagination);
      const list = parseListQuery(query, SHARED_JOURNAL_LIST);
      const decoded = decodeCursor(cursor, (tuple) => tuple.length === 2 && isTimestampCursorValue(tuple[0]) && isPositiveIdString(tuple[1]));
      return requireCoordinator().runAuthorizedTransaction({
        loadContext: (tx) => loadOrgActorContext(tx, { actorUserId: readerUserId, organizationPublicId }),
        lockAuthorizedResources: ({ tx, liveContext }) =>
          lockOrgActorContext(tx, { actorUserId: readerUserId, organizationPublicId, initialContext: liveContext }),
        authzCriteria: { expectedTokenVersion: authContext.tokenVersion, requiredOrgRoles: ['instructor', 'mentor'], isMutation: false },
        action: async ({ tx, liveContext }) => {
          const organizationId = liveContext.orgScope.organization.id;
          const found = await repository.listSharedJournalsForReader(tx, { organizationId, readerUserId, decoded, limit, list });
          const mapped = found.rows.map((row) => ({
            id: String(row.id),
            consentId: String(row.consent_id),
            title: row.title,
            owner: { publicId: row.owner_public_id, displayName: row.owner_display_name },
            purpose: row.purpose_code,
            consentGrantedAt: row.granted_at,
            updatedAt: row.updated_at,
            organizationPublicId,
          }));
          if (list) return { items: mapped, pagination: found.pagination };
          const page = buildCursorPage(mapped, limit, (item) => [toCursorTimestamp(item.consentGrantedAt), item.consentId]);
          return paginated ? page : page.items;
        },
        auditEvent: null,
        retrySafe: false,
      });
    },
    async getSharedJournal({ authContext, organizationPublicId, journalId: rawId }) {
      const readerUserId = requireOwner(authContext);
      const journalId = positiveId(rawId);
      return requireCoordinator().runAuthorizedTransaction({
        loadContext: (tx) => loadOrgActorContext(tx, { actorUserId: readerUserId, organizationPublicId }),
        lockAuthorizedResources: ({ tx, liveContext }) =>
          lockOrgActorContext(tx, { actorUserId: readerUserId, organizationPublicId, initialContext: liveContext }),
        authzCriteria: { expectedTokenVersion: authContext.tokenVersion, requiredOrgRoles: ['instructor', 'mentor'], isMutation: false },
        action: async ({ tx, liveContext }) => {
          const organizationId = liveContext.orgScope.organization.id;
          const row = await repository.findSharedJournalForReader(tx, { organizationId, readerUserId, journalId });
          if (!row) {
            throw new AppError({
              statusCode: 403,
              code: 'PRIVATE_JOURNAL_FORBIDDEN',
              message: 'Active journal consent is required for this organization scope',
            });
          }
          return {
            id: String(row.id),
            title: row.title,
            body: row.body,
            owner: { publicId: row.owner_public_id, displayName: row.owner_display_name },
            purpose: row.purpose_code,
            consentGrantedAt: row.granted_at,
            organizationPublicId,
          };
        },
        auditEvent: null,
        retrySafe: false,
      });
    },
  });
}
