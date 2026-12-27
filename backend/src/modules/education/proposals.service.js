import { withPagination } from '../../shared/list-query.js';
import { EducationError, fail } from './education-errors.js';
import { createNotificationWriter } from '../notifications/notification.writer.js';
import {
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

// The person a proposal is given to may be a learner or mentor; they see and act on that proposal only.
const READ_ALLOWED_ROLES = Object.freeze(['learner', 'mentor', 'instructor', 'org_admin']);
const MUTATE_ALLOWED_ROLES = Object.freeze(['instructor', 'org_admin']);
const OWNER_STEPS = new Set(['in_progress', 'implemented']);
const OWNER_CHANGE_STATES = new Set(['draft', 'under_review', 'approved', 'deferred', 'in_progress']);
const PROGRESS_STATES = new Set(['in_progress']);

const isStaff = (auth) => auth.isOrgAdmin || auth.isInstructor;
const ownedBy = (row, auth) => row.owner_user_id != null && String(row.owner_user_id) === String(auth.actorUserId);

/** The cohorts an instructor works with; null when the person is not limited to any (organization admin). */
async function staffCohortScope(tx, auth, repository) {
  if (auth.isOrgAdmin) return null;
  if (!auth.isInstructor) return new Set();
  const rows = await repository.findActiveInstructorCohortIdsForShare(tx, { organizationId: auth.organizationId, actorUserId: auth.actorUserId });
  return new Set(rows.map((row) => String(row.cohort_id)));
}

const inScope = (scope, cohortId) => scope === null || (cohortId != null && scope.has(String(cohortId)));

function assertStaffFor(scope, row, AppError) {
  if (!inScope(scope, row.cohort_id)) {
    fail(403, 'FORBIDDEN', 'Only an organization admin, or an instructor of this cohort, may do this', undefined, AppError);
  }
}

/** What this person may do with this proposal now. The screen shows these and nothing else. */
function actionsFor(row, auth, scope) {
  const staff = inScope(scope, row.cohort_id);
  const owner = ownedBy(row, auth);
  const author = row.created_by_user_id != null && String(row.created_by_user_id) === String(auth.actorUserId);
  const actions = [];
  if (staff && row.status === 'draft') actions.push('submit');
  if (staff && row.status === 'under_review') {
    if (!author && !owner) actions.push('approve');
    if (row.created_by_user_id == null) actions.push('review');
    actions.push('reject', 'defer');
  }
  if (owner && row.status === 'approved') actions.push('start');
  if (owner && row.status === 'in_progress') actions.push('progress', 'complete');
  if (staff && (row.status === 'approved' || row.status === 'in_progress')) actions.push('defer');
  if (staff && row.status === 'implemented' && !owner) actions.push('review_outcome');
  if (staff && row.status === 'deferred') actions.push('resubmit');
  if (auth.isOrgAdmin && OWNER_CHANGE_STATES.has(row.status)) actions.push('change_owner');
  return actions;
}

function parseSnapshotPayload(value) {
  if (value == null) return null;
  return typeof value === 'string' ? JSON.parse(value) : value;
}

function toSnapshotDto(row) {
  return Object.freeze({
    id: String(row.id),
    reportCode: row.report_catalogue_code,
    periodBucket: row.period_bucket_key,
    savedAt: row.computed_at ?? null,
    contributors: Number(row.distinct_contributors_count),
    metrics: parseSnapshotPayload(row.metrics_payload_json),
  });
}

/** Adds to a proposal what its card shows: owner name, saved figures, history, and this person's actions. */
async function describeProposals(tx, { rows, auth, scope, repository }) {
  const ids = rows.map((row) => String(row.id));
  const snapshotIds = rows.map((row) => row.aggregate_snapshot_id).filter((value) => value != null).map(String);
  const ownerIds = rows.map((row) => row.owner_user_id).filter((value) => value != null).map(String);
  const [snapshots, updates, names] = await Promise.all([
    snapshotIds.length ? repository.findSnapshotsByIds(tx, { organizationId: auth.organizationId, ids: snapshotIds }) : [],
    ids.length ? repository.listProposalUpdates(tx, { proposalIds: ids }) : [],
    ownerIds.length ? repository.findUserNames(tx, { userIds: ownerIds }) : [],
  ]);
  const snapshotById = new Map(snapshots.map((row) => [String(row.id), toSnapshotDto(row)]));
  const nameById = new Map(names.map((row) => [String(row.id), row.display_name]));
  return rows.map((row) => Object.freeze({
    ...toProposalDto(row),
    ownerName: row.owner_user_id == null ? null : (nameById.get(String(row.owner_user_id)) ?? null),
    isOwner: ownedBy(row, auth),
    actions: Object.freeze(actionsFor(row, auth, scope)),
    snapshot: snapshotById.get(String(row.aggregate_snapshot_id)) ?? null,
    history: Object.freeze(updates.filter((update) => String(update.improvement_proposal_id) === String(row.id)).map((update) => Object.freeze({
      previousStatus: update.previous_status ?? null,
      status: update.new_status,
      note: update.note_text,
      authorName: update.display_name ?? null,
      at: update.created_at ?? null,
    }))),
  }));
}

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
    cohortName: row.cohort_name ?? null,
    aggregateSnapshotId: row.aggregate_snapshot_id === null || row.aggregate_snapshot_id === undefined
      ? null
      : String(row.aggregate_snapshot_id),
    ownerUserId: row.owner_user_id === null || row.owner_user_id === undefined ? null : String(row.owner_user_id),
    title: row.title,
    problemSummary: row.problem_summary,
    evidenceSummary: row.evidence_summary,
    status: row.status,
    // an older proposal with no recorded author needs two reviews before it can be approved.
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
  notifier = createNotificationWriter(),
  AppError = EducationError,
} = {}) {
  const withTx = createTransactionRunner({ dbGateway, runInTransaction });

  async function tell(tx, auth, event, to, proposalId, params = {}) {
    await notifier.notify(tx, { event, to, actorUserId: auth.actorUserId, organizationId: auth.organizationId, subjectRef: proposalId, params });
  }

  async function staffOf(tx, auth, cohortId) {
    const rows = await repository.findProposalStaffUserIds(tx, { organizationId: auth.organizationId, cohortId });
    return rows.map((row) => String(row.user_id));
  }

  async function notifyTransition(tx, auth, { proposal, status, ownerUserId, title }) {
    const author = proposal.created_by_user_id == null ? null : String(proposal.created_by_user_id);
    const owner = ownerUserId == null ? null : String(ownerUserId);
    if (status === 'under_review') {
      const approvers = (await staffOf(tx, auth, proposal.cohort_id)).filter((id) => id !== author && id !== owner);
      await tell(tx, auth, 'PROPOSAL_WAITING', approvers, proposal.id, { title });
      return;
    }
    if (status === 'approved' || status === 'rejected' || status === 'deferred') {
      await tell(tx, auth, 'PROPOSAL_DECIDED', [author, status === 'approved' ? null : owner], proposal.id, { title, status });
    } else if (status === 'implemented') {
      await tell(tx, auth, 'PROPOSAL_DONE', (await staffOf(tx, auth, proposal.cohort_id)).filter((id) => id !== owner), proposal.id, { title });
    } else {
      await tell(tx, auth, 'PROPOSAL_UPDATED', [author, owner], proposal.id, { title });
    }
  }

  async function audit(tx, auth, requestId, actionCode, proposalId, metadata) {
    await recordEducationAudit({
      auditWriter, tx, requestId, actorUserId: auth.actorUserId, organizationId: auth.organizationId,
      actionCode, targetType: 'improvement_proposal', targetRef: proposalId, outcome: 'success', metadata,
    });
  }

  return Object.freeze({
    /** The owner notes what has been done so far; the status stays. */
    async addProgress({ authContext, organizationId, proposalId, payload = {}, requestId = null }) {
      const id = normalizePositiveId(proposalId, 'proposalId', AppError);
      assertNoBannedKeys(payload, { ErrorClass: AppError, context: 'improvement proposal progress payload' });
      const noteText = normalizeTextField(payload.noteText, { fieldName: 'noteText', maxLength: 1500, required: true, ErrorClass: AppError });
      return withTx(async (tx) => {
        const auth = await authorizeOrgMemberInTx({ tx, authContext, organizationId, allowedRoles: READ_ALLOWED_ROLES, isMutation: true, repository, AppError });
        const current = await repository.findProposalForUpdate(tx, { id, organizationId: auth.organizationId });
        if (!current) fail(404, 'RESOURCE_NOT_FOUND', 'Improvement proposal not found', undefined, AppError);
        if (!ownedBy(current, auth)) fail(403, 'PROPOSAL_OWNER_ONLY', 'Only the person in charge records progress', undefined, AppError);
        if (!PROGRESS_STATES.has(current.status)) fail(409, 'INVALID_STATE_TRANSITION', 'Progress is recorded while the proposal is being carried out', undefined, AppError);
        await repository.insertProposalUpdate(tx, { proposalId: id, authorUserId: auth.actorUserId, previousStatus: current.status, newStatus: current.status, noteText });
        await audit(tx, auth, requestId, 'EDU_PROPOSAL_PROGRESS_RECORDED', id, { status: current.status });
        await tell(tx, auth, 'PROPOSAL_UPDATED', [current.created_by_user_id], id, { title: current.title });
        return Object.freeze({ id, status: current.status });
      });
    },

    /** An organization admin puts someone else in charge. */
    async changeOwner({ authContext, organizationId, proposalId, payload = {}, requestId = null }) {
      const id = normalizePositiveId(proposalId, 'proposalId', AppError);
      const ownerUserId = normalizePositiveId(payload.ownerUserId, 'ownerUserId', AppError);
      return withTx(async (tx) => {
        const auth = await authorizeOrgMemberInTx({ tx, authContext, organizationId, allowedRoles: ['org_admin'], isMutation: true, repository, AppError });
        const current = await repository.findProposalForUpdate(tx, { id, organizationId: auth.organizationId });
        if (!current) fail(404, 'RESOURCE_NOT_FOUND', 'Improvement proposal not found', undefined, AppError);
        if (!OWNER_CHANGE_STATES.has(current.status)) fail(409, 'INVALID_STATE_TRANSITION', 'The person in charge can no longer be changed', undefined, AppError);
        if (ownedBy(current, { actorUserId: ownerUserId })) fail(409, 'STATE_CONFLICT', 'This person is already in charge', undefined, AppError);
        await assertActiveOrgOwnerInTx({ tx, organizationId: auth.organizationId, ownerUserId, repository, ErrorClass: AppError });
        await repository.updateProposal(tx, {
          id, organizationId: auth.organizationId, status: current.status,
          aggregateSnapshotId: current.aggregate_snapshot_id, ownerUserId,
          decisionReason: current.decision_reason, implementationNote: current.implementation_note, outcomeSummary: current.outcome_summary,
        });
        await audit(tx, auth, requestId, 'EDU_PROPOSAL_OWNER_CHANGED', id, { status: current.status });
        await tell(tx, auth, 'PROPOSAL_ASSIGNED', [ownerUserId], id, { title: current.title });
        return Object.freeze({ id, ownerUserId, status: current.status });
      });
    },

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

        const scope = await staffCohortScope(tx, auth, repository);
        const { rows, pagination } = await repository.listProposals(tx, {
          organizationId: auth.organizationId,
          statusFilter,
          cohortFilter,
          visibleTo: scope === null ? null : { userId: auth.actorUserId, cohortIds: [...scope] },
          query,
        });
        return Object.freeze(withPagination(await describeProposals(tx, { rows, auth, scope, repository }), pagination));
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
        const scope = await staffCohortScope(tx, auth, repository);
        if (!row || !(inScope(scope, row.cohort_id) || ownedBy(row, auth))) {
          fail(404, 'RESOURCE_NOT_FOUND', 'Improvement proposal not found', undefined, AppError);
        }
        return (await describeProposals(tx, { rows: [row], auth, scope, repository }))[0];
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
      const writtenEvidence = normalizeTextField(payload.evidenceSummary, {
        fieldName: 'evidenceSummary',
        maxLength: 2000,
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

        // The saved figures are the evidence; written evidence is needed only when there are none.
        if (snapshotId === null && !writtenEvidence) {
          fail(422, 'VALIDATION_ERROR', 'Attach saved figures or describe the evidence', [{ field: 'evidenceSummary', issue: 'REQUIRED' }], AppError);
        }
        const evidenceSummary = writtenEvidence ?? '';
        if (!cohortId && !auth.isOrgAdmin) {
          fail(403, 'FORBIDDEN', 'An instructor writes proposals for one of their cohorts', undefined, AppError);
        }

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
        if (ownerUserId !== null) await tell(tx, auth, 'PROPOSAL_ASSIGNED', [ownerUserId], proposalId, { title });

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

    /** One person's recorded opinion on an older proposal whose author is unknown. */
    async review({ authContext, organizationId, proposalId, payload = {}, requestId = null }) {
      const id = normalizePositiveId(proposalId, 'proposalId', AppError);
      const decision = payload?.decision;
      if (!REVIEW_DECISIONS.has(decision)) fail(422, 'VALIDATION_ERROR', 'Review decision is invalid', [{ field: 'decision', issue: 'INVALID' }], AppError);
      const reason = normalizeTextField(payload.reason, { fieldName: 'reason', maxLength: 500, required: true, ErrorClass: AppError });

      return withTx(async (tx) => {
        const auth = await authorizeOrgMemberInTx({ tx, authContext, organizationId, allowedRoles: MUTATE_ALLOWED_ROLES, isMutation: true, repository, AppError });
        const current = await repository.findProposalForReviewUpdate(tx, { id, organizationId: auth.organizationId });
        if (!current) fail(404, 'RESOURCE_NOT_FOUND', 'Improvement proposal not found', undefined, AppError);
        assertStaffFor(await staffCohortScope(tx, auth, repository), current, AppError);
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
          allowedRoles: READ_ALLOWED_ROLES,
          isMutation: true,
          repository,
          AppError,
        });

        const current = await repository.findProposalForUpdate(tx, { id, organizationId: auth.organizationId });
        const scope = await staffCohortScope(tx, auth, repository);
        if (!current || !(isStaff(auth) || ownedBy(current, auth))) {
          fail(404, 'RESOURCE_NOT_FOUND', 'Improvement proposal not found', undefined, AppError);
        }

        const cohortId = current.cohort_id === null || current.cohort_id === undefined
          ? null
          : String(current.cohort_id);
        // Carrying out the work belongs to the person in charge; every other step belongs to staff.
        if (OWNER_STEPS.has(nextStatus)) {
          if (!ownedBy(current, auth)) fail(403, 'PROPOSAL_OWNER_ONLY', 'Only the person in charge records progress', undefined, AppError);
        } else {
          assertStaffFor(scope, current, AppError);
        }
        if (nextStatus === 'outcome_reviewed' && ownedBy(current, auth)) {
          fail(403, 'RECUSAL_REQUIRED', 'Someone other than the person in charge reviews the outcome', undefined, AppError);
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

        const ownerChanged = lifecycle.ownerUserId !== (current.owner_user_id == null ? null : String(current.owner_user_id));
        // The person approving names who carries it out; later only an organization admin changes that.
        if (ownerChanged && current.owner_user_id != null && nextStatus !== 'approved' && !auth.isOrgAdmin) {
          fail(403, 'FORBIDDEN', 'Only an organization admin changes the person in charge', undefined, AppError);
        }

        if (lifecycle.ownerUserId !== null) {
          await assertActiveOrgOwnerInTx({
            tx,
            organizationId: auth.organizationId,
            ownerUserId: lifecycle.ownerUserId,
            repository,
            ErrorClass: AppError,
          });
        }

        // nobody approves a proposal they wrote or are put in charge of. An older proposal with no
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
        if (ownerChanged && lifecycle.ownerUserId !== null) await tell(tx, auth, 'PROPOSAL_ASSIGNED', [lifecycle.ownerUserId], id, { title: current.title });
        await notifyTransition(tx, auth, { proposal: current, status: nextStatus, ownerUserId: lifecycle.ownerUserId, title: current.title });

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
