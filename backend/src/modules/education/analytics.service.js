import { EducationError, fail } from './education-errors.js';
import {
  authorizeOrgMemberInTx,
  createTransactionRunner,
  normalizeOptionalPositiveId,
  normalizePositiveId,
  recordEducationAudit,
} from './education-authz.js';
import {
  REPORT_CODES,
  assertDisjointPeriodQuery,
  assertRoleAuthorizedForReport,
  evaluateCompositionLedger,
  filterReportFields,
  parseCorrectionVersion,
  parsePeriodBucket,
} from './report-catalogue.js';
import {
  createLearningSupportAggregatePort,
  sanitizeAggregatePortOutput,
} from './learning-support-aggregate.port.js';
import {
  MIN_DISTINCT_CONTRIBUTORS,
  assertNoBannedKeys,
  assertNoCohortMerging,
  buildSnapshotSuppressionState,
  suppressAggregateCells,
} from './suppression-solver.js';
import { SHARE_CODES, hasActiveShare } from '../trust-governance/share-grants.js';
import { educationRepository } from './education.repository.js';

const READ_ALLOWED_ROLES = Object.freeze(['instructor', 'org_admin', 'employer']);
const SNAPSHOT_ALLOWED_ROLES = Object.freeze(['instructor', 'org_admin']);
const FORBIDDEN_SNAPSHOT_CLIENT_FIELDS = Object.freeze([
  'contributorIds',
  'metricsPayload',
  'metrics_payload_json',
  'distinctContributorsCount',
  'distinct_contributors_count',
  'suppressionState',
  'suppression_state',
  'complementarySuppressed',
]);

function normalizeCohortIds(query, ErrorClass) {
  const rawList = [];
  if (query.cohortIds !== undefined && query.cohortIds !== null && query.cohortIds !== '') {
    if (Array.isArray(query.cohortIds)) {
      rawList.push(...query.cohortIds);
    } else if (typeof query.cohortIds === 'string') {
      const trimmed = query.cohortIds.trim();
      if (trimmed === '') {
        fail(
          422,
          'VALIDATION_ERROR',
          'cohortIds must not be blank',
          [{ field: 'cohortIds', issue: 'INVALID_ID', message: 'Expected positive integer id(s)' }],
          ErrorClass,
        );
      }
      const parts = trimmed.split(',');
      for (const part of parts) {
        if (part.trim() === '') {
          fail(
            422,
            'VALIDATION_ERROR',
            'cohortIds contains an empty identifier',
            [{ field: 'cohortIds', issue: 'INVALID_ID', message: 'Expected positive integer id(s)' }],
            ErrorClass,
          );
        }
        rawList.push(part.trim());
      }
    } else if (
      (typeof query.cohortIds === 'number' && Number.isSafeInteger(query.cohortIds))
      || typeof query.cohortIds === 'bigint'
    ) {
      rawList.push(query.cohortIds);
    } else {
      fail(
        422,
        'VALIDATION_ERROR',
        'cohortIds must be a positive integer identifier or array of identifiers',
        [{ field: 'cohortIds', issue: 'INVALID_ID', message: 'Expected positive integer id(s)' }],
        ErrorClass,
      );
    }
  }
  if (query.cohortId !== undefined && query.cohortId !== null && query.cohortId !== '') {
    rawList.push(query.cohortId);
  }
  return Array.from(new Set(rawList.map((id) => normalizePositiveId(id, 'cohortId', ErrorClass))));
}

function assertNoClientDerivedSnapshotFields(payload, ErrorClass) {
  for (const field of FORBIDDEN_SNAPSHOT_CLIENT_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(payload, field)) {
      fail(
        422,
        'VALIDATION_ERROR',
        `Client-supplied field "${field}" is forbidden; snapshot metrics and suppression state are computed server-side`,
        [{ field, issue: 'SERVER_DERIVED_FIELD_FORBIDDEN', message: 'Must not be supplied by client' }],
        ErrorClass,
      );
    }
  }
}

/** How averages are computed. Snapshots saved before this have no mark: they averaged every check-in. */
export const CALCULATION_METHOD = 'per_person';

/**
 * A topic share is taken over the shown topics only: a share of everything would give away how many
 * people are behind the hidden ones.
 */
function shareAmongShown(rawCells, suppressedCells) {
  const rawById = new Map(rawCells.map((cell) => [String(cell.id), cell]));
  const shown = suppressedCells.filter((cell) => !cell.suppressed && cell.metrics !== null).map((cell) => rawById.get(String(cell.id)));
  const totals = new Map();
  for (const raw of shown) totals.set(raw.similarityKey, (totals.get(raw.similarityKey) ?? 0) + raw.contributorIds.length);
  return (id) => {
    const raw = rawById.get(String(id));
    const total = totals.get(raw?.similarityKey) ?? 0;
    return total > 0 ? Number(((raw.contributorIds.length / total) * 100).toFixed(2)) : 0;
  };
}

/** The people behind each cell that is actually shown; a suppressed cell shows nothing. */
function releasedGroups(rawCells, suppressedCells) {
  const shown = new Set(suppressedCells.filter((cell) => !cell.suppressed && cell.metrics !== null).map((cell) => String(cell.id)));
  return rawCells.filter((cell) => shown.has(String(cell.id)) && Array.isArray(cell.contributorIds)).map((cell) => cell.contributorIds);
}

async function loadInstructorAssignedCohortIds({ tx, organizationId, actorUserId, repository, AppError }) {
  const rows = await repository.findActiveInstructorCohortIdsForShare(tx, {
    organizationId,
    actorUserId,
  });
  const cohortIds = Array.from(new Set(rows.map((row) => String(row.cohort_id))));
  if (cohortIds.length === 0) {
    fail(403, 'FORBIDDEN', 'Instructor has no actively assigned cohorts', undefined, AppError);
  }
  return cohortIds;
}

/**
 * Education Analytics Service.
 * Zero external npm dependencies; inject AppError for Express runtime integration.
 * Live aggregates by default; persistProposalSnapshot writes aggregate_snapshots
 * only when an Improvement Proposal requires a fixed reference snapshot.
 * Support aggregate SQL lives inside learning-support-aggregate.port.js (read-only port with output sanitizer).
 * Zero access to learning_journals.
 */
/** Without a ledger nothing may be shown: a report cannot be checked against earlier ones. */
function unavailableLedger(AppError = EducationError) {
  return Object.freeze({ admit: async () => fail(503, 'SERVICE_UNAVAILABLE', 'Aggregate reports are unavailable', undefined, AppError ?? EducationError) });
}

export function createEducationAnalyticsService({
  dbGateway = null,
  runInTransaction = null,
  auditWriter = null,
  learningSupportAggregatePort = null,
  dataProvider = null,
  queryLedger = null,
  compositionLedgerProvider = null,
  repository = educationRepository,
  now = () => new Date(),
  AppError = EducationError,
} = {}) {
  const withTx = createTransactionRunner({ dbGateway, runInTransaction });
  const ledger = queryLedger ?? unavailableLedger(AppError);
  const aggregatePort = learningSupportAggregatePort ?? createLearningSupportAggregatePort({ AppError, repository });
  const loadCellsFn = typeof dataProvider === 'function'
    ? dataProvider
    : async ({ tx, organizationId, reportCode, period, cohortIds, isEmployerOnly }) => {
        const raw = await aggregatePort.getAggregateContributorsAndTopics({
          tx,
          organizationId,
          cohortIds,
          periodStart: period.startUtc,
          periodEnd: period.endUtc,
          reportCode,
          isEmployerOnly,
        });
        return sanitizeAggregatePortOutput(raw, { ErrorClass: AppError });
      };

  async function executeReport({ authContext, organizationId, query = {}, requestId = null }) {
    assertDisjointPeriodQuery(query, { ErrorClass: AppError });
    const period = parsePeriodBucket(query.periodBucket, {
      now: now(),
      requireFinalized: true,
      ErrorClass: AppError,
    });
    const correctionVersion = parseCorrectionVersion(query.correctionVersion, { ErrorClass: AppError });
    const cohortIds = normalizeCohortIds(query, AppError);
    const reportCode = query.reportCode;
    let refusal = null;

    return auditingRefusals(() => refusal, requestId, () => withTx(async (tx) => {
      const auth = await authorizeOrgMemberInTx({
        tx,
        authContext,
        organizationId,
        allowedRoles: READ_ALLOWED_ROLES,
        isMutation: false,
        requiredInstructorCohortIds: cohortIds.length > 0 ? cohortIds : null,
        repository,
        AppError,
      });

      const { isEmployerOnly } = assertRoleAuthorizedForReport(reportCode, auth.roles, { ErrorClass: AppError });
      if (isEmployerOnly && cohortIds.length > 0) {
        fail(403, 'FORBIDDEN', 'Employer role cannot narrow a report to particular classes', undefined, AppError);
      }

      // Block employer from querying cohort-specific internal subsets outside approved comparable reports.
      if (isEmployerOnly && reportCode !== REPORT_CODES.ORG_COMPARABLE_COHORT_PULSE) {
        fail(403, 'FORBIDDEN', 'Employer role is not authorized for this report', undefined, AppError);
      }

      // The employer role alone shows nothing: the organisation has to share the report with this membership.
      if (isEmployerOnly && !(await hasActiveShare(tx, { organizationId: auth.organizationId, membershipId: auth.membershipId, shareCode: SHARE_CODES.COMPARABLE_REPORT }))) {
        fail(403, 'REPORT_NOT_SHARED', 'The organization has not shared this report with you', undefined, AppError);
      }

      // Instructor without org_admin must never bypass instructor_assignments by omitting cohortIds.
      let effectiveCohortIds = cohortIds;
      if (!isEmployerOnly && !auth.isOrgAdmin && auth.isInstructor && effectiveCohortIds.length === 0) {
        effectiveCohortIds = await loadInstructorAssignedCohortIds({
          tx,
          organizationId: auth.organizationId,
          actorUserId: auth.actorUserId,
          repository,
          AppError,
        });
      }

      const loaded = await loadCellsFn({
        tx,
        organizationId: auth.organizationId,
        reportCode,
        period,
        cohortIds: effectiveCohortIds,
        correctionVersion,
        isEmployerOnly,
      });
      const rawCells = Array.isArray(loaded) ? loaded : (loaded?.cells ?? []);
      const similarityKeyByCohort = Array.isArray(loaded) ? null : (loaded?.similarityKeyByCohort ?? null);

      if (cohortIds.length > 1) {
        assertNoCohortMerging({
          cohortIds,
          similarityKeyByCohort,
          ErrorClass: AppError,
        });
      }

      if (typeof compositionLedgerProvider === 'function') {
        const priorQueries = await compositionLedgerProvider({
          tx,
          organizationId: auth.organizationId,
          actorUserId: auth.actorUserId,
          reportCode,
          period,
          cohortIds: effectiveCohortIds,
        });
        const allContributors = [];
        for (const cell of rawCells) {
          if (Array.isArray(cell?.contributorIds)) {
            allContributors.push(...cell.contributorIds);
          }
        }
        evaluateCompositionLedger({
          priorQueries,
          candidateQuery: {
            reportCode,
            cohortIds: effectiveCohortIds,
            period,
            periodBucket: period.key,
            contributorIds: allContributors,
          },
          minimumDelta: MIN_DISTINCT_CONTRIBUTORS,
          ErrorClass: AppError,
        });
      }

      const suppressed = suppressAggregateCells(rawCells, {
        minimumContributors: MIN_DISTINCT_CONTRIBUTORS,
        ErrorClass: AppError,
      });

      // what is about to be shown is checked against, and added to, the organization's ledger.
      refusal = { actorUserId: auth.actorUserId, organizationId: auth.organizationId, reportCode, period };
      await ledger.admit({
        tx,
        organizationId: auth.organizationId,
        actorUserId: auth.actorUserId,
        reportCode,
        period,
        groups: releasedGroups(rawCells, suppressed),
      });

      const isTopics = reportCode === REPORT_CODES.COHORT_FEEDBACK_TOPICS;
      const share = isTopics ? shareAmongShown(rawCells, suppressed) : null;
      const rawById = new Map(rawCells.map((cell) => [String(cell.id), cell]));
      const cells = suppressed.map((cell, index) => {
        if (cell.suppressed || cell.metrics === null) {
          // A hidden topic gives neither its name nor an id made from it: the name is what a learner typed.
          return Object.freeze({
            // An outside partner is never shown the internal name of a pool of classes.
            id: isTopics || isEmployerOnly ? `hidden-${index + 1}` : cell.id,
            label: isTopics || isEmployerOnly ? null : cell.label,
            value: null,
            metrics: null,
            distinctContributorsCount: null,
            suppressed: true,
            suppression: cell.suppression,
            suppressionState: cell.suppressionState,
            status: 'INSUFFICIENT_DATA',
          });
        }
        const filteredMetrics = filterReportFields(reportCode, cell.metrics, {
          isEmployerOnly,
          ErrorClass: AppError,
        });
        if (isTopics) {
          const sharePct = share(cell.id);
          return Object.freeze({
            id: cell.id,
            label: cell.label,
            scopeNames: rawById.get(String(cell.id))?.scopeNames ?? [],
            value: sharePct,
            metrics: Object.freeze({ ...filteredMetrics, sharePct }),
            distinctContributorsCount: cell.distinctContributorsCount,
            suppressed: false,
            suppression: null,
            suppressionState: cell.suppressionState,
            status: 'AVAILABLE',
          });
        }
        return Object.freeze({
          id: isEmployerOnly ? `pool-${index + 1}` : cell.id,
          label: isEmployerOnly ? null : cell.label,
          value: cell.value,
          metrics: isEmployerOnly ? Object.freeze({ ...filteredMetrics, cohortPoolLabel: null }) : filteredMetrics,
          // People, not check-ins, and only for a group large enough to be shown. An outside partner gets no counts.
          distinctContributorsCount: isEmployerOnly ? null : new Set(rawById.get(String(cell.id)).contributorIds).size,
          suppressed: false,
          suppression: null,
          suppressionState: cell.suppressionState,
          status: 'AVAILABLE',
        });
      });

      // Minimal audit metadata: zero PII, zero contributor IDs, zero counts < 10.
      await recordEducationAudit({
        auditWriter,
        tx,
        requestId,
        actorUserId: auth.actorUserId,
        organizationId: auth.organizationId,
        actionCode: 'EDU_ANALYTICS_REPORT_VIEW',
        targetType: 'education_report',
        targetRef: `${reportCode}:${period.key}`,
        outcome: 'success',
        metadata: {
          reportCode,
          periodBucket: period.key,
          bucketType: period.bucketType,
          correctionVersion,
          cellCount: cells.length,
          suppressedCellCount: cells.filter((c) => c.suppressed).length,
          roleScope: isEmployerOnly ? 'employer' : 'org_staff',
        },
      });

      return Object.freeze({
        reportCode,
        periodBucket: period.key,
        bucketType: period.bucketType,
        correctionVersion,
        finalized: true,
        computedAt: now().toISOString(),
        calculationMethod: CALCULATION_METHOD,
        cells: Object.freeze(cells),
        meta: Object.freeze({
          suppressionThreshold: MIN_DISTINCT_CONTRIBUTORS,
          roleScope: isEmployerOnly ? 'employer' : 'org_staff',
          dataSource: reportCode === REPORT_CODES.COHORT_FEEDBACK_TOPICS ? 'feedback_submissions' : 'learning_pulses',
        }),
      });
    }));
  }

  /** A refused report is rolled back, so the refusal is written to the audit log on its own. */
  async function auditingRefusals(context, requestId, run) {
    try {
      return await run();
    } catch (error) {
      const refused = context();
      if (refused && (error?.code === 'PRIVACY_DIFFERENCING_BLOCKED' || error?.code === 'QUERY_BUDGET_EXCEEDED')) {
        await withTx((tx) => recordEducationAudit({
          auditWriter,
          tx,
          requestId,
          actorUserId: refused.actorUserId,
          organizationId: refused.organizationId,
          actionCode: 'EDU_ANALYTICS_QUERY_REFUSED',
          targetType: 'education_report',
          targetRef: `${refused.reportCode}:${refused.period.key}`,
          outcome: 'denied',
          metadata: { reportCode: refused.reportCode, periodBucket: refused.period.key, refusal: error.code },
        }));
      }
      throw error;
    }
  }

  /** Staff of the organization, and the cohorts they may report on (null: all of them). */
  async function staffScope(tx, authContext, organizationId) {
    const auth = await authorizeOrgMemberInTx({ tx, authContext, organizationId, allowedRoles: SNAPSHOT_ALLOWED_ROLES, isMutation: false, repository, AppError });
    if (auth.isOrgAdmin) return { auth, cohortIds: null };
    const rows = await repository.findActiveInstructorCohortIdsForShare(tx, { organizationId: auth.organizationId, actorUserId: auth.actorUserId });
    return { auth, cohortIds: rows.map((row) => String(row.cohort_id)) };
  }

  return Object.freeze({
    async listReportCohorts({ authContext, organizationId }) {
      return withTx(async (tx) => {
        const { auth, cohortIds } = await staffScope(tx, authContext, organizationId);
        const rows = await repository.listReportCohorts(tx, { organizationId: auth.organizationId, cohortIds });
        return Object.freeze(rows.map((row) => Object.freeze({
          id: String(row.id), name: row.name, termLabel: row.term_label, status: row.status, poolKey: row.similarity_pool_key ?? null,
        })));
      });
    },

    /** Saved figures that are complete enough to support a proposal. */
    async listSnapshots({ authContext, organizationId }) {
      return withTx(async (tx) => {
        const { auth, cohortIds } = await staffScope(tx, authContext, organizationId);
        const rows = await repository.listVisibleSnapshots(tx, { organizationId: auth.organizationId, cohortIds });
        return Object.freeze(rows.map((row) => Object.freeze({
          id: String(row.id),
          cohortId: row.cohort_id == null ? null : String(row.cohort_id),
          cohortName: row.cohort_name ?? null,
          reportCode: row.report_catalogue_code,
          periodBucket: row.period_bucket_key,
          savedAt: row.computed_at ?? null,
          contributors: Number(row.distinct_contributors_count),
          metrics: typeof row.metrics_payload_json === 'string' ? JSON.parse(row.metrics_payload_json) : row.metrics_payload_json,
        })));
      });
    },

    async getReport({ authContext, organizationId, query = {}, requestId = null }) {
      return executeReport({ authContext, organizationId, query, requestId });
    },

    async getTopics({ authContext, organizationId, query = {}, requestId = null }) {
      return executeReport({
        authContext,
        organizationId,
        query: { ...query, reportCode: REPORT_CODES.COHORT_FEEDBACK_TOPICS },
        requestId,
      });
    },

    /**
     * Persist an aggregate_snapshots row only for Improvement Proposal reference.
     * Matches db/migrations/010_selected_v1_progress_and_proposals.sql columns and chk_ags_suppression_guard.
     */
    async persistProposalSnapshot({ authContext, organizationId, payload = {}, requestId = null }) {
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        fail(422, 'VALIDATION_ERROR', 'Snapshot payload must be an object', undefined, AppError);
      }
      assertNoClientDerivedSnapshotFields(payload, AppError);
      assertNoBannedKeys(payload, {
        ErrorClass: AppError,
        context: 'proposal snapshot payload',
      });
      assertDisjointPeriodQuery(payload, { ErrorClass: AppError });

      const reportCode = payload.reportCode;
      assertRoleAuthorizedForReport(reportCode, ['org_admin'], { ErrorClass: AppError });
      const period = parsePeriodBucket(payload.periodBucket, {
        now: now(),
        requireFinalized: true,
        ErrorClass: AppError,
      });
      const correctionVersion = parseCorrectionVersion(payload.correctionVersion, { ErrorClass: AppError });
      const programId = normalizeOptionalPositiveId(payload.programId, 'programId', AppError);
      const cohortId = normalizeOptionalPositiveId(payload.cohortId, 'cohortId', AppError);

      let refusal = null;
      return auditingRefusals(() => refusal, requestId, () => withTx(async (tx) => {
        const auth = await authorizeOrgMemberInTx({
          tx,
          authContext,
          organizationId,
          allowedRoles: SNAPSHOT_ALLOWED_ROLES,
          isMutation: true,
          requiredInstructorCohortIds: cohortId ? [cohortId] : null,
          repository,
          AppError,
        });

        // Saved figures name one cohort or the whole organization; an instructor's cohorts are neither.
        if (!cohortId && !auth.isOrgAdmin) {
          fail(422, 'VALIDATION_ERROR', 'Choose one of your cohorts before saving figures', [{ field: 'cohortId', issue: 'REQUIRED' }], AppError);
        }
        const queryCohortIds = cohortId ? [cohortId] : [];

        if (cohortId) {
          const cohortRow = await repository.findCohortProgramForShare(tx, {
            organizationId: auth.organizationId,
            cohortId,
          });
          if (!cohortRow) {
            fail(404, 'RESOURCE_NOT_FOUND', 'Cohort resource not found', undefined, AppError);
          }
          if (programId !== null && String(cohortRow.program_id) !== String(programId)) {
            fail(422, 'VALIDATION_ERROR', 'cohortId does not belong to specified programId', undefined, AppError);
          }
        } else if (programId) {
          const progRow = await repository.findProgramInOrgForShare(tx, {
            organizationId: auth.organizationId,
            programId,
          });
          if (!progRow) {
            fail(404, 'RESOURCE_NOT_FOUND', 'Program resource not found', undefined, AppError);
          }
        }

        // Compute cells, contributor Set, suppression state, and metrics strictly server-side.
        const loaded = await loadCellsFn({
          tx,
          organizationId: auth.organizationId,
          reportCode,
          period,
          cohortIds: queryCohortIds,
          correctionVersion,
          isEmployerOnly: false,
        });
        const rawCells = Array.isArray(loaded) ? loaded : (loaded?.cells ?? []);
        const suppressedCells = suppressAggregateCells(rawCells, {
          minimumContributors: MIN_DISTINCT_CONTRIBUTORS,
          ErrorClass: AppError,
        });

        const serverContributorIds = [];
        let complementarySuppressed = false;
        let serverMetricsPayload = null;

        if (reportCode === REPORT_CODES.COHORT_FEEDBACK_TOPICS) {
          for (const cell of rawCells) {
            if (Array.isArray(cell?.contributorIds)) {
              serverContributorIds.push(...cell.contributorIds);
            }
          }
          const share = shareAmongShown(rawCells, suppressedCells);
          const rawById = new Map(rawCells.map((cell) => [String(cell.id), cell]));
          const visibleTopics = suppressedCells
            .filter((cell) => !cell.suppressed && cell.metrics !== null)
            .map((cell) => ({
              ...filterReportFields(reportCode, cell.metrics, { isEmployerOnly: false, ErrorClass: AppError }),
              sharePct: share(cell.id),
              scopeNames: rawById.get(String(cell.id))?.scopeNames ?? [],
            }));
          const hasComplementary = suppressedCells.some((cell) => cell.suppression === 'complementary');
          const distinctTotal = new Set(serverContributorIds.map((id) => String(id).trim()).filter(Boolean)).size;
          if (hasComplementary || (distinctTotal >= MIN_DISTINCT_CONTRIBUTORS && visibleTopics.length === 0)) {
            complementarySuppressed = true;
          }
          serverMetricsPayload = {
            topics: visibleTopics,
            suppressedCellCount: suppressedCells.filter((cell) => cell.suppressed).length,
          };
        } else {
          const targetRaw = cohortId
            ? rawCells.filter((cell) => String(cell.id) === String(cohortId))
            : rawCells;
          const targetSuppressed = cohortId
            ? suppressedCells.filter((cell) => String(cell.id) === String(cohortId))
            : suppressedCells;

          for (const cell of targetRaw) {
            if (Array.isArray(cell?.contributorIds)) {
              serverContributorIds.push(...cell.contributorIds);
            }
          }
          complementarySuppressed = targetSuppressed.some((cell) => cell.suppression === 'complementary');
          const distinctTotal = new Set(serverContributorIds.map((id) => String(id).trim()).filter(Boolean)).size;

          if (targetSuppressed.length === 1 && !targetSuppressed[0].suppressed && targetSuppressed[0].metrics !== null) {
            serverMetricsPayload = filterReportFields(reportCode, targetSuppressed[0].metrics, {
              isEmployerOnly: false,
              ErrorClass: AppError,
            });
          } else {
            const visibleCells = targetSuppressed
              .filter((cell) => !cell.suppressed && cell.metrics !== null)
              .map((cell) => ({
                id: cell.id,
                label: cell.label,
                value: cell.value,
                metrics: filterReportFields(reportCode, cell.metrics, {
                  isEmployerOnly: false,
                  ErrorClass: AppError,
                }),
              }));
            if (distinctTotal >= MIN_DISTINCT_CONTRIBUTORS && visibleCells.length === 0) {
              complementarySuppressed = true;
            }
            serverMetricsPayload = {
              cells: visibleCells,
              suppressedCellCount: targetSuppressed.filter((cell) => cell.suppressed).length,
            };
          }
        }

        // Only the people behind shown figures are counted: a larger total would reveal the hidden ones.
        const scopedCells = cohortId && reportCode !== REPORT_CODES.COHORT_FEEDBACK_TOPICS ? rawCells.filter((cell) => String(cell.id) === String(cohortId)) : rawCells;
        const released = releasedGroups(scopedCells, suppressedCells);
        const snapshotGuard = buildSnapshotSuppressionState({
          contributorIds: released.length > 0 ? released.flat() : serverContributorIds,
          metricsPayload: serverMetricsPayload === null ? null : { ...serverMetricsPayload, calcMethod: CALCULATION_METHOD },
          complementarySuppressed,
          minimumContributors: MIN_DISTINCT_CONTRIBUTORS,
          ErrorClass: AppError,
        });

        // A saved snapshot shows numbers too, so it goes through the same ledger as a report.
        if (snapshotGuard.suppressionState === 'visible') {
          refusal = { actorUserId: auth.actorUserId, organizationId: auth.organizationId, reportCode, period };
          await ledger.admit({
            tx,
            organizationId: auth.organizationId,
            actorUserId: auth.actorUserId,
            reportCode,
            period,
            groups: released,
          });
        }

        const snapshotId = await repository.insertAggregateSnapshot(tx, {
          organizationId: auth.organizationId,
          programId,
          cohortId,
          reportCatalogueCode: reportCode,
          periodBucketKey: period.key,
          distinctContributorsCount: snapshotGuard.distinctContributorsCount,
          suppressionState: snapshotGuard.suppressionState,
          metricsPayloadJson: snapshotGuard.metricsPayloadJson,
        });
        if (!snapshotId) {
          fail(500, 'INTERNAL_ERROR', 'Failed to obtain persisted snapshot identifier', undefined, AppError);
        }

        const isVisible = snapshotGuard.suppressionState === 'visible';
        // Audit metadata never leaks exact contributor count for suppressed snapshots.
        await recordEducationAudit({
          auditWriter,
          tx,
          requestId,
          actorUserId: auth.actorUserId,
          organizationId: auth.organizationId,
          actionCode: 'EDU_SNAPSHOT_PERSISTED',
          targetType: 'aggregate_snapshot',
          targetRef: snapshotId,
          outcome: 'success',
          metadata: {
            reportCode,
            periodBucket: period.key,
            correctionVersion,
            suppressionState: snapshotGuard.suppressionState,
          },
        });

        return Object.freeze({
          id: snapshotId,
          organizationId: auth.organizationId,
          programId,
          cohortId,
          reportCatalogueCode: reportCode,
          periodBucketKey: period.key,
          correctionVersion,
          suppressionState: snapshotGuard.suppressionState,
          distinctContributorsCount: isVisible ? snapshotGuard.distinctContributorsCount : null,
          metricsPayload: isVisible ? snapshotGuard.metricsPayload : null,
          status: isVisible ? 'AVAILABLE' : 'INSUFFICIENT_DATA',
        });
      }));
    },
  });
}
