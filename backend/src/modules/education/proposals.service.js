import { withPagination } from '../../shared/list-query.js';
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
import { educationRepository } from './education.repository.js';

/**
 * Exact 8-state ENUM matching db/migrations/010_selected_v1_progress_and_proposals.sql (improvement_proposals.status).
 */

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

async function assertSnapshotLinkable({ tx, organizationId, cohortId, snapshotId, repository, ErrorClass }) {
  const snapshot = await repository.findSnapshotForShare(tx, { snapshotId, organizationId });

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

async function assertActiveOrgOwnerInTx({ tx, organizationId, ownerUserId, repository, ErrorClass }) {
  if (ownerUserId === null || ownerUserId === undefined) return;
  const row = await repository.findActiveOrgOwnerForShare(tx, { organizationId, ownerUserId });
  if (!row) {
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
async function independentApprovals(tx, { organizationId, proposalId, ownerUserId, repository }) {
  const rows = await repository.findIndependentProposalReviewsForShare(tx, { organizationId, proposalId });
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
  repository = educationRepository,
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
          repository,
          AppError,
        });

        const { rows, pagination } = await repository.listProposals(tx, {
          organizationId: auth.organizationId,
          statusFilter,
          cohortFilter,
          query,
        });
        return Object.freeze(withPagination(rows.map(toProposalDto), pagination));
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
          repository,
          AppError,
        });

        const row = await repository.findProposalById(tx, { id, organizationId: auth.organizationId });
        if (!row) {
          fail(404, 'RESOURCE_NOT_FOUND', 'Improvement proposal not found', undefined, AppError);
        }
        return toProposalDto(row);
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
          repository,
          AppError,
        });

        if (cohortId) {
          const cohortRow = await repository.findCohortIdForShare(tx, {
            cohortId,
            organizationId: auth.organizationId,
          });
          if (!cohortRow) {
            fail(404, 'RESOURCE_NOT_FOUND', 'Cohort resource not found', undefined, AppError);
          }
        }

        if (snapshotId !== null) {
          await assertSnapshotLinkable({
            tx,
            organizationId: auth.organizationId,
            cohortId,
            snapshotId,
            repository,
            ErrorClass: AppError,
          });
        }

        if (ownerUserId !== null) {
          await assertActiveOrgOwnerInTx({
            tx,
            organizationId: auth.organizationId,
            ownerUserId,
            repository,
            ErrorClass: AppError,
          });
        }

        const proposalId = await repository.insertProposal(tx, {
          organizationId: auth.organizationId,
          cohortId,
          snapshotId,
          ownerUserId,
          title,
          problemSummary,
          evidenceSummary,
          createdByUserId: auth.actorUserId,
        });
        if (!proposalId) {
          fail(500, 'INTERNAL_ERROR', 'Failed to obtain created proposal identifier', undefined, AppError);
        }

        await repository.insertProposalUpdate(tx, {
          proposalId,
          authorUserId: auth.actorUserId,
          previousStatus: null,
          newStatus: 'draft',
          noteText,
        });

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
        const auth = await authorizeOrgMemberInTx({ tx, authContext, organizationId, allowedRoles: MUTATE_ALLOWED_ROLES, isMutation: true, repository, AppError });
        const current = await repository.findProposalForReviewUpdate(tx, { id, organizationId: auth.organizationId });
        if (!current) fail(404, 'RESOURCE_NOT_FOUND', 'Improvement proposal not found', undefined, AppError);
        if (current.cohort_id != null && !auth.isOrgAdmin && auth.isInstructor) {
          await assertInstructorCohortAssignmentsInTx({ tx, organizationId: auth.organizationId, actorUserId: auth.actorUserId, cohortIds: [String(current.cohort_id)], repository, AppError });
        }
        if (current.created_by_user_id != null) fail(409, 'STATE_CONFLICT', 'This proposal has a recorded author and follows the normal approval', undefined, AppError);
        if (current.status !== 'under_review') fail(409, 'INVALID_STATE_TRANSITION', 'Only a proposal under review is reviewed', undefined, AppError);
        const actor = String(auth.actorUserId);
        const touched = await repository.findProposalUpdateByAuthor(tx, { proposalId: id, authorUserId: auth.actorUserId });
        if (decision !== 'recuse' && (touched.length > 0 || String(current.owner_user_id ?? '') === actor)) {
          fail(403, 'RECUSAL_REQUIRED', 'Someone who worked on this proposal or runs it does not review it', undefined, AppError);
        }
        try {
          await repository.insertProposalReview(tx, { proposalId: id, reviewerUserId: auth.actorUserId, decision, reason });
        } catch (error) {
          if (error?.code === 'ER_DUP_ENTRY' || error?.errno === 1062) fail(409, 'ALREADY_DECIDED', 'You have already reviewed this proposal', undefined, AppError);
          throw error;
        }
        await recordEducationAudit({
          auditWriter, tx, requestId, actorUserId: auth.actorUserId, organizationId: auth.organizationId,
          actionCode: 'EDU_PROPOSAL_REVIEWED', targetType: 'improvement_proposal', targetRef: id, outcome: 'success',
          metadata: { decision },
        });
        const reviewers = await independentApprovals(tx, { organizationId: auth.organizationId, proposalId: id, ownerUserId: current.owner_user_id, repository });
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
          repository,
          AppError,
        });

        const current = await repository.findProposalForUpdate(tx, { id, organizationId: auth.organizationId });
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
            repository,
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
            repository,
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
            repository,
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
            const reviewers = await independentApprovals(tx, { organizationId: auth.organizationId, proposalId: id, ownerUserId: lifecycle.ownerUserId, repository });
            if (reviewers === null) fail(409, 'STATE_CONFLICT', 'A reviewer has rejected this proposal', undefined, AppError);
            if (reviewers.length < LEGACY_REVIEWS_REQUIRED) {
              fail(409, 'TWO_REVIEWS_REQUIRED', 'This proposal has no recorded author and needs two independent reviews', undefined, AppError);
            }
            if (!reviewers.includes(actor)) fail(403, 'RECUSAL_REQUIRED', 'One of the two reviewers has to approve this proposal', undefined, AppError);
          }
        }

        await repository.updateProposal(tx, {
          id,
          organizationId: auth.organizationId,
          status: nextStatus,
          aggregateSnapshotId: effectiveSnapshotId,
          ownerUserId: lifecycle.ownerUserId,
          decisionReason: lifecycle.decisionReason,
          implementationNote: lifecycle.implementationNote,
          outcomeSummary: lifecycle.outcomeSummary,
        });

        await repository.insertProposalUpdate(tx, {
          proposalId: id,
          authorUserId: auth.actorUserId,
          previousStatus: current.status,
          newStatus: nextStatus,
          noteText,
        });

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
