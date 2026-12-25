import { parseListQuery, runListQuery, withPagination } from '../../shared/list-query.js';
import { EducationError, fail } from './education-errors.js';
import {
  assertInstructorCohortAssignmentsInTx,
  authorizeOrgMemberInTx,
  createTransactionRunner,
  normalizeOptionalPositiveId,
  normalizePositiveId,
  normalizeTextField,
  recordEducationAudit,
} from './education-authz.js';
import { MIN_DISTINCT_CONTRIBUTORS, assertNoBannedKeys } from './suppression-solver.js';

/**
 * Exact 8-state ENUM matching db/migrations/010_selected_v1_progress_and_proposals.sql (improvement_proposals.status).
 */
const LIST_SPEC = Object.freeze({ search: ['title', 'problem_summary'], sorts: { createdAt: 'created_at', updatedAt: 'updated_at', title: 'title', status: 'status' }, defaultSort: 'createdAt', defaultOrder: 'desc', tiebreak: 'id' });

export const PROPOSAL_STATES = Object.freeze([
  'draft',
  'under_review',
  'approved',
  'rejected',
  'deferred',
  'in_progress',
  'implemented',
  'outcome_reviewed',
]);

const PROPOSAL_STATE_SET = new Set(PROPOSAL_STATES);

export const PROPOSAL_TRANSITIONS = Object.freeze({
  draft: Object.freeze(['under_review']),
  under_review: Object.freeze(['approved', 'rejected', 'deferred']),
  approved: Object.freeze(['in_progress', 'deferred']),
  rejected: Object.freeze([]),
  deferred: Object.freeze(['under_review', 'draft']),
  in_progress: Object.freeze(['implemented', 'deferred']),
  implemented: Object.freeze(['outcome_reviewed']),
  outcome_reviewed: Object.freeze([]),
});

const READ_ALLOWED_ROLES = Object.freeze(['instructor', 'org_admin']);
const MUTATE_ALLOWED_ROLES = Object.freeze(['instructor', 'org_admin']);

function assertValidStatus(status, ErrorClass) {
  if (typeof status !== 'string' || !PROPOSAL_STATE_SET.has(status)) {
    fail(
      422,
      'VALIDATION_ERROR',
      'Invalid improvement proposal status',
      [{ field: 'status', issue: 'INVALID_STATUS', message: `Allowed: ${PROPOSAL_STATES.join(', ')}` }],
      ErrorClass,
    );
  }
  return status;
}

function toProposalDto(row) {
  return Object.freeze({
    id: String(row.id),
    organizationId: String(row.organization_id),
    cohortId: row.cohort_id === null || row.cohort_id === undefined ? null : String(row.cohort_id),
    aggregateSnapshotId: row.aggregate_snapshot_id === null || row.aggregate_snapshot_id === undefined
      ? null
      : String(row.aggregate_snapshot_id),
    ownerUserId: row.owner_user_id === null || row.owner_user_id === undefined ? null : String(row.owner_user_id),
    title: row.title,
    problemSummary: row.problem_summary,
    evidenceSummary: row.evidence_summary,
    status: row.status,
    // D6: an older proposal with no recorded author needs two reviews before it can be approved.
    authorKnown: row.created_by_user_id !== null && row.created_by_user_id !== undefined,
    approvingReviews: Number(row.approving_reviews ?? 0),
    decisionReason: row.decision_reason ?? null,
    implementationNote: row.implementation_note ?? null,
    outcomeSummary: row.outcome_summary ?? null,
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null,
  });
}

async function assertSnapshotLinkable({ tx, organizationId, cohortId, snapshotId, ErrorClass }) {
  const [rows] = await tx.execute(
    `SELECT id, organization_id, cohort_id, distinct_contributors_count, suppression_state
     FROM aggregate_snapshots
     WHERE id = ? AND organization_id = ?
     LIMIT 1 FOR SHARE`,
    [snapshotId, organizationId],
  );
  const snapshot = rows?.[0] ?? null;

  if (
    !snapshot
    || snapshot.suppression_state !== 'visible'
    || Number(snapshot.distinct_contributors_count) < MIN_DISTINCT_CONTRIBUTORS
  ) {
    fail(
      422,
      'SUPPRESSED_COHORT_CANNOT_LINK',
      'Cannot link proposal to a suppressed, ineligible, or missing aggregate snapshot',
      undefined,
      ErrorClass,
    );
  }

  // Enforce DDL composite FK fk_ip_org_cohort_snapshot (organization_id, cohort_id, aggregate_snapshot_id).
  if (cohortId !== null) {
    const snapCohortId = snapshot.cohort_id === null || snapshot.cohort_id === undefined
      ? null
      : String(snapshot.cohort_id);
    if (snapCohortId !== String(cohortId)) {
      fail(
        422,
        'SUPPRESSED_COHORT_CANNOT_LINK',
        'Snapshot cohort scope does not match proposal cohort',
        undefined,
        ErrorClass,
      );
    }
  }

  return snapshot;
}

async function assertActiveOrgOwnerInTx({ tx, organizationId, ownerUserId, ErrorClass }) {
  if (ownerUserId === null || ownerUserId === undefined) return;
  const [rows] = await tx.execute(
    `SELECT 1 FROM org_memberships om JOIN users u ON u.id = om.user_id
      WHERE om.organization_id = ? AND om.user_id = ? AND om.status = 'active' AND u.status = 'active'
      AND EXISTS (SELECT 1 FROM membership_roles mr WHERE mr.org_membership_id = om.id AND mr.status = 'active' AND mr.role_code IN ('learner', 'instructor', 'mentor', 'org_admin'))
      LIMIT 1 FOR SHARE`,
    [organizationId, ownerUserId],
  );
  if (!rows?.[0]) {
    fail(
      422,
      'VALIDATION_ERROR',
      'ownerUserId must reference an active member of the organization',
      [{ field: 'ownerUserId', issue: 'OWNER_NOT_ACTIVE_ORG_MEMBER', message: 'User is not an active member of this organization' }],
      ErrorClass,
    );
  }
}

/**
 * Validate mandatory lifecycle fields matching DDL chk_ip_lifecycle_notes and transition rules.
 */
function resolveLifecycleFields({ nextStatus, currentRow, payload, ErrorClass }) {
  const ownerUserId = payload.ownerUserId !== undefined
    ? normalizeOptionalPositiveId(payload.ownerUserId, 'ownerUserId', ErrorClass)
    : (currentRow?.owner_user_id !== undefined && currentRow?.owner_user_id !== null
      ? String(currentRow.owner_user_id)
      : null);

  const decisionReason = payload.decisionReason !== undefined
    ? normalizeTextField(payload.decisionReason, { fieldName: 'decisionReason', maxLength: 500, ErrorClass })
    : (currentRow?.decision_reason ?? null);

  const implementationNote = payload.implementationNote !== undefined
    ? normalizeTextField(payload.implementationNote, { fieldName: 'implementationNote', maxLength: 1500, ErrorClass })
    : (currentRow?.implementation_note ?? null);

  const outcomeSummary = payload.outcomeSummary !== undefined
    ? normalizeTextField(payload.outcomeSummary, { fieldName: 'outcomeSummary', maxLength: 1500, ErrorClass })
    : (currentRow?.outcome_summary ?? null);

  if ((nextStatus === 'approved' || nextStatus === 'in_progress') && !ownerUserId) {
    fail(
      422,
      'VALIDATION_ERROR',
      `ownerUserId is required when transitioning proposal to ${nextStatus}`,
      [{ field: 'ownerUserId', issue: 'REQUIRED', message: `ownerUserId required for ${nextStatus}` }],
      ErrorClass,
    );
  }
  if ((nextStatus === 'rejected' || nextStatus === 'deferred') && !decisionReason) {
    fail(
      422,
      'VALIDATION_ERROR',
      `decisionReason is required when transitioning proposal to ${nextStatus}`,
      [{ field: 'decisionReason', issue: 'REQUIRED', message: `decisionReason required for ${nextStatus}` }],
      ErrorClass,
    );
  }
  if ((nextStatus === 'implemented' || nextStatus === 'outcome_reviewed') && !implementationNote) {
    fail(
      422,
      'VALIDATION_ERROR',
      `implementationNote is required when transitioning proposal to ${nextStatus}`,
      [{ field: 'implementationNote', issue: 'REQUIRED', message: `implementationNote required for ${nextStatus}` }],
      ErrorClass,
    );
  }
  if (nextStatus === 'outcome_reviewed' && !outcomeSummary) {
    fail(
      422,
      'VALIDATION_ERROR',
      'outcomeSummary is required when transitioning proposal to outcome_reviewed',
      [{ field: 'outcomeSummary', issue: 'REQUIRED', message: 'outcomeSummary required for outcome_reviewed' }],
      ErrorClass,
    );
  }

  return {
    ownerUserId,
    decisionReason,
    implementationNote,
    outcomeSummary,
  };
}

const LEGACY_REVIEWS_REQUIRED = 2;
const REVIEW_DECISIONS = new Set(['approve', 'reject', 'recuse']);

/**
 * Reviewers whose approval still counts now: still active staff of the organization and not the person
 * running the proposal. Null when any of them rejected it.
 */
async function independentApprovals(tx, { organizationId, proposalId, ownerUserId }) {
  const [rows] = await tx.execute(
    `SELECT r.reviewer_user_id AS reviewerId, r.decision FROM proposal_reviews r
      WHERE r.improvement_proposal_id = ? AND EXISTS (
        SELECT 1 FROM org_memberships om
          JOIN users u ON u.id = om.user_id AND u.status = 'active'
          JOIN membership_roles mr ON mr.org_membership_id = om.id AND mr.status = 'active' AND mr.role_code IN ('instructor', 'org_admin')
         WHERE om.organization_id = ? AND om.user_id = r.reviewer_user_id AND om.status = 'active')
      FOR SHARE`,
    [proposalId, organizationId],
  );
  if (rows.some((row) => row.decision === 'reject')) return null;
  return rows.filter((row) => row.decision === 'approve' && String(row.reviewerId) !== String(ownerUserId ?? '')).map((row) => String(row.reviewerId));
}

/**
 * Improvement Proposals Service.
 * Zero external npm dependencies; inject AppError for Express runtime integration.
 * Enforces 8-state machine, snapshot >= 10 visible guard, mandatory lifecycle fields,
 * atomic writes to improvement_proposals + proposal_updates + audit_logs. Staff only.
 */
export function createImprovementProposalsService({
  dbGateway = null,
  runInTransaction = null,
  auditWriter = null,
  AppError = EducationError,
} = {}) {
  const withTx = createTransactionRunner({ dbGateway, runInTransaction });

  return Object.freeze({
    async list({ authContext, organizationId, query = {} }) {
      const statusFilter = query.status ? assertValidStatus(query.status, AppError) : null;
      const cohortFilter = normalizeOptionalPositiveId(query.cohortId, 'cohortId', AppError);

      return withTx(async (tx) => {
        const auth = await authorizeOrgMemberInTx({
          tx,
          authContext,
          organizationId,
          allowedRoles: READ_ALLOWED_ROLES,
          isMutation: false,
          AppError,
        });

        const conditions = ['organization_id = ?'];
        const params = [auth.organizationId];
        if (statusFilter) {
          conditions.push('status = ?');
          params.push(statusFilter);
        }
        if (cohortFilter) {
          conditions.push('cohort_id = ?');
          params.push(cohortFilter);
        }

        const sql = `SELECT id, organization_id, cohort_id, aggregate_snapshot_id, owner_user_id,
                  created_by_user_id, (SELECT COUNT(*) FROM proposal_reviews r WHERE r.improvement_proposal_id = improvement_proposals.id AND r.decision = 'approve') AS approving_reviews,
                  title, problem_summary, evidence_summary, status,
                  decision_reason, implementation_note, outcome_summary,
                  created_at, updated_at
           FROM improvement_proposals
           WHERE ${conditions.join(' AND ')}`;
        const list = parseListQuery(query, LIST_SPEC);
        const listed = list ? await runListQuery(tx, sql, params, list) : null;
        const rows = listed ? listed.rows : (await tx.execute(`${sql}
           ORDER BY created_at DESC, id DESC`, params))[0];
        return Object.freeze(withPagination((rows ?? []).map(toProposalDto), listed?.pagination));
      });
    },

    async getById({ authContext, organizationId, proposalId }) {
      const id = normalizePositiveId(proposalId, 'proposalId', AppError);
      return withTx(async (tx) => {
        const auth = await authorizeOrgMemberInTx({
          tx,
          authContext,
          organizationId,
          allowedRoles: READ_ALLOWED_ROLES,
          isMutation: false,
          AppError,
        });

        const [rows] = await tx.execute(
          `SELECT id, organization_id, cohort_id, aggregate_snapshot_id, owner_user_id,
                  created_by_user_id, (SELECT COUNT(*) FROM proposal_reviews r WHERE r.improvement_proposal_id = improvement_proposals.id AND r.decision = 'approve') AS approving_reviews,
                  title, problem_summary, evidence_summary, status,
                  decision_reason, implementation_note, outcome_summary,
                  created_at, updated_at
           FROM improvement_proposals
           WHERE id = ? AND organization_id = ?
           LIMIT 1`,
          [id, auth.organizationId],
        );
        if (!rows?.[0]) {
          fail(404, 'RESOURCE_NOT_FOUND', 'Improvement proposal not found', undefined, AppError);
        }
        return toProposalDto(rows[0]);
      });
    },

    async create({ authContext, organizationId, payload = {}, requestId = null }) {
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        fail(422, 'VALIDATION_ERROR', 'Proposal payload must be an object', undefined, AppError);
      }
      assertNoBannedKeys(payload, { ErrorClass: AppError, context: 'improvement proposal payload' });

      const title = normalizeTextField(payload.title, {
        fieldName: 'title',
        maxLength: 200,
        required: true,
        ErrorClass: AppError,
      });
      const problemSummary = normalizeTextField(payload.problemSummary, {
        fieldName: 'problemSummary',
        maxLength: 2000,
        required: true,
        ErrorClass: AppError,
      });
      const evidenceSummary = normalizeTextField(payload.evidenceSummary, {
        fieldName: 'evidenceSummary',
        maxLength: 2000,
        required: true,
        ErrorClass: AppError,
      });
      const cohortId = normalizeOptionalPositiveId(payload.cohortId, 'cohortId', AppError);
      const snapshotId = normalizeOptionalPositiveId(
        payload.aggregateSnapshotId ?? payload.snapshotId,
        'snapshotId',
        AppError,
      );
      const ownerUserId = normalizeOptionalPositiveId(payload.ownerUserId, 'ownerUserId', AppError);
      const noteText = normalizeTextField(payload.noteText, {
        fieldName: 'noteText',
        maxLength: 1500,
        ErrorClass: AppError,
      }) ?? 'Proposal created in draft state';

      return withTx(async (tx) => {
        const auth = await authorizeOrgMemberInTx({
          tx,
          authContext,
          organizationId,
          allowedRoles: MUTATE_ALLOWED_ROLES,
          isMutation: true,
          requiredInstructorCohortIds: cohortId ? [cohortId] : null,
          AppError,
        });

        if (cohortId) {
          const [cohortRows] = await tx.execute(
            'SELECT id FROM cohorts WHERE id = ? AND organization_id = ? LIMIT 1 FOR SHARE',
            [cohortId, auth.organizationId],
          );
          if (!cohortRows?.[0]) {
            fail(404, 'RESOURCE_NOT_FOUND', 'Cohort resource not found', undefined, AppError);
          }
        }

        if (snapshotId !== null) {
          await assertSnapshotLinkable({
            tx,
            organizationId: auth.organizationId,
            cohortId,
            snapshotId,
            ErrorClass: AppError,
          });
        }

        if (ownerUserId !== null) {
          await assertActiveOrgOwnerInTx({
            tx,
            organizationId: auth.organizationId,
            ownerUserId,
            ErrorClass: AppError,
          });
        }

        const [insertResult] = await tx.execute(
          `INSERT INTO improvement_proposals (
             organization_id, cohort_id, aggregate_snapshot_id, owner_user_id,
             title, problem_summary, evidence_summary, status,
             decision_reason, implementation_note, outcome_summary,
             created_at, updated_at, created_by_user_id
           ) VALUES (?, ?, ?, ?, ?, ?, ?, 'draft', NULL, NULL, NULL, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), ?)`,
          [auth.organizationId, cohortId, snapshotId, ownerUserId, title, problemSummary, evidenceSummary, auth.actorUserId],
        );

        const proposalId = insertResult?.insertId !== undefined ? String(insertResult.insertId) : null;
        if (!proposalId) {
          fail(500, 'INTERNAL_ERROR', 'Failed to obtain created proposal identifier', undefined, AppError);
        }

        await tx.execute(
          `INSERT INTO proposal_updates (
             improvement_proposal_id, author_user_id, previous_status, new_status, note_text,
             created_at, updated_at
           ) VALUES (?, ?, NULL, 'draft', ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
          [proposalId, auth.actorUserId, noteText],
        );

        await recordEducationAudit({
          auditWriter,
          tx,
          requestId,
          actorUserId: auth.actorUserId,
          organizationId: auth.organizationId,
          actionCode: 'EDU_PROPOSAL_CREATED',
          targetType: 'improvement_proposal',
          targetRef: proposalId,
          outcome: 'success',
          metadata: {
            newStatus: 'draft',
            hasSnapshotLink: snapshotId !== null,
          },
        });

        return Object.freeze({
          id: proposalId,
          organizationId: auth.organizationId,
          cohortId,
          aggregateSnapshotId: snapshotId,
          ownerUserId,
          title,
          problemSummary,
          evidenceSummary,
          status: 'draft',
          authorKnown: true,
          approvingReviews: 0,
          decisionReason: null,
          implementationNote: null,
          outcomeSummary: null,
        });
      });
    },

    /** D6: one person's recorded opinion on an older proposal whose author is unknown. */
    async review({ authContext, organizationId, proposalId, payload = {}, requestId = null }) {
      const id = normalizePositiveId(proposalId, 'proposalId', AppError);
      const decision = payload?.decision;
      if (!REVIEW_DECISIONS.has(decision)) fail(422, 'VALIDATION_ERROR', 'Review decision is invalid', [{ field: 'decision', issue: 'INVALID' }], AppError);
      const reason = normalizeTextField(payload.reason, { fieldName: 'reason', maxLength: 500, required: true, ErrorClass: AppError });

      return withTx(async (tx) => {
        const auth = await authorizeOrgMemberInTx({ tx, authContext, organizationId, allowedRoles: MUTATE_ALLOWED_ROLES, isMutation: true, AppError });
        const [rows] = await tx.execute(
          'SELECT id, cohort_id, owner_user_id, created_by_user_id, status FROM improvement_proposals WHERE id = ? AND organization_id = ? LIMIT 1 FOR UPDATE',
          [id, auth.organizationId],
        );
        const current = rows?.[0];
        if (!current) fail(404, 'RESOURCE_NOT_FOUND', 'Improvement proposal not found', undefined, AppError);
        if (current.cohort_id != null && !auth.isOrgAdmin && auth.isInstructor) {
          await assertInstructorCohortAssignmentsInTx({ tx, organizationId: auth.organizationId, actorUserId: auth.actorUserId, cohortIds: [String(current.cohort_id)], AppError });
        }
        if (current.created_by_user_id != null) fail(409, 'STATE_CONFLICT', 'This proposal has a recorded author and follows the normal approval', undefined, AppError);
        if (current.status !== 'under_review') fail(409, 'INVALID_STATE_TRANSITION', 'Only a proposal under review is reviewed', undefined, AppError);
        const actor = String(auth.actorUserId);
        const [touched] = await tx.execute(
          'SELECT id FROM proposal_updates WHERE improvement_proposal_id = ? AND author_user_id = ? LIMIT 1',
          [id, auth.actorUserId],
        );
        if (decision !== 'recuse' && (touched.length > 0 || String(current.owner_user_id ?? '') === actor)) {
          fail(403, 'RECUSAL_REQUIRED', 'Someone who worked on this proposal or runs it does not review it', undefined, AppError);
        }
        try {
          await tx.execute(
            'INSERT INTO proposal_reviews (improvement_proposal_id, reviewer_user_id, decision, reason, created_at) VALUES (?, ?, ?, ?, UTC_TIMESTAMP(3))',
            [id, auth.actorUserId, decision, reason],
          );
        } catch (error) {
          if (error?.code === 'ER_DUP_ENTRY' || error?.errno === 1062) fail(409, 'ALREADY_DECIDED', 'You have already reviewed this proposal', undefined, AppError);
          throw error;
        }
        await recordEducationAudit({
          auditWriter, tx, requestId, actorUserId: auth.actorUserId, organizationId: auth.organizationId,
          actionCode: 'EDU_PROPOSAL_REVIEWED', targetType: 'improvement_proposal', targetRef: id, outcome: 'success',
          metadata: { decision },
        });
        const reviewers = await independentApprovals(tx, { organizationId: auth.organizationId, proposalId: id, ownerUserId: current.owner_user_id });
        return Object.freeze({ id, decision, approvingReviews: reviewers?.length ?? 0, reviewsRequired: LEGACY_REVIEWS_REQUIRED, rejected: reviewers === null });
      });
    },

    async transition({ authContext, organizationId, proposalId, payload = {}, requestId = null }) {
      const id = normalizePositiveId(proposalId, 'proposalId', AppError);
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        fail(422, 'VALIDATION_ERROR', 'Transition payload must be an object', undefined, AppError);
      }
      assertNoBannedKeys(payload, { ErrorClass: AppError, context: 'improvement proposal transition payload' });

      const nextStatus = assertValidStatus(payload.status, AppError);
      const requestedSnapshotId = payload.aggregateSnapshotId !== undefined || payload.snapshotId !== undefined
        ? normalizeOptionalPositiveId(payload.aggregateSnapshotId ?? payload.snapshotId, 'snapshotId', AppError)
        : undefined;
      const noteText = normalizeTextField(payload.noteText, {
        fieldName: 'noteText',
        maxLength: 1500,
        ErrorClass: AppError,
      }) ?? `Transitioned to ${nextStatus}`;

      return withTx(async (tx) => {
        const auth = await authorizeOrgMemberInTx({
          tx,
          authContext,
          organizationId,
          allowedRoles: MUTATE_ALLOWED_ROLES,
          isMutation: true,
          AppError,
        });

        const [rows] = await tx.execute(
          `SELECT id, organization_id, cohort_id, aggregate_snapshot_id, owner_user_id,
                  title, problem_summary, evidence_summary, status,
                  decision_reason, implementation_note, outcome_summary,
                  created_at, updated_at, created_by_user_id
           FROM improvement_proposals
           WHERE id = ? AND organization_id = ?
           LIMIT 1 FOR UPDATE`,
          [id, auth.organizationId],
        );
        const current = rows?.[0] ?? null;
        if (!current) {
          fail(404, 'RESOURCE_NOT_FOUND', 'Improvement proposal not found', undefined, AppError);
        }

        const cohortId = current.cohort_id === null || current.cohort_id === undefined
          ? null
          : String(current.cohort_id);
        if (cohortId && !auth.isOrgAdmin && auth.isInstructor) {
          await assertInstructorCohortAssignmentsInTx({
            tx,
            organizationId: auth.organizationId,
            actorUserId: auth.actorUserId,
            cohortIds: [cohortId],
            AppError,
          });
        }

        const allowedNext = PROPOSAL_TRANSITIONS[current.status] ?? [];
        if (!allowedNext.includes(nextStatus)) {
          fail(
            409,
            'INVALID_STATE_TRANSITION',
            `Cannot transition proposal from "${current.status}" to "${nextStatus}"`,
            undefined,
            AppError,
          );
        }


        const effectiveSnapshotId = requestedSnapshotId !== undefined
          ? requestedSnapshotId
          : (current.aggregate_snapshot_id === null || current.aggregate_snapshot_id === undefined
            ? null
            : String(current.aggregate_snapshot_id));

        if (requestedSnapshotId !== undefined && requestedSnapshotId !== null) {
          await assertSnapshotLinkable({
            tx,
            organizationId: auth.organizationId,
            cohortId,
            snapshotId: requestedSnapshotId,
            ErrorClass: AppError,
          });
        }

        const lifecycle = resolveLifecycleFields({
          nextStatus,
          currentRow: current,
          payload,
          ErrorClass: AppError,
        });

        if (lifecycle.ownerUserId !== null) {
          await assertActiveOrgOwnerInTx({
            tx,
            organizationId: auth.organizationId,
            ownerUserId: lifecycle.ownerUserId,
            ErrorClass: AppError,
          });
        }

        // D6: nobody approves a proposal they wrote or are put in charge of. An older proposal with no
        // recorded author needs two independent reviews, and one of those reviewers approves it.
        if (nextStatus === 'approved') {
          const actor = String(auth.actorUserId);
          if ([current.created_by_user_id, current.owner_user_id, lifecycle.ownerUserId].some((value) => value != null && String(value) === actor)) {
            fail(403, 'RECUSAL_REQUIRED', 'Someone who did not write this proposal and does not run it has to approve it', undefined, AppError);
          }
          if (current.created_by_user_id == null) {
            const reviewers = await independentApprovals(tx, { organizationId: auth.organizationId, proposalId: id, ownerUserId: lifecycle.ownerUserId });
            if (reviewers === null) fail(409, 'STATE_CONFLICT', 'A reviewer has rejected this proposal', undefined, AppError);
            if (reviewers.length < LEGACY_REVIEWS_REQUIRED) {
              fail(409, 'TWO_REVIEWS_REQUIRED', 'This proposal has no recorded author and needs two independent reviews', undefined, AppError);
            }
            if (!reviewers.includes(actor)) fail(403, 'RECUSAL_REQUIRED', 'One of the two reviewers has to approve this proposal', undefined, AppError);
          }
        }

        await tx.execute(
          `UPDATE improvement_proposals
           SET status = ?,
               aggregate_snapshot_id = ?,
               owner_user_id = ?,
               decision_reason = ?,
               implementation_note = ?,
               outcome_summary = ?,
               updated_at = UTC_TIMESTAMP(3)
           WHERE id = ? AND organization_id = ?`,
          [
            nextStatus,
            effectiveSnapshotId,
            lifecycle.ownerUserId,
            lifecycle.decisionReason,
            lifecycle.implementationNote,
            lifecycle.outcomeSummary,
            id,
            auth.organizationId,
          ],
        );

        await tx.execute(
          `INSERT INTO proposal_updates (
             improvement_proposal_id, author_user_id, previous_status, new_status, note_text,
             created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
          [id, auth.actorUserId, current.status, nextStatus, noteText],
        );

        await recordEducationAudit({
          auditWriter,
          tx,
          requestId,
          actorUserId: auth.actorUserId,
          organizationId: auth.organizationId,
          actionCode: 'EDU_PROPOSAL_TRANSITIONED',
          targetType: 'improvement_proposal',
          targetRef: id,
          outcome: 'success',
          metadata: {
            previousStatus: current.status,
            newStatus: nextStatus,
            hasSnapshotLink: effectiveSnapshotId !== null,
          },
        });

        return Object.freeze({
          id,
          organizationId: auth.organizationId,
          cohortId,
          aggregateSnapshotId: effectiveSnapshotId,
          ownerUserId: lifecycle.ownerUserId,
          title: current.title,
          problemSummary: current.problem_summary,
          evidenceSummary: current.evidence_summary,
          status: nextStatus,
          decisionReason: lifecycle.decisionReason,
          implementationNote: lifecycle.implementationNote,
          outcomeSummary: lifecycle.outcomeSummary,
        });
      });
    },
  });
}
