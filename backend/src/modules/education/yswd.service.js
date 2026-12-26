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
import { assertNoBannedKeys } from './suppression-solver.js';
import { SHARE_CODES, hasActiveShare } from '../trust-governance/share-grants.js';
import { hasInternalOrgRole } from '../trust-governance/permission-policy.js';
import { educationRepository } from './education.repository.js';

/**
 * Exact 4-state ENUM matching db/migrations/010_selected_v1_progress_and_proposals.sql (you_said_we_did_items.status).
 */

export const YSWD_STATES = Object.freeze([
  'received',
  'under_review',
  'action_taken',
  'not_implemented',
]);

const YSWD_STATE_SET = new Set(YSWD_STATES);
const ACTION_REASON_REQUIRED_STATES = new Set(['action_taken', 'not_implemented']);

const LIST_ALLOWED_ROLES = Object.freeze(['learner', 'instructor', 'mentor', 'employer', 'org_admin']);
const MUTATE_ALLOWED_ROLES = Object.freeze(['instructor', 'org_admin']);

function assertValidYswdStatus(status, ErrorClass) {
  if (typeof status !== 'string' || !YSWD_STATE_SET.has(status)) {
    fail(
      422,
      'VALIDATION_ERROR',
      'Invalid You Said-We Did status',
      [{ field: 'status', issue: 'INVALID_STATUS', message: `Allowed: ${YSWD_STATES.join(', ')}` }],
      ErrorClass,
    );
  }
  return status;
}

/**
 * Strictly non-PII DTO projection: never exposes published_by_user_id or updated_by_user_id.
 */
function toYswdDto(row) {
  return Object.freeze({
    id: String(row.id),
    organizationId: String(row.organization_id),
    cohortId: row.cohort_id === null || row.cohort_id === undefined ? null : String(row.cohort_id),
    improvementProposalId: row.improvement_proposal_id === null || row.improvement_proposal_id === undefined
      ? null
      : String(row.improvement_proposal_id),
    summaryHeadline: row.summary_headline,
    status: row.status,
    actionOrReason: row.action_or_reason ?? null,
    publishedAt: row.published_at ?? null,
    updatedAt: row.updated_at ?? null,
  });
}

async function assertScopedReferences({ tx, organizationId, cohortId, improvementProposalId, repository, ErrorClass }) {
  if (cohortId !== null) {
    const cohortRow = await repository.findCohortIdForShare(tx, { cohortId, organizationId });
    if (!cohortRow) {
      fail(404, 'RESOURCE_NOT_FOUND', 'Cohort resource not found', undefined, ErrorClass);
    }
  }
  if (improvementProposalId !== null) {
    const proposal = await repository.findProposalScopeForShare(tx, {
      proposalId: improvementProposalId,
      organizationId,
    });
    if (!proposal) {
      fail(404, 'RESOURCE_NOT_FOUND', 'Improvement proposal not found', undefined, ErrorClass);
    }
    const normalizedCohortId = cohortId === null ? null : String(cohortId);
    const proposalCohortId = proposal.cohort_id === null || proposal.cohort_id === undefined
      ? null
      : String(proposal.cohort_id);
    if (proposalCohortId !== normalizedCohortId) {
      fail(
        422,
        'VALIDATION_ERROR',
        'Improvement proposal does not belong to the requested cohort scope',
        [{ field: 'improvementProposalId', issue: 'PROPOSAL_COHORT_MISMATCH', message: 'Proposal cohort does not match cohortId' }],
        ErrorClass,
      );
    }
  }
}

/**
 * You Said-We Did Service.
 * Zero external npm dependencies; inject AppError for Express runtime integration.
 * Enforces 4-state ENUM, mandatory actionOrReason for action_taken / not_implemented (chk_yswd_action_reason),
 * org/cohort/proposal scoping, employer read-only, and strictly non-PII DTOs.
 */
export function createYswdService({
  dbGateway = null,
  runInTransaction = null,
  auditWriter = null,
  repository = educationRepository,
  AppError = EducationError,
} = {}) {
  const withTx = createTransactionRunner({ dbGateway, runInTransaction });

  return Object.freeze({
    async list({ authContext, organizationId, query = {} }) {
      const statusFilter = query.status ? assertValidYswdStatus(query.status, AppError) : null;
      const cohortFilter = normalizeOptionalPositiveId(query.cohortId, 'cohortId', AppError);
      const proposalFilter = normalizeOptionalPositiveId(
        query.improvementProposalId ?? query.proposalId,
        'improvementProposalId',
        AppError,
      );

      return withTx(async (tx) => {
        const auth = await authorizeOrgMemberInTx({
          tx,
          authContext,
          organizationId,
          allowedRoles: LIST_ALLOWED_ROLES,
          isMutation: false,
          repository,
          AppError,
        });

        if (!hasInternalOrgRole(auth.roles) && !(await hasActiveShare(tx, { organizationId: auth.organizationId, membershipId: auth.membershipId, shareCode: SHARE_CODES.PUBLISHED_OUTCOMES }))) {
          fail(403, 'REPORT_NOT_SHARED', 'The organization has not shared its published outcomes with you', undefined, AppError);
        }

        const restrictToMemberCohortsForMembershipId = auth.roles.some((role) => ['instructor', 'mentor', 'org_admin'].includes(role))
          ? null
          : auth.membershipId;

        const { rows, pagination } = await repository.listYswdItems(tx, {
          organizationId: auth.organizationId,
          statusFilter,
          cohortFilter,
          proposalFilter,
          restrictToMemberCohortsForMembershipId,
          query,
        });
        return Object.freeze(withPagination(rows.map(toYswdDto), pagination));
      });
    },

    async create({ authContext, organizationId, payload = {}, requestId = null }) {
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        fail(422, 'VALIDATION_ERROR', 'YSWD payload must be an object', undefined, AppError);
      }
      assertNoBannedKeys(payload, { ErrorClass: AppError, context: 'you_said_we_did payload' });

      const summaryHeadline = normalizeTextField(payload.summaryHeadline ?? payload.topicSummary, {
        fieldName: 'summaryHeadline',
        maxLength: 200,
        required: true,
        ErrorClass: AppError,
      });
      const status = payload.status !== undefined ? assertValidYswdStatus(payload.status, AppError) : 'received';
      const actionOrReason = normalizeTextField(payload.actionOrReason, {
        fieldName: 'actionOrReason',
        maxLength: 2000,
        required: ACTION_REASON_REQUIRED_STATES.has(status),
        ErrorClass: AppError,
      });
      const cohortId = normalizeOptionalPositiveId(payload.cohortId, 'cohortId', AppError);
      const improvementProposalId = normalizeOptionalPositiveId(
        payload.improvementProposalId ?? payload.proposalId,
        'improvementProposalId',
        AppError,
      );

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

        await assertScopedReferences({
          tx,
          organizationId: auth.organizationId,
          cohortId,
          improvementProposalId,
          repository,
          ErrorClass: AppError,
        });

        const itemId = await repository.insertYswdItem(tx, {
          organizationId: auth.organizationId,
          cohortId,
          improvementProposalId,
          summaryHeadline,
          status,
          actionOrReason,
          actorUserId: auth.actorUserId,
        });
        if (!itemId) {
          fail(500, 'INTERNAL_ERROR', 'Failed to obtain created YSWD item identifier', undefined, AppError);
        }

        await recordEducationAudit({
          auditWriter,
          tx,
          requestId,
          actorUserId: auth.actorUserId,
          organizationId: auth.organizationId,
          actionCode: 'EDU_YSWD_CREATED',
          targetType: 'you_said_we_did_item',
          targetRef: itemId,
          outcome: 'success',
          metadata: {
            status,
            hasCohortScope: cohortId !== null,
            hasProposalLink: improvementProposalId !== null,
          },
        });

        return Object.freeze({
          id: itemId,
          organizationId: auth.organizationId,
          cohortId,
          improvementProposalId,
          summaryHeadline,
          status,
          actionOrReason,
        });
      });
    },

    async update({ authContext, organizationId, itemId, payload = {}, requestId = null }) {
      const id = normalizePositiveId(itemId, 'itemId', AppError);
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        fail(422, 'VALIDATION_ERROR', 'YSWD update payload must be an object', undefined, AppError);
      }
      assertNoBannedKeys(payload, { ErrorClass: AppError, context: 'you_said_we_did update payload' });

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

        const current = await repository.findYswdItemForUpdate(tx, {
          id,
          organizationId: auth.organizationId,
        });
        if (!current) {
          fail(404, 'RESOURCE_NOT_FOUND', 'You Said-We Did item not found', undefined, AppError);
        }

        const nextStatus = payload.status !== undefined
          ? assertValidYswdStatus(payload.status, AppError)
          : current.status;

        const nextHeadline = payload.summaryHeadline !== undefined || payload.topicSummary !== undefined
          ? normalizeTextField(payload.summaryHeadline ?? payload.topicSummary, {
              fieldName: 'summaryHeadline',
              maxLength: 200,
              required: true,
              ErrorClass: AppError,
            })
          : current.summary_headline;

        const nextActionOrReason = payload.actionOrReason !== undefined
          ? normalizeTextField(payload.actionOrReason, {
              fieldName: 'actionOrReason',
              maxLength: 2000,
              required: ACTION_REASON_REQUIRED_STATES.has(nextStatus),
              ErrorClass: AppError,
            })
          : current.action_or_reason ?? null;

        if (ACTION_REASON_REQUIRED_STATES.has(nextStatus) && !nextActionOrReason) {
          fail(
            422,
            'VALIDATION_ERROR',
            `actionOrReason is required when status is ${nextStatus}`,
            [{ field: 'actionOrReason', issue: 'REQUIRED', message: `actionOrReason required for ${nextStatus}` }],
            AppError,
          );
        }

        const nextCohortId = payload.cohortId !== undefined
          ? normalizeOptionalPositiveId(payload.cohortId, 'cohortId', AppError)
          : (current.cohort_id === null || current.cohort_id === undefined ? null : String(current.cohort_id));

        const scopedCohorts = Array.from(new Set([
          current.cohort_id === null || current.cohort_id === undefined ? null : String(current.cohort_id),
          nextCohortId,
        ].filter(Boolean)));
        if (scopedCohorts.length > 0 && !auth.isOrgAdmin && auth.isInstructor) {
          await assertInstructorCohortAssignmentsInTx({
            tx,
            organizationId: auth.organizationId,
            actorUserId: auth.actorUserId,
            cohortIds: scopedCohorts,
            repository,
            AppError,
          });
        }

        const nextProposalId = payload.improvementProposalId !== undefined || payload.proposalId !== undefined
          ? normalizeOptionalPositiveId(
              payload.improvementProposalId ?? payload.proposalId,
              'improvementProposalId',
              AppError,
            )
          : (current.improvement_proposal_id === null || current.improvement_proposal_id === undefined
            ? null
            : String(current.improvement_proposal_id));

        await assertScopedReferences({
          tx,
          organizationId: auth.organizationId,
          cohortId: nextCohortId,
          improvementProposalId: nextProposalId,
          repository,
          ErrorClass: AppError,
        });

        await repository.updateYswdItem(tx, {
          id,
          organizationId: auth.organizationId,
          cohortId: nextCohortId,
          improvementProposalId: nextProposalId,
          summaryHeadline: nextHeadline,
          status: nextStatus,
          actionOrReason: nextActionOrReason,
          actorUserId: auth.actorUserId,
        });

        await recordEducationAudit({
          auditWriter,
          tx,
          requestId,
          actorUserId: auth.actorUserId,
          organizationId: auth.organizationId,
          actionCode: 'EDU_YSWD_UPDATED',
          targetType: 'you_said_we_did_item',
          targetRef: id,
          outcome: 'success',
          metadata: {
            previousStatus: current.status,
            newStatus: nextStatus,
            hasCohortScope: nextCohortId !== null,
            hasProposalLink: nextProposalId !== null,
          },
        });

        return Object.freeze({
          id,
          organizationId: auth.organizationId,
          cohortId: nextCohortId,
          improvementProposalId: nextProposalId,
          summaryHeadline: nextHeadline,
          status: nextStatus,
          actionOrReason: nextActionOrReason,
        });
      });
    },
  });
}
