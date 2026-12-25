import { parseListQuery, runListQuery } from '../../shared/list-query.js';
import { AppError } from '../../http/error-envelope.js';
import { normalizeTokenVersionDecimal } from '../identity/jwt.service.js';
import { isValidCalendarDateString } from '../../shared/date-helpers.js';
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

const MEMBER_ROLES = new Set(['instructor', 'mentor']);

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
  return { id: String(row.id), title: row.title, body: row.body, isPrivate: Boolean(row.is_private), createdAt: row.created_at, updatedAt: row.updated_at };
}

const SKILL_LIST = Object.freeze({ search: ['skill_name', 'skill_code'], sorts: { name: 'skill_name', level: 'proficiency_level', createdAt: 'created_at' }, filters: { proficiencyLevel: 'proficiency_level', verificationStatus: 'verification_status' }, defaultSort: 'name', defaultOrder: 'asc', tiebreak: 'id', ownsPaging: false });
const REVIEW_LIST = Object.freeze({ search: ['title', 'skill_name', 'owner_display_name'], sorts: { createdAt: 'created_at', title: 'title' }, defaultSort: 'createdAt', defaultOrder: 'asc', tiebreak: 'evidence_id', ownsPaging: false });
const GOAL_LIST = Object.freeze({ search: ['role_name', 'role_code'], sorts: { updatedAt: 'updated_at', targetDate: 'target_date', role: 'role_name' }, filters: { status: 'status' }, defaultSort: 'updatedAt', defaultOrder: 'desc', tiebreak: 'id', ownsPaging: false });
const ROADMAP_LIST = Object.freeze({ search: ['title'], sorts: { updatedAt: 'updated_at', createdAt: 'created_at', title: 'title' }, defaultSort: 'updatedAt', defaultOrder: 'desc', tiebreak: 'id', ownsPaging: false });
const JOURNAL_LIST = Object.freeze({ search: ['title', 'body'], sorts: { createdAt: 'created_at', updatedAt: 'updated_at', title: 'title' }, defaultSort: 'createdAt', defaultOrder: 'desc', tiebreak: 'id', ownsPaging: false });

export function createPersonalGrowthService({
  dbGateway,
  coordinator = null,
  auditWriter = null,
  aiUc03Enabled = false,
  aiGapExplainer = null,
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
    const [orgRows] = await tx.execute(
      'SELECT id, public_id, status FROM organizations WHERE public_id = ? LIMIT 1',
      [organizationPublicId],
    );
    const organization = orgRows[0] ?? null;
    const [userRows] = await tx.execute(
      'SELECT id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ? LIMIT 1',
      [actorUserId],
    );
    const user = userRows[0] ?? null;
    if (!organization || !user) {
      return toOrgScope({ organization, user, membership: null, roles: [], organizationPublicId });
    }
    const [membershipRows] = await tx.execute(
      `SELECT id, organization_id, user_id, status, CAST(permission_version AS CHAR) AS permission_version
         FROM org_memberships WHERE organization_id = ? AND user_id = ? LIMIT 1`,
      [organization.id, actorUserId],
    );
    const membership = membershipRows[0] ?? null;
    let roles = [];
    if (membership) {
      const [roleRows] = await tx.execute(
        "SELECT role_code FROM membership_roles WHERE org_membership_id = ? AND status = 'active' ORDER BY role_code ASC",
        [membership.id],
      );
      roles = roleRows.map((row) => row.role_code);
    }
    return toOrgScope({ organization, user, membership, roles, organizationPublicId });
  }

  async function lockOrgActorContext(tx, { actorUserId, organizationPublicId, initialContext }) {
    const organizationId = initialContext?.orgScope?.requestedOrgId;
    let organization = null;
    if (organizationId !== undefined && organizationId !== null) {
      const [orgRows] = await tx.execute(
        'SELECT id, public_id, status FROM organizations WHERE id = ? AND public_id = ? LIMIT 1 FOR SHARE',
        [organizationId, organizationPublicId],
      );
      organization = orgRows[0] ?? null;
    }
    const [userRows] = await tx.execute(
      'SELECT id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ? LIMIT 1 FOR SHARE',
      [actorUserId],
    );
    const user = userRows[0] ?? null;
    if (!organization || !user) {
      return toOrgScope({ organization, user, membership: null, roles: [], organizationPublicId });
    }
    const initialMembershipId = initialContext?.orgScope?.membership?.id;
    let membership = null;
    let roles = [];
    if (initialMembershipId !== undefined && initialMembershipId !== null) {
      const [membershipRows] = await tx.execute(
        `SELECT id, organization_id, user_id, status, CAST(permission_version AS CHAR) AS permission_version
           FROM org_memberships WHERE id = ? AND organization_id = ? AND user_id = ? LIMIT 1 FOR SHARE`,
        [initialMembershipId, organization.id, actorUserId],
      );
      membership = membershipRows[0] ?? null;
      if (membership) {
        const [roleRows] = await tx.execute(
          "SELECT role_code FROM membership_roles WHERE org_membership_id = ? AND status = 'active' ORDER BY role_code ASC FOR SHARE",
          [membership.id],
        );
        roles = roleRows.map((row) => row.role_code);
      }
    }
    return toOrgScope({ organization, user, membership, roles, organizationPublicId });
  }

  async function lockOwner(tx, authContext) {
    const ownerUserId = requireOwner(authContext);
    const [rows] = await tx.execute(
      'SELECT id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ? LIMIT 1 FOR UPDATE',
      [ownerUserId],
    );
    const user = rows[0];
    if (!user || user.status !== 'active') throw forbidden();
    if (
      authContext.tokenVersion !== undefined &&
      normalizeTokenVersionDecimal(user.token_version) !== normalizeTokenVersionDecimal(authContext.tokenVersion)
    ) {
      throw new AppError({ statusCode: 401, code: 'TOKEN_VERSION_STALE', message: 'Session token version is stale' });
    }
  }
  async function getOwnerGoal(tx, ownerUserId, goalId, lock = false) {
    const [rows] = await tx.execute(
      `SELECT g.id, g.canonical_role_id, r.code AS role_code, r.name AS role_name, r.status AS role_status,
              g.current_level, g.target_date, g.weekly_time_budget_hours, g.is_primary, g.status, g.created_at, g.updated_at
         FROM career_goals g JOIN canonical_roles r ON r.id = g.canonical_role_id
        WHERE g.id = ? AND g.owner_user_id = ?${lock ? ' FOR UPDATE' : ''}`,
      [goalId, ownerUserId],
    );
    return rows[0] ?? null;
  }
  async function getOwnerRoadmap(tx, ownerUserId, roadmapId, lock = false) {
    const [rows] = await tx.execute(`SELECT id, owner_user_id, career_goal_id, title, created_at, updated_at FROM roadmaps WHERE id = ? AND owner_user_id = ?${lock ? ' FOR UPDATE' : ''}`, [roadmapId, ownerUserId]);
    return rows[0] ?? null;
  }
  async function hasReviewerAssignment(tx, { organizationId, reviewerUserId, ownerUserId, ownerMembershipId, lock = false }) {
    const [rows] = await tx.execute(
      `SELECT ia.id FROM cohort_memberships cm
       JOIN cohorts c ON c.id = cm.cohort_id
       JOIN instructor_assignments ia ON ia.cohort_id = cm.cohort_id AND ia.organization_id = c.organization_id
       WHERE c.organization_id = ? AND cm.user_id = ? AND cm.org_membership_id = ? AND cm.status = 'active'
         AND ia.user_id = ? AND ia.status = 'active' LIMIT 1${lock ? ' FOR SHARE' : ''}`,
      [organizationId, ownerUserId, ownerMembershipId, reviewerUserId],
    );
    return rows.length > 0;
  }
  async function recordGrowthAudit(tx, input) {
    if (!auditWriter || typeof auditWriter.record !== 'function') throw new AppError({ statusCode: 500, code: 'INTERNAL_ERROR', message: 'Growth audit writer is unavailable' });
    await auditWriter.record({ tx, ...input });
  }
  async function assertNonEmployerOwner(tx, userId) {
    const [rows] = await tx.execute(
      "SELECT mr.role_code FROM org_memberships om JOIN membership_roles mr ON mr.org_membership_id = om.id WHERE om.user_id = ? AND om.status = 'active' AND mr.status = 'active'",
      [userId],
    );
    const roles = rows.map((row) => row.role_code);
    if (roles.includes('employer') && !hasInternalOrgRole(roles)) throw forbidden();
  }

  return Object.freeze({
    async getPublicProfile({ authContext, publicUserRef }) {
      const viewerUserId = requireOwner(authContext);
      if (typeof publicUserRef !== 'string' || publicUserRef.length < 1 || publicUserRef.length > 64) throw notFound();
      return dbGateway.withTransaction(async (tx) => {
        const [rows] = await tx.execute(
          `SELECT target.id, target.display_name
             FROM users target
            WHERE target.public_id = ? AND target.status = 'active'
              AND EXISTS (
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
              ) LIMIT 1`, [publicUserRef, viewerUserId, viewerUserId],
        );
        const target = rows[0]; if (!target) throw notFound();
        const [profiles] = await tx.execute('SELECT headline, bio, headline_visibility, bio_visibility FROM learner_profiles WHERE user_id = ? LIMIT 1', [target.id]);
        const profile = profiles[0];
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
        const [rows] = await tx.execute('SELECT user_id, headline, bio, headline_visibility, bio_visibility, updated_at FROM learner_profiles WHERE user_id = ? LIMIT 1', [ownerUserId]);
        const row = rows[0];
        return row ? { headline: row.headline, bio: row.bio, headlineVisibility: row.headline_visibility, bioVisibility: row.bio_visibility, updatedAt: row.updated_at } : { headline: null, bio: null, headlineVisibility: 'private', bioVisibility: 'private', updatedAt: null };
      });
    },
    async patchProfile({ authContext, payload }) {
      const ownerUserId = requireOwner(authContext);
      const dto = parseProfilePatchBody(payload);
      return dbGateway.withTransaction(async (tx) => {
        await lockOwner(tx, authContext);
        const [existing] = await tx.execute('SELECT user_id FROM learner_profiles WHERE user_id = ? FOR UPDATE', [ownerUserId]);
        if (existing.length === 0) await tx.execute('INSERT INTO learner_profiles (user_id, headline, bio) VALUES (?, NULL, NULL)', [ownerUserId]);
        const columns = { headline: 'headline', bio: 'bio', headlineVisibility: 'headline_visibility', bioVisibility: 'bio_visibility' };
        const assignments = Object.entries(dto).map(([key]) => `${columns[key]} = ?`);
        const values = Object.entries(dto).map(([, value]) => value);
        await tx.execute(`UPDATE learner_profiles SET ${assignments.join(', ')}, updated_at = UTC_TIMESTAMP(3) WHERE user_id = ?`, [...values, ownerUserId]);
        const [rows] = await tx.execute('SELECT headline, bio, headline_visibility, bio_visibility, updated_at FROM learner_profiles WHERE user_id = ? LIMIT 1', [ownerUserId]);
        const row = rows[0];
        return { headline: row.headline, bio: row.bio, headlineVisibility: row.headline_visibility, bioVisibility: row.bio_visibility, updatedAt: row.updated_at };
      });
    },
    async listSkills({ query = undefined, authContext, pagination = null, paginated = false }) {
      const ownerUserId = requireOwner(authContext);
      const { limit, cursor } = normalizeServicePagination(pagination);
      const list = parseListQuery(query, SKILL_LIST);
      const decoded = decodeCursor(cursor, (tuple) => tuple.length === 2 && isNonEmptySortString(tuple[0], 160) && isPositiveIdString(tuple[1]));
      return dbGateway.withTransaction(async (tx) => {
        const params = [ownerUserId];
        const cursorClause = decoded ? ' AND (cs.name > ? OR (cs.name = ? AND us.id > ?))' : '';
        if (decoded) params.push(decoded[0], decoded[0], decoded[1]);
        params.push(limit + 1);
        const toItem = (row) => ({ id: String(row.id), canonicalSkillId: String(row.canonical_skill_id), skillCode: row.skill_code, skillName: row.skill_name, skillStatus: row.skill_status, proficiencyLevel: row.proficiency_level, verificationStatus: row.verification_status, lastAssessedAt: row.last_assessed_at, lastVerifiedAt: row.last_verified_at, createdAt: row.created_at, updatedAt: row.updated_at });
        const select = `SELECT us.id, us.canonical_skill_id, cs.code AS skill_code, cs.name AS skill_name, cs.status AS skill_status,
                  us.proficiency_level, us.verification_status, us.last_assessed_at, us.last_verified_at,
                  us.created_at, us.updated_at
             FROM user_skills us JOIN canonical_skills cs ON cs.id = us.canonical_skill_id
            WHERE us.owner_user_id = ?${cursorClause}`;
        if (list) {
          const found = await runListQuery(tx, select, params.slice(0, -1), list);
          return { items: found.rows.map(toItem), pagination: found.pagination };
        }
        const [rows] = await tx.execute(`${select}
            ORDER BY cs.name ASC, us.id ASC LIMIT ?`, params);
        const mapped = rows.map(toItem);
        const page = buildCursorPage(mapped, limit, (item) => [item.skillName, item.id]);
        return paginated ? page : page.items;
      });
    },
    async listSkillEvidence({ authContext, skillId: rawSkillId, pagination = null, paginated = false }) {
      const ownerUserId = requireOwner(authContext);
      const skillId = positiveId(rawSkillId);
      const { limit, cursor } = normalizeServicePagination(pagination);
      const decoded = decodeCursor(cursor, (tuple) => tuple.length === 2 && isTimestampCursorValue(tuple[0]) && isPositiveIdString(tuple[1]));
      return dbGateway.withTransaction(async (tx) => {
        const [skills] = await tx.execute('SELECT id FROM user_skills WHERE id = ? AND owner_user_id = ? LIMIT 1', [skillId, ownerUserId]);
        if (!skills[0]) throw notFound();
        const params = [skillId, ownerUserId];
        const cursorClause = decoded ? ' AND (updated_at < ? OR (updated_at = ? AND id < ?))' : '';
        if (decoded) params.push(decoded[0], decoded[0], decoded[1]);
        params.push(limit + 1);
        const [rows] = await tx.execute(
          `SELECT id, title, evidence_type, description, evidence_url, completed_on, visibility, review_status, created_at, updated_at
             FROM skill_evidence
            WHERE user_skill_id = ? AND owner_user_id = ? AND status = 'active' AND redaction_state = 'active'${cursorClause}
            ORDER BY updated_at DESC, id DESC LIMIT ?`, params,
        );
        const pageRows = rows.length > limit ? rows.slice(0, limit) : rows;
        const sharesByEvidence = new Map();
        const latestReviewByEvidence = new Map();
        if (pageRows.length) {
          const ids = pageRows.map((row) => String(row.id));
          const placeholders = ids.map(() => '?').join(', ');
          const [shares] = await tx.execute(
            `SELECT share.skill_evidence_id, org.public_id FROM membership_scoped_shares share
             JOIN organizations org ON org.id = share.organization_id
             WHERE share.owner_user_id = ? AND share.share_status = 'active' AND share.skill_evidence_id IN (${placeholders})
             ORDER BY org.public_id`, [ownerUserId, ...ids],
          );
          for (const share of shares) {
            const key = String(share.skill_evidence_id);
            const current = sharesByEvidence.get(key) ?? [];
            current.push(share.public_id);
            sharesByEvidence.set(key, current);
          }
          // Batched read of latest review per evidence; never selects reviewer_user_id or evidence_url_snapshot.
          const [reviews] = await tx.execute(
            `SELECT skill_evidence_id, assessment_outcome, reviewer_comment, reviewed_at
               FROM skill_evidence_reviews
              WHERE owner_user_id = ? AND skill_evidence_id IN (${placeholders})
              ORDER BY reviewed_at DESC, id DESC`, [ownerUserId, ...ids],
          );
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
        const [goalRows] = await tx.execute(
          `SELECT g.id, g.canonical_role_id, g.is_primary, g.status, r.code AS role_code, r.name AS role_name
             FROM career_goals g JOIN canonical_roles r ON r.id = g.canonical_role_id
            WHERE g.owner_user_id = ? ${goalId ? 'AND g.id = ?' : "AND g.status = 'active' AND g.is_primary = 1"}
            LIMIT 1`, goalId ? [ownerUserId, goalId] : [ownerUserId],
        );
        const goal = goalRows[0];
        if (!goal) return { goal: null, items: [], formula: 'No primary active career goal is selected.', limitations: ['Set an active primary career goal to compare skills.'] };
        const [required] = await tx.execute(
          `SELECT rsr.canonical_skill_id, rsr.importance_tier, rsr.weight_pct, cs.code, cs.name
             FROM role_skill_requirements rsr JOIN canonical_skills cs ON cs.id = rsr.canonical_skill_id
            WHERE rsr.canonical_role_id = ? ORDER BY rsr.importance_tier ASC, cs.code ASC`, [goal.canonical_role_id],
        );
        const [owned] = await tx.execute(
          `SELECT us.canonical_skill_id, us.proficiency_level, us.verification_status,
                  EXISTS(SELECT 1 FROM skill_check_attempts sca WHERE sca.user_skill_id = us.id AND sca.owner_user_id = us.owner_user_id) AS has_assessment,
                  EXISTS(SELECT 1 FROM skill_evidence se WHERE se.user_skill_id = us.id AND se.owner_user_id = us.owner_user_id AND se.status = 'active' AND se.redaction_state = 'active') AS has_evidence,
                  EXISTS(SELECT 1 FROM skill_evidence se JOIN skill_evidence_reviews ser ON ser.skill_evidence_id = se.id AND ser.owner_user_id = se.owner_user_id WHERE se.user_skill_id = us.id AND us.owner_user_id = ? AND ser.assessment_outcome = 'approved') AS has_approved_evidence
             FROM user_skills us WHERE us.owner_user_id = ?`, [ownerUserId, ownerUserId],
        );
        const result = buildDeterministicGap({ requirements: required, userSkills: owned });
        const market = await loadMarketDemand(tx, { roleId: goal.canonical_role_id, requirements: required, userSkills: owned });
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
    async updateEvidence({ authContext, userSkillId: rawSkillId, evidenceId: rawId, payload }) {
      const ownerUserId = requireOwner(authContext);
      const userSkillId = positiveId(rawSkillId);
      const evidenceId = positiveId(rawId);
      const dto = parseEvidencePatchBody(payload);
      return dbGateway.withTransaction(async (tx) => {
        await lockOwner(tx, authContext);
        const [rows] = await tx.execute(
          `SELECT id, user_skill_id, title, evidence_type, description, evidence_url, completed_on,
                  visibility, review_status, status, redaction_state
             FROM skill_evidence
            WHERE id = ? AND user_skill_id = ? AND owner_user_id = ? LIMIT 1 FOR UPDATE`,
          [evidenceId, userSkillId, ownerUserId],
        );
        const current = rows[0];
        if (!current || current.status !== 'active' || current.redaction_state !== 'active') throw notFound();
        if (!['unreviewed', 'needs_revision'].includes(current.review_status)) {
          throw conflict('Only unreviewed or needs-revision evidence can be edited');
        }
        const columns = {
          title: 'title',
          evidenceType: 'evidence_type',
          description: 'description',
          evidenceUrl: 'evidence_url',
          completedOn: 'completed_on',
        };
        const entries = Object.entries(dto);
        await tx.execute(
          `UPDATE skill_evidence
              SET ${entries.map(([key]) => `${columns[key]} = ?`).join(', ')}, updated_at = UTC_TIMESTAMP(3)
            WHERE id = ? AND user_skill_id = ? AND owner_user_id = ?`,
          [...entries.map(([, value]) => value), evidenceId, userSkillId, ownerUserId],
        );
        const [updatedRows] = await tx.execute(
          `SELECT id, user_skill_id, title, evidence_type, description, evidence_url, completed_on,
                  visibility, review_status, created_at, updated_at
             FROM skill_evidence
            WHERE id = ? AND user_skill_id = ? AND owner_user_id = ? LIMIT 1`,
          [evidenceId, userSkillId, ownerUserId],
        );
        const row = updatedRows[0];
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
        const [rows] = await tx.execute(
          `SELECT id, status, redaction_state
             FROM skill_evidence
            WHERE id = ? AND user_skill_id = ? AND owner_user_id = ? LIMIT 1 FOR UPDATE`,
          [evidenceId, userSkillId, ownerUserId],
        );
        const current = rows[0];
        if (!current || current.status !== 'active' || current.redaction_state !== 'active') throw notFound();
        const [reviewRows] = await tx.execute(
          'SELECT id FROM skill_evidence_reviews WHERE skill_evidence_id = ? LIMIT 1 FOR SHARE',
          [evidenceId],
        );
        if (reviewRows[0]) {
          throw conflict('Reviewed evidence cannot be deleted; review history must be preserved');
        }
        await tx.execute(
          'DELETE FROM skill_evidence WHERE id = ? AND user_skill_id = ? AND owner_user_id = ?',
          [evidenceId, userSkillId, ownerUserId],
        );
        return { id: evidenceId, userSkillId, deleted: true };
      });
    },
    async createSkill({ authContext, payload }) {
      const ownerUserId = requireOwner(authContext); const dto = parseSkillCreateBody(payload);
      return dbGateway.withTransaction(async (tx) => {
        await lockOwner(tx, authContext);
        const [skills] = await tx.execute("SELECT id, code, name FROM canonical_skills WHERE id = ? AND status = 'active' LIMIT 1", [dto.canonicalSkillId]);
        if (!skills[0]) throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'Choose an active canonical skill' });
        const [existing] = await tx.execute('SELECT id, proficiency_level, verification_status FROM user_skills WHERE owner_user_id = ? AND canonical_skill_id = ? FOR UPDATE', [ownerUserId, dto.canonicalSkillId]);
        if (existing[0]) throw conflict('This skill is already in your profile');
        const [result] = await tx.execute("INSERT INTO user_skills (owner_user_id, canonical_skill_id, proficiency_level, verification_status) VALUES (?, ?, ?, 'self_reported')", [ownerUserId, dto.canonicalSkillId, dto.proficiencyLevel ?? 'beginner']);
        return { id: String(result.insertId), canonicalSkillId: String(skills[0].id), skillCode: skills[0].code, skillName: skills[0].name, proficiencyLevel: dto.proficiencyLevel ?? 'beginner', verificationStatus: 'self_reported' };
      });
    },
    async patchSkill({ authContext, skillId: rawId, payload }) {
      const ownerUserId = requireOwner(authContext); const skillId = positiveId(rawId); const dto = parseSkillPatchBody(payload);
      return dbGateway.withTransaction(async (tx) => {
        await lockOwner(tx, authContext);
        const [result] = await tx.execute('UPDATE user_skills SET proficiency_level = ?, updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND owner_user_id = ?', [dto.proficiencyLevel, skillId, ownerUserId]);
        if (!result.affectedRows) throw notFound();
        const [rows] = await tx.execute('SELECT us.id, us.canonical_skill_id, cs.code AS skill_code, cs.name AS skill_name, us.proficiency_level, us.verification_status FROM user_skills us JOIN canonical_skills cs ON cs.id = us.canonical_skill_id WHERE us.id = ? AND us.owner_user_id = ?', [skillId, ownerUserId]);
        const row = rows[0]; return { id: String(row.id), canonicalSkillId: String(row.canonical_skill_id), skillCode: row.skill_code, skillName: row.skill_name, proficiencyLevel: row.proficiency_level, verificationStatus: row.verification_status };
      });
    },
    async deleteSkill({ authContext, skillId: rawId }) {
      const ownerUserId = requireOwner(authContext); const skillId = positiveId(rawId);
      return dbGateway.withTransaction(async (tx) => {
        await lockOwner(tx, authContext);
        const [evidence] = await tx.execute('SELECT id FROM skill_evidence WHERE user_skill_id = ? AND owner_user_id = ? LIMIT 1 FOR SHARE', [skillId, ownerUserId]);
        if (evidence[0]) throw conflict('Remove or withdraw evidence before deleting this skill');
        const [attempts] = await tx.execute('SELECT id FROM skill_check_attempts WHERE user_skill_id = ? AND owner_user_id = ? LIMIT 1 FOR SHARE', [skillId, ownerUserId]);
        if (attempts[0]) throw conflict('Skills with Skill Check attempt history cannot be deleted');
        let result;
        try {
          [result] = await tx.execute('DELETE FROM user_skills WHERE id = ? AND owner_user_id = ?', [skillId, ownerUserId]);
        } catch (error) {
          if (error?.errno === 1451 || error?.code === 'ER_ROW_IS_REFERENCED_2') {
            throw conflict('This skill is referenced by existing records and cannot be deleted');
          }
          throw error;
        }
        if (!result.affectedRows) throw notFound(); return { id: skillId, deleted: true };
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
          const [evidenceRows] = await tx.execute("SELECT id, user_skill_id, review_status, status, redaction_state FROM skill_evidence WHERE id = ? AND user_skill_id = ? AND owner_user_id = ? LIMIT 1 FOR UPDATE", [evidenceId, userSkillId, ownerUserId]);
          const evidence = evidenceRows[0]; if (!evidence || evidence.status !== 'active' || evidence.redaction_state !== 'active') throw notFound();
          if (!['unreviewed', 'needs_revision', 'pending_review'].includes(evidence.review_status)) throw conflict('This evidence cannot be resubmitted for review');
          const [activeShare] = await tx.execute("SELECT id FROM membership_scoped_shares WHERE skill_evidence_id = ? AND organization_id = ? AND share_status = 'active' LIMIT 1 FOR UPDATE", [evidenceId, organizationId]);
          if (activeShare[0]) {
            if (evidence.review_status === 'needs_revision') {
              await tx.execute("UPDATE skill_evidence SET visibility = 'shared_scoped', review_status = 'pending_review', updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND owner_user_id = ? AND review_status = 'needs_revision'", [evidenceId, ownerUserId]);
              return { evidenceId, shareId: String(activeShare[0].id), organizationPublicId: dto.orgId, reviewStatus: 'pending_review', visibility: 'shared_scoped', resubmitted: true };
            }
            throw conflict('This evidence is already shared with the organization');
          }
          const [inserted] = await tx.execute("INSERT INTO membership_scoped_shares (skill_evidence_id, owner_user_id, org_membership_id, organization_id, share_status, shared_at) VALUES (?, ?, ?, ?, 'active', UTC_TIMESTAMP(3))", [evidenceId, ownerUserId, membershipId, organizationId]);
          await tx.execute("UPDATE skill_evidence SET visibility = 'shared_scoped', review_status = 'pending_review', updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND owner_user_id = ?", [evidenceId, ownerUserId]);
          return { evidenceId, shareId: String(inserted.insertId), organizationPublicId: dto.orgId, reviewStatus: 'pending_review', visibility: 'shared_scoped', resubmitted: evidence.review_status === 'needs_revision' };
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
          const [rows] = await tx.execute(
            `SELECT share.id, share.organization_id, se.review_status FROM membership_scoped_shares share
             JOIN skill_evidence se ON se.id = share.skill_evidence_id AND se.user_skill_id = ? AND se.owner_user_id = ?
             WHERE se.id = ? AND share.organization_id = ? AND share.owner_user_id = ? AND share.share_status = 'active' LIMIT 1 FOR UPDATE`,
            [userSkillId, ownerUserId, evidenceId, organizationId, ownerUserId],
          );
          const share = rows[0]; if (!share) throw notFound();
          await tx.execute("UPDATE membership_scoped_shares SET share_status = 'revoked', revoked_at = UTC_TIMESTAMP(3) WHERE id = ? AND owner_user_id = ? AND share_status = 'active'", [share.id, ownerUserId]);
          const [activeShares] = await tx.execute("SELECT id FROM membership_scoped_shares WHERE skill_evidence_id = ? AND share_status = 'active' LIMIT 1", [evidenceId]);
          let nextReviewStatus = share.review_status;
          if (!activeShares[0]) {
            if (share.review_status === 'pending_review') {
              const [priorReviews] = await tx.execute(
                'SELECT assessment_outcome FROM skill_evidence_reviews WHERE skill_evidence_id = ? ORDER BY reviewed_at DESC, id DESC LIMIT 1 FOR SHARE',
                [evidenceId],
              );
              nextReviewStatus = priorReviews[0]?.assessment_outcome ?? 'unreviewed';
              await tx.execute("UPDATE skill_evidence SET visibility = 'private', review_status = ?, updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND owner_user_id = ?", [nextReviewStatus, evidenceId, ownerUserId]);
            } else {
              await tx.execute("UPDATE skill_evidence SET visibility = 'private', updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND owner_user_id = ?", [evidenceId, ownerUserId]);
            }
          }
          return { evidenceId, organizationPublicId: dto.orgId, visibility: activeShares[0] ? 'shared_scoped' : 'private', ...(nextReviewStatus !== undefined ? { reviewStatus: nextReviewStatus } : {}) };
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
          const params = [organizationId, reviewerUserId, reviewerMembershipId, reviewerUserId];
          const cursorClause = decoded ? ' AND (se.created_at > ? OR (se.created_at = ? AND se.id > ?))' : '';
          if (decoded) params.push(decoded[0], decoded[0], decoded[1]);
          params.push(limit + 1);
          const toItem = (row) => ({ evidenceId: String(row.evidence_id), userSkillId: String(row.user_skill_id), title: row.title, evidenceType: row.evidence_type, description: row.description, evidenceUrl: row.evidence_url, completedOn: row.completed_on, reviewStatus: row.review_status, createdAt: row.created_at, skill: { name: row.skill_name, proficiencyLevel: row.proficiency_level, verificationStatus: row.verification_status }, owner: { publicId: row.owner_public_id, displayName: row.owner_display_name } });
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
          if (list) {
            const found = await runListQuery(tx, select, params.slice(0, -1), list);
            return { items: found.rows.map(toItem), pagination: found.pagination };
          }
          const [rows] = await tx.execute(`${select}
              ORDER BY se.created_at ASC, se.id ASC LIMIT ?`, params);
          const mapped = rows.map(toItem);
          const page = buildCursorPage(mapped, limit, (item) => [toCursorTimestamp(item.createdAt), item.evidenceId]);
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
          const [rows] = await tx.execute(
            `SELECT se.id, se.user_skill_id, se.owner_user_id, se.review_status, se.status, se.redaction_state, se.evidence_url,
                    share.org_membership_id, us.verification_status
               FROM skill_evidence se
               JOIN membership_scoped_shares share ON share.skill_evidence_id = se.id AND share.owner_user_id = se.owner_user_id
               JOIN user_skills us ON us.id = se.user_skill_id AND us.owner_user_id = se.owner_user_id
               JOIN users owner ON owner.id = se.owner_user_id AND owner.status = 'active'
               JOIN org_memberships owner_om ON owner_om.id = share.org_membership_id AND owner_om.organization_id = share.organization_id AND owner_om.user_id = share.owner_user_id AND owner_om.status = 'active'
              WHERE se.id = ? AND share.organization_id = ? AND share.share_status = 'active'
                AND se.status = 'active' AND se.redaction_state = 'active' LIMIT 1 FOR UPDATE`, [evidenceId, organizationId],
          );
          const evidence = rows[0]; if (!evidence) throw notFound();
          if (String(evidence.owner_user_id) === String(reviewerUserId)) throw new AppError({ statusCode: 403, code: 'SELF_VERIFY_FORBIDDEN', message: 'Evidence owners cannot review their own evidence' });
          if (evidence.review_status !== 'pending_review') throw conflict('Evidence is not awaiting review');
          if (!await hasReviewerAssignment(tx, { organizationId, reviewerUserId, ownerUserId: evidence.owner_user_id, ownerMembershipId: evidence.org_membership_id, lock: true })) throw forbidden();
          await tx.execute('INSERT INTO skill_evidence_reviews (skill_evidence_id, user_skill_id, owner_user_id, reviewer_user_id, organization_id, evidence_url_snapshot, assessment_outcome, reviewer_comment, reviewed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(3))', [evidenceId, evidence.user_skill_id, evidence.owner_user_id, reviewerUserId, organizationId, evidence.evidence_url, dto.outcome, dto.notes ?? null]);
          await tx.execute('UPDATE skill_evidence SET review_status = ?, updated_at = UTC_TIMESTAMP(3) WHERE id = ?', [dto.outcome, evidenceId]);
          if (dto.outcome === 'approved') await tx.execute("UPDATE user_skills SET verification_status = 'verified', last_verified_at = UTC_TIMESTAMP(3), updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND owner_user_id = ?", [evidence.user_skill_id, evidence.owner_user_id]);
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
        if (list) {
          const found = await runListQuery(tx, select, params.slice(0, -1), list);
          return { items: found.rows.map(mapGoal), pagination: found.pagination };
        }
        const [rows] = await tx.execute(`${select}
            ORDER BY g.is_primary DESC, g.updated_at DESC, g.id DESC LIMIT ?`, params);
        const page = buildCursorPage(rows.map(mapGoal), limit, (item) => [item.isPrimary ? 1 : 0, toCursorTimestamp(item.updatedAt), item.id]);
        return paginated ? page : page.items;
      });
    },
    async createGoal({ authContext, payload }) {
      const ownerUserId = requireOwner(authContext);
      const dto = parseCareerGoalCreateBody(payload);
      const targetDate = dateOrNull(dto.targetDate);
      return dbGateway.withTransaction(async (tx) => {
        await lockOwner(tx, authContext);
        const [roles] = await tx.execute("SELECT id, name FROM canonical_roles WHERE id = ? AND status = 'active' LIMIT 1", [dto.canonicalRoleId]);
        if (!roles[0]) throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'Choose an active canonical role' });
        const isPrimary = dto.isPrimary ?? false;
        const status = dto.status ?? 'active';
        if (isPrimary && status === 'active') await tx.execute("UPDATE career_goals SET is_primary = 0, updated_at = UTC_TIMESTAMP(3) WHERE owner_user_id = ? AND status = 'active' AND is_primary = 1", [ownerUserId]);
        const [result] = await tx.execute(
          `INSERT INTO career_goals (owner_user_id, canonical_role_id, title, current_level, target_date, weekly_time_budget_hours, is_primary, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [ownerUserId, dto.canonicalRoleId, roles[0].name, dto.currentLevel ?? null, targetDate, dto.weeklyTimeBudget ?? null, isPrimary ? 1 : 0, status],
        );
        const row = await getOwnerGoal(tx, ownerUserId, String(result.insertId));
        return mapGoal(row);
      });
    },
    async patchGoal({ authContext, goalId: rawGoalId, payload }) {
      const ownerUserId = requireOwner(authContext);
      const goalId = positiveId(rawGoalId);
      const dto = parseCareerGoalPatchBody(payload);
      if (dto.targetDate !== undefined) dateOrNull(dto.targetDate);
      return dbGateway.withTransaction(async (tx) => {
        await lockOwner(tx, authContext);
        const current = await getOwnerGoal(tx, ownerUserId, goalId, true);
        if (!current) throw notFound();
        const willBeActivePrimary = (dto.status ?? current.status) === 'active' && (dto.isPrimary ?? Boolean(current.is_primary));
        if (willBeActivePrimary) await tx.execute("UPDATE career_goals SET is_primary = 0, updated_at = UTC_TIMESTAMP(3) WHERE owner_user_id = ? AND status = 'active' AND is_primary = 1 AND id <> ?", [ownerUserId, goalId]);
        const fields = { currentLevel: 'current_level', targetDate: 'target_date', weeklyTimeBudget: 'weekly_time_budget_hours', isPrimary: 'is_primary', status: 'status' };
        const entries = Object.entries(dto);
        await tx.execute(`UPDATE career_goals SET ${entries.map(([key]) => `${fields[key]} = ?`).join(', ')}, updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND owner_user_id = ?`, [...entries.map(([key, value]) => key === 'isPrimary' ? (value ? 1 : 0) : value), goalId, ownerUserId]);
        return mapGoal(await getOwnerGoal(tx, ownerUserId, goalId));
      });
    },
    async deleteGoal({ authContext, goalId: rawGoalId }) {
      const ownerUserId = requireOwner(authContext); const goalId = positiveId(rawGoalId);
      return dbGateway.withTransaction(async (tx) => {
        await lockOwner(tx, authContext);
        const [roadmaps] = await tx.execute('SELECT id FROM roadmaps WHERE career_goal_id = ? AND owner_user_id = ? LIMIT 1 FOR SHARE', [goalId, ownerUserId]);
        if (roadmaps[0]) throw conflict('Delete or detach roadmaps referencing this career goal before deleting it');
        let result;
        try {
          [result] = await tx.execute('DELETE FROM career_goals WHERE id = ? AND owner_user_id = ?', [goalId, ownerUserId]);
        } catch (error) {
          if (error?.errno === 1451 || error?.code === 'ER_ROW_IS_REFERENCED_2') {
            throw conflict('This career goal is referenced by existing roadmaps and cannot be deleted');
          }
          throw error;
        }
        if (result.affectedRows === 0) throw notFound();
        return { id: goalId, deleted: true };
      });
    },
    async listRoadmaps({ query = undefined, authContext, pagination = null, paginated = false }) {
      const ownerUserId = requireOwner(authContext);
      const { limit, cursor } = normalizeServicePagination(pagination);
      const list = parseListQuery(query, ROADMAP_LIST);
      const decoded = decodeCursor(cursor, (tuple) => tuple.length === 2 && isTimestampCursorValue(tuple[0]) && isPositiveIdString(tuple[1]));
      return dbGateway.withTransaction(async (tx) => {
        const params = [ownerUserId];
        const cursorClause = decoded ? ' AND (updated_at < ? OR (updated_at = ? AND id < ?))' : '';
        if (decoded) params.push(decoded[0], decoded[0], decoded[1]);
        params.push(limit + 1);
        const select = `SELECT id, career_goal_id, title, created_at, updated_at
             FROM roadmaps
            WHERE owner_user_id = ?${cursorClause}`;
        if (list) {
          const found = await runListQuery(tx, select, params.slice(0, -1), list);
          return { items: found.rows.map(mapRoadmap), pagination: found.pagination };
        }
        const [rows] = await tx.execute(`${select}
            ORDER BY updated_at DESC, id DESC LIMIT ?`, params);
        const page = buildCursorPage(rows.map(mapRoadmap), limit, (item) => [toCursorTimestamp(item.updatedAt), item.id]);
        return paginated ? page : page.items;
      });
    },
    async createRoadmap({ authContext, payload }) {
      const ownerUserId = requireOwner(authContext); const dto = parseRoadmapBody(payload);
      return dbGateway.withTransaction(async (tx) => {
        await lockOwner(tx, authContext);
        if (dto.careerGoalId) {
          const [goals] = await tx.execute('SELECT id FROM career_goals WHERE id = ? AND owner_user_id = ? LIMIT 1', [dto.careerGoalId, ownerUserId]);
          if (!goals[0]) throw notFound();
        }
        const [result] = await tx.execute('INSERT INTO roadmaps (owner_user_id, career_goal_id, title) VALUES (?, ?, ?)', [ownerUserId, dto.careerGoalId ?? null, dto.title]);
        const [rows] = await tx.execute('SELECT id, career_goal_id, title, created_at, updated_at FROM roadmaps WHERE id = ? AND owner_user_id = ?', [result.insertId, ownerUserId]);
        return mapRoadmap(rows[0]);
      });
    },
    async patchRoadmap({ authContext, roadmapId: rawId, payload }) {
      const ownerUserId = requireOwner(authContext); const roadmapId = positiveId(rawId); const dto = parseRoadmapPatchBody(payload);
      return dbGateway.withTransaction(async (tx) => {
        await lockOwner(tx, authContext); const current = await getOwnerRoadmap(tx, ownerUserId, roadmapId, true); if (!current) throw notFound();
        if (dto.careerGoalId) {
          const [goals] = await tx.execute('SELECT id FROM career_goals WHERE id = ? AND owner_user_id = ? LIMIT 1', [dto.careerGoalId, ownerUserId]);
          if (!goals[0]) throw notFound();
        }
        await tx.execute('UPDATE roadmaps SET title = ?, career_goal_id = ?, updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND owner_user_id = ?', [dto.title ?? current.title, dto.careerGoalId === undefined ? current.career_goal_id : dto.careerGoalId, roadmapId, ownerUserId]);
        return mapRoadmap(await getOwnerRoadmap(tx, ownerUserId, roadmapId));
      });
    },
    async deleteRoadmap({ authContext, roadmapId: rawId }) {
      const ownerUserId = requireOwner(authContext); const roadmapId = positiveId(rawId);
      return dbGateway.withTransaction(async (tx) => { await lockOwner(tx, authContext); const [result] = await tx.execute('DELETE FROM roadmaps WHERE id = ? AND owner_user_id = ?', [roadmapId, ownerUserId]); if (!result.affectedRows) throw notFound(); return { id: roadmapId, deleted: true }; });
    },
    async listRoadmapItems({ authContext, roadmapId: rawId, pagination = null, paginated = false }) {
      const ownerUserId = requireOwner(authContext);
      const roadmapId = positiveId(rawId);
      const { limit, cursor } = normalizeServicePagination(pagination);
      const decoded = decodeCursor(cursor, (tuple) => tuple.length === 2 && isNonNegativeInt(tuple[0]) && isPositiveIdString(tuple[1]));
      return dbGateway.withTransaction(async (tx) => {
        if (!await getOwnerRoadmap(tx, ownerUserId, roadmapId)) throw notFound();
        const params = [roadmapId];
        const cursorClause = decoded ? ' AND (ri.item_order > ? OR (ri.item_order = ? AND ri.id > ?))' : '';
        if (decoded) params.push(decoded[0], decoded[0], decoded[1]);
        params.push(limit + 1);
        const [rows] = await tx.execute(
          `SELECT ri.id, ri.canonical_skill_id, cs.name AS skill_name, ri.title, ri.item_order, ri.priority, ri.due_date, ri.status, ri.created_at, ri.updated_at
             FROM roadmap_items ri LEFT JOIN canonical_skills cs ON cs.id = ri.canonical_skill_id
            WHERE ri.roadmap_id = ?${cursorClause}
            ORDER BY ri.item_order ASC, ri.id ASC LIMIT ?`, params,
        );
        const page = buildCursorPage(rows.map(mapRoadmapItem), limit, (item) => [item.displayOrder, item.id]);
        return paginated ? page : page.items;
      });
    },
    async createRoadmapItem({ authContext, roadmapId: rawId, payload }) {
      const ownerUserId = requireOwner(authContext); const roadmapId = positiveId(rawId); const dto = parseRoadmapItemBody(payload); dateOrNull(dto.dueDate);
      return dbGateway.withTransaction(async (tx) => {
        await lockOwner(tx, authContext); if (!await getOwnerRoadmap(tx, ownerUserId, roadmapId, true)) throw notFound();
        if (dto.canonicalSkillId) { const [skills] = await tx.execute("SELECT id FROM canonical_skills WHERE id = ? AND status IN ('active', 'deprecated') LIMIT 1", [dto.canonicalSkillId]); if (!skills[0]) throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'Choose a canonical skill' }); }
        const [rows] = await tx.execute('SELECT COALESCE(MAX(item_order), 0) AS last_order FROM roadmap_items WHERE roadmap_id = ? FOR UPDATE', [roadmapId]);
        const itemOrder = Number(rows[0]?.last_order ?? 0) + 1;
        if (itemOrder > 65535) throw conflict('This roadmap has reached its item limit');
        const [result] = await tx.execute('INSERT INTO roadmap_items (roadmap_id, canonical_skill_id, title, item_order, priority, due_date, status) VALUES (?, ?, ?, ?, ?, ?, ?)', [roadmapId, dto.canonicalSkillId ?? null, dto.title, itemOrder, dto.priority ?? 'medium', dto.dueDate ?? null, dto.status ?? 'not_started']);
        const [items] = await tx.execute('SELECT ri.id, ri.canonical_skill_id, cs.name AS skill_name, ri.title, ri.item_order, ri.priority, ri.due_date, ri.status, ri.created_at, ri.updated_at FROM roadmap_items ri LEFT JOIN canonical_skills cs ON cs.id = ri.canonical_skill_id WHERE ri.id = ? AND ri.roadmap_id = ?', [result.insertId, roadmapId]); return mapRoadmapItem(items[0]);
      });
    },
    async patchRoadmapItem({ authContext, roadmapId: rawRoadmapId, itemId: rawItemId, payload }) {
      const ownerUserId = requireOwner(authContext); const roadmapId = positiveId(rawRoadmapId); const itemId = positiveId(rawItemId); const dto = parseRoadmapItemPatchBody(payload); if (dto.dueDate !== undefined) dateOrNull(dto.dueDate);
      return dbGateway.withTransaction(async (tx) => {
        await lockOwner(tx, authContext); if (!await getOwnerRoadmap(tx, ownerUserId, roadmapId, true)) throw notFound();
        const fields = { canonicalSkillId: 'canonical_skill_id', title: 'title', priority: 'priority', dueDate: 'due_date', status: 'status' }; const entries = Object.entries(dto);
        const [result] = await tx.execute(`UPDATE roadmap_items SET ${entries.map(([key]) => `${fields[key]} = ?`).join(', ')}, updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND roadmap_id = ?`, [...entries.map(([, value]) => value), itemId, roadmapId]);
        if (!result.affectedRows) throw notFound(); const [rows] = await tx.execute('SELECT ri.id, ri.canonical_skill_id, cs.name AS skill_name, ri.title, ri.item_order, ri.priority, ri.due_date, ri.status, ri.created_at, ri.updated_at FROM roadmap_items ri LEFT JOIN canonical_skills cs ON cs.id = ri.canonical_skill_id WHERE ri.id = ? AND ri.roadmap_id = ?', [itemId, roadmapId]); return mapRoadmapItem(rows[0]);
      });
    },
    async deleteRoadmapItem({ authContext, roadmapId: rawRoadmapId, itemId: rawItemId }) {
      const ownerUserId = requireOwner(authContext); const roadmapId = positiveId(rawRoadmapId); const itemId = positiveId(rawItemId);
      return dbGateway.withTransaction(async (tx) => { await lockOwner(tx, authContext); if (!await getOwnerRoadmap(tx, ownerUserId, roadmapId, true)) throw notFound(); const [rows] = await tx.execute('SELECT item_order FROM roadmap_items WHERE id = ? AND roadmap_id = ? FOR UPDATE', [itemId, roadmapId]); if (!rows[0]) throw notFound(); await tx.execute('DELETE FROM roadmap_items WHERE id = ? AND roadmap_id = ?', [itemId, roadmapId]); await tx.execute('UPDATE roadmap_items SET item_order = item_order - 1, updated_at = UTC_TIMESTAMP(3) WHERE roadmap_id = ? AND item_order > ?', [roadmapId, rows[0].item_order]); return { id: itemId, deleted: true }; });
    },
    async reorderRoadmapItems({ authContext, roadmapId: rawRoadmapId, payload }) {
      const ownerUserId = requireOwner(authContext); const roadmapId = positiveId(rawRoadmapId); const dto = parseReorderBody(payload);
      return dbGateway.withTransaction(async (tx) => {
        await lockOwner(tx, authContext); if (!await getOwnerRoadmap(tx, ownerUserId, roadmapId, true)) throw notFound();
        const [rows] = await tx.execute('SELECT id FROM roadmap_items WHERE roadmap_id = ? ORDER BY item_order ASC, id ASC FOR UPDATE', [roadmapId]);
        if (rows.length !== dto.itemIds.length || rows.some((row) => !dto.itemIds.includes(String(row.id)))) throw conflict('The roadmap changed; reload items before reordering');
        const cases = dto.itemIds.map(() => 'WHEN ? THEN ?').join(' '); const params = dto.itemIds.flatMap((id, index) => [id, index + 1]);
        await tx.execute(`UPDATE roadmap_items SET item_order = CASE id ${cases} ELSE item_order END, updated_at = UTC_TIMESTAMP(3) WHERE roadmap_id = ?`, [...params, roadmapId]);
        return { itemIds: dto.itemIds };
      });
    },
    async listJournals({ query = undefined, authContext, pagination = null, paginated = false }) {
      const ownerUserId = requireOwner(authContext);
      const { limit, cursor } = normalizeServicePagination(pagination);
      const list = parseListQuery(query, JOURNAL_LIST);
      const decoded = decodeCursor(cursor, (tuple) => tuple.length === 2 && isTimestampCursorValue(tuple[0]) && isPositiveIdString(tuple[1]));
      return dbGateway.withTransaction(async (tx) => {
        const params = [ownerUserId];
        const cursorClause = decoded ? ' AND (created_at < ? OR (created_at = ? AND id < ?))' : '';
        if (decoded) params.push(decoded[0], decoded[0], decoded[1]);
        params.push(limit + 1);
        const select = `SELECT id, title, body, is_private, created_at, updated_at
             FROM learning_journals
            WHERE owner_user_id = ?${cursorClause}`;
        if (list) {
          const found = await runListQuery(tx, select, params.slice(0, -1), list);
          return { items: found.rows.map(mapJournal), pagination: found.pagination };
        }
        const [rows] = await tx.execute(`${select}
            ORDER BY created_at DESC, id DESC LIMIT ?`, params);
        const page = buildCursorPage(rows.map(mapJournal), limit, (item) => [toCursorTimestamp(item.createdAt), item.id]);
        return paginated ? page : page.items;
      });
    },
    async createJournal({ authContext, payload }) {
      const ownerUserId = requireOwner(authContext); const dto = parseJournalBody(payload);
      return dbGateway.withTransaction(async (tx) => { await lockOwner(tx, authContext); const [result] = await tx.execute('INSERT INTO learning_journals (owner_user_id, title, body, is_private) VALUES (?, ?, ?, 1)', [ownerUserId, dto.title, dto.body]); const [rows] = await tx.execute('SELECT id, title, body, is_private, created_at, updated_at FROM learning_journals WHERE id = ? AND owner_user_id = ?', [result.insertId, ownerUserId]); return mapJournal(rows[0]); });
    },
    async patchJournal({ authContext, journalId: rawId, payload }) {
      const ownerUserId = requireOwner(authContext); const journalId = positiveId(rawId); const dto = parseJournalPatchBody(payload);
      return dbGateway.withTransaction(async (tx) => { await lockOwner(tx, authContext); const entries = Object.entries(dto); const columns = { title: 'title', body: 'body' }; const [result] = await tx.execute(`UPDATE learning_journals SET ${entries.map(([key]) => `${columns[key]} = ?`).join(', ')}, updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND owner_user_id = ?`, [...entries.map(([, value]) => value), journalId, ownerUserId]); if (!result.affectedRows) throw notFound(); const [rows] = await tx.execute('SELECT id, title, body, is_private, created_at, updated_at FROM learning_journals WHERE id = ? AND owner_user_id = ?', [journalId, ownerUserId]); return mapJournal(rows[0]); });
    },
    async deleteJournal({ authContext, journalId: rawId }) {
      const ownerUserId = requireOwner(authContext); const journalId = positiveId(rawId);
      return dbGateway.withTransaction(async (tx) => { await lockOwner(tx, authContext); const [result] = await tx.execute('DELETE FROM learning_journals WHERE id = ? AND owner_user_id = ?', [journalId, ownerUserId]); if (!result.affectedRows) throw notFound(); return { id: journalId, deleted: true }; });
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
          const [journalProbe] = await tx.execute(
            'SELECT id FROM learning_journals WHERE id = ? AND owner_user_id = ? LIMIT 1',
            [journalId, ownerUserId],
          );
          if (!journalProbe[0]) throw notFound();
          const [granteeUserRows] = await tx.execute(
            "SELECT id, status, email_verified_at FROM users WHERE id = ? LIMIT 1 FOR SHARE",
            [dto.granteeUserId],
          );
          const granteeUser = granteeUserRows[0];
          if (!granteeUser || granteeUser.status !== 'active' || granteeUser.email_verified_at === null) throw forbidden();
          const [granteeMembershipRows] = await tx.execute(
            "SELECT id, status FROM org_memberships WHERE organization_id = ? AND user_id = ? LIMIT 1 FOR SHARE",
            [organizationId, dto.granteeUserId],
          );
          const granteeMembership = granteeMembershipRows[0];
          if (!granteeMembership || granteeMembership.status !== 'active') throw forbidden();
          const [granteeRoleRows] = await tx.execute(
            "SELECT role_code FROM membership_roles WHERE org_membership_id = ? AND status = 'active' AND role_code IN ('instructor', 'mentor') LIMIT 1 FOR SHARE",
            [granteeMembership.id],
          );
          if (!granteeRoleRows[0]) throw forbidden();
          const [journalRows] = await tx.execute(
            'SELECT id FROM learning_journals WHERE id = ? AND owner_user_id = ? LIMIT 1 FOR UPDATE',
            [journalId, ownerUserId],
          );
          if (!journalRows[0]) throw notFound();
          const [existing] = await tx.execute(
            "SELECT id FROM consent_records WHERE owner_user_id = ? AND grantee_user_id = ? AND learning_journal_id = ? AND org_scope_id = ? AND status = 'active' LIMIT 1 FOR UPDATE",
            [ownerUserId, dto.granteeUserId, journalId, organizationId],
          );
          if (existing[0]) throw conflict('An active consent already exists for this journal and recipient');
          const [inserted] = await tx.execute(
            "INSERT INTO consent_records (owner_user_id, grantee_user_id, learning_journal_id, org_scope_id, purpose_code, status, granted_at) VALUES (?, ?, ?, ?, ?, 'active', UTC_TIMESTAMP(3))",
            [ownerUserId, dto.granteeUserId, journalId, organizationId, dto.purpose],
          );
          return {
            consentId: String(inserted.insertId),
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
        const [userRows] = await tx.execute(
          'SELECT id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ? LIMIT 1 FOR UPDATE',
          [ownerUserId],
        );
        const user = userRows[0];
        if (!user || user.status !== 'active') throw forbidden();
        if (
          authContext.tokenVersion !== undefined &&
          normalizeTokenVersionDecimal(user.token_version) !== normalizeTokenVersionDecimal(authContext.tokenVersion)
        ) {
          throw new AppError({ statusCode: 401, code: 'TOKEN_VERSION_STALE', message: 'Session token version is stale' });
        }
        const [rows] = await tx.execute(
          'SELECT id, status, org_scope_id FROM consent_records WHERE id = ? AND owner_user_id = ? LIMIT 1 FOR UPDATE',
          [consentId, ownerUserId],
        );
        if (!rows[0]) throw notFound();
        if (rows[0].status === 'active') {
          await tx.execute(
            "UPDATE consent_records SET status = 'revoked', revoked_at = UTC_TIMESTAMP(3) WHERE id = ? AND owner_user_id = ? AND status = 'active'",
            [consentId, ownerUserId],
          );
          await recordGrowthAudit(tx, {
            requestId,
            actorUserId: ownerUserId,
            organizationId: rows[0].org_scope_id,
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
        const [journal] = await tx.execute('SELECT id FROM learning_journals WHERE id = ? AND owner_user_id = ? LIMIT 1', [journalId, ownerUserId]);
        if (!journal[0]) throw notFound();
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
            ORDER BY c.granted_at DESC, c.id DESC LIMIT ?`, params,
        );
        const mapped = rows.map((row) => ({ consentId: String(row.id), grantee: { publicId: row.grantee_public_id, displayName: row.grantee_display_name }, organizationPublicId: row.organization_public_id, purpose: row.purpose_code, status: row.status, grantedAt: row.granted_at, revokedAt: row.revoked_at }));
        const page = buildCursorPage(mapped, limit, (item) => [toCursorTimestamp(item.grantedAt), item.consentId]);
        return paginated ? page : page.items;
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
          const row = rows[0];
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
