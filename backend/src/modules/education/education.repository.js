import { parseListQuery, runListQuery } from '../../shared/list-query.js';
import { policyParameters } from '../../config/policy-parameters.js';

const PROPOSALS_LIST_SPEC = Object.freeze({
  search: ['title', 'problem_summary'],
  sorts: { createdAt: 'created_at', updatedAt: 'updated_at', title: 'title', status: 'status' },
  defaultSort: 'createdAt',
  defaultOrder: 'desc',
  tiebreak: 'id',
});

const YSWD_LIST_SPEC = Object.freeze({
  search: ['summary_headline', 'action_or_reason'],
  sorts: { publishedAt: 'published_at', updatedAt: 'updated_at', title: 'summary_headline' },
  defaultSort: 'publishedAt',
  defaultOrder: 'desc',
  tiebreak: 'id',
});

const UNIT_LIST_SPEC = Object.freeze({
  search: ['code', 'name'],
  sorts: { name: 'name', code: 'code', createdAt: 'created_at' },
  defaultSort: 'createdAt',
  tiebreak: 'id',
});

const PROGRAM_LIST_SPEC = Object.freeze({
  search: ['code', 'name'],
  sorts: { name: 'name', code: 'code', createdAt: 'created_at' },
  defaultSort: 'createdAt',
  tiebreak: 'id',
});

const COHORT_LIST_SPEC = Object.freeze({
  search: ['code', 'name', 'term_label'],
  sorts: { name: 'name', code: 'code', createdAt: 'created_at' },
  defaultSort: 'createdAt',
  tiebreak: 'id',
});

const MEMBER_LIST_SPEC = Object.freeze({
  sorts: { createdAt: 'created_at', status: 'status' },
  defaultSort: 'createdAt',
  tiebreak: 'id',
});

const INSTRUCTOR_LIST_SPEC = Object.freeze({
  sorts: { createdAt: 'created_at', status: 'status' },
  defaultSort: 'createdAt',
  tiebreak: 'id',
});

const sqlTime = (ms) => new Date(ms).toISOString().replace('T', ' ').replace('Z', '');

function resolveRetentionHours(retentionHours) {
  const value = retentionHours ?? policyParameters.ledgerRetentionHours;
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error('Query ledger retention hours must be a positive integer');
  }
  return value;
}

/**
 * Education module repository containing all parameterized MySQL queries.
 * Every method accepts the active transaction executor `tx` so FOR SHARE / FOR UPDATE
 * locking and transaction boundaries remain identical.
 */
export function createEducationRepository() {
  return Object.freeze({
    // --- Authorization & Org Scoping (FOR SHARE) ---
    async findOrganizationByPublicIdForShare(tx, publicId) {
      const [rows] = await tx.execute(
        'SELECT id, public_id, status FROM organizations WHERE public_id = ? LIMIT 1 FOR SHARE',
        [publicId],
      );
      return rows?.[0] ?? null;
    },

    async findOrganizationByIdForShare(tx, id) {
      const [rows] = await tx.execute(
        'SELECT id, public_id, status FROM organizations WHERE id = ? LIMIT 1 FOR SHARE',
        [id],
      );
      return rows?.[0] ?? null;
    },

    async findUserForAuthzForShare(tx, userId) {
      const [rows] = await tx.execute(
        'SELECT id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ? LIMIT 1 FOR SHARE',
        [userId],
      );
      return rows?.[0] ?? null;
    },

    async findOrgMembershipForAuthzForShare(tx, { organizationId, userId }) {
      const [rows] = await tx.execute(
        `SELECT id, organization_id, user_id, status,
                CAST(permission_version AS CHAR) AS permission_version
         FROM org_memberships WHERE organization_id = ? AND user_id = ? LIMIT 1 FOR SHARE`,
        [organizationId, userId],
      );
      return rows?.[0] ?? null;
    },

    async findActiveMembershipRolesForShare(tx, membershipId) {
      const [rows] = await tx.execute(
        "SELECT role_code FROM membership_roles WHERE org_membership_id = ? AND status = 'active' ORDER BY role_code ASC FOR SHARE",
        [membershipId],
      );
      return rows ?? [];
    },

    async findActiveInstructorAssignmentsForCohortsForShare(tx, { organizationId, actorUserId, cohortIds }) {
      const placeholders = cohortIds.map(() => '?').join(', ');
      const [rows] = await tx.execute(
        `SELECT cohort_id FROM instructor_assignments
         WHERE organization_id = ? AND user_id = ? AND role_scope = 'instructor' AND status = 'active'
           AND cohort_id IN (${placeholders})
         FOR SHARE`,
        [organizationId, actorUserId, ...cohortIds],
      );
      return rows ?? [];
    },

    async findActiveInstructorCohortIdsForShare(tx, { organizationId, actorUserId }) {
      const [rows] = await tx.execute(
        `SELECT cohort_id FROM instructor_assignments
         WHERE organization_id = ? AND user_id = ? AND role_scope = 'instructor' AND status = 'active'
         ORDER BY cohort_id ASC FOR SHARE`,
        [organizationId, actorUserId],
      );
      return rows ?? [];
    },

    // --- Analytics Query Ledger ---
    async touchQueryScope(tx, { organizationId, dataset }) {
      await tx.execute(
        'INSERT INTO analytics_query_scopes (organization_id, dataset, touched_at) VALUES (?, ?, UTC_TIMESTAMP(3)) ON DUPLICATE KEY UPDATE touched_at = UTC_TIMESTAMP(3)',
        [organizationId, dataset],
      );
    },

    async deleteExpiredQueryReleases(tx, { organizationId, dataset }) {
      await tx.execute(
        'DELETE FROM analytics_query_releases WHERE organization_id = ? AND dataset = ? AND expires_at <= UTC_TIMESTAMP(3)',
        [organizationId, dataset],
      );
    },

    async findQueryReleasesForShare(tx, { organizationId, dataset }) {
      const [rows] = await tx.execute(
        'SELECT fingerprint, actor_user_id AS actorId, period_start AS periodStart, period_end AS periodEnd, member_tokens AS tokens FROM analytics_query_releases WHERE organization_id = ? AND dataset = ? FOR SHARE',
        [organizationId, dataset],
      );
      return rows ?? [];
    },

    async insertQueryRelease(tx, {
      organizationId,
      dataset,
      fingerprint,
      actorUserId,
      periodStartMs,
      periodEndMs,
      memberTokens,
      retentionHours,
    }) {
      const hours = resolveRetentionHours(retentionHours);
      await tx.execute(
        `INSERT INTO analytics_query_releases (organization_id, dataset, fingerprint, actor_user_id, period_start, period_end, member_tokens, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(3), DATE_ADD(UTC_TIMESTAMP(3), INTERVAL ${hours} HOUR))`,
        [organizationId, dataset, fingerprint, actorUserId, sqlTime(periodStartMs), sqlTime(periodEndMs), JSON.stringify(memberTokens)],
      );
    },

    // --- Learning Support -> Education Read-Only Aggregate Port ---
    async findFeedbackTopicAggregateRows(tx, { organizationId, startIso, endIso, cohortIds = [] }) {
      const cohortFilter = cohortIds.length > 0
        ? `AND fs.cohort_id IN (${cohortIds.map(() => '?').join(', ')})`
        : '';
      const cohortParams = cohortIds.length > 0 ? cohortIds : [];
      const [rows] = await tx.execute(
        `SELECT fs.cohort_id, c.name AS cohort_label, c.similarity_pool_key,
                fs.topic, HEX(fsr.sender_ref) AS sender_ref
         FROM feedback_submissions fs
         JOIN feedback_sender_refs fsr
           ON fsr.feedback_id = fs.id
         JOIN cohorts c
           ON c.id = fs.cohort_id AND c.organization_id = fs.organization_id
         WHERE fs.organization_id = ?
           AND fs.cohort_id IS NOT NULL
           AND fs.created_at >= ? AND fs.created_at < ?
           ${cohortFilter}`,
        [organizationId, startIso, endIso, ...cohortParams],
      );
      return rows ?? [];
    },

    async findLearningPulseAggregateRows(tx, {
      organizationId,
      startIso,
      endIso,
      cohortIds = [],
      measureDifficulty = false,
    }) {
      const cohortFilter = cohortIds.length > 0
        ? `AND lp.cohort_id IN (${cohortIds.map(() => '?').join(', ')})`
        : '';
      const cohortParams = cohortIds.length > 0 ? cohortIds : [];
      // A check-in without any measured value is no response: not in the mean, not towards N.
      const measured = measureDifficulty ? 'lp.difficulty_level IS NOT NULL' : 'lp.confidence_score IS NOT NULL';
      const [rows] = await tx.execute(
        `SELECT lp.cohort_id, c.name AS cohort_label, c.similarity_pool_key,
                lp.confidence_score, lp.difficulty_level, lp.user_id
         FROM learning_pulses lp
         JOIN cohorts c ON c.id = lp.cohort_id AND c.organization_id = lp.organization_id
         WHERE lp.organization_id = ?
           AND lp.cohort_id IS NOT NULL
           AND ${measured}
           AND lp.submitted_at >= ? AND lp.submitted_at < ?
           ${cohortFilter}`,
        [organizationId, startIso, endIso, ...cohortParams],
      );
      return rows ?? [];
    },

    // --- Analytics Snapshots ---
    async findCohortProgramForShare(tx, { organizationId, cohortId }) {
      const [rows] = await tx.execute(
        'SELECT id, program_id FROM cohorts WHERE organization_id = ? AND id = ? LIMIT 1 FOR SHARE',
        [organizationId, cohortId],
      );
      return rows?.[0] ?? null;
    },

    async findProgramInOrgForShare(tx, { organizationId, programId }) {
      const [rows] = await tx.execute(
        'SELECT id FROM programs WHERE organization_id = ? AND id = ? LIMIT 1 FOR SHARE',
        [organizationId, programId],
      );
      return rows?.[0] ?? null;
    },

    async insertAggregateSnapshot(tx, {
      organizationId,
      programId,
      cohortId,
      reportCatalogueCode,
      periodBucketKey,
      distinctContributorsCount,
      suppressionState,
      metricsPayloadJson,
    }) {
      const [result] = await tx.execute(
        `INSERT INTO aggregate_snapshots (
           organization_id,
           program_id,
           cohort_id,
           report_catalogue_code,
           period_bucket_key,
           distinct_contributors_count,
           suppression_state,
           metrics_payload_json,
           computed_at,
           created_at,
           updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
        [
          organizationId,
          programId,
          cohortId,
          reportCatalogueCode,
          periodBucketKey,
          distinctContributorsCount,
          suppressionState,
          metricsPayloadJson,
        ],
      );
      return result?.insertId !== undefined ? String(result.insertId) : null;
    },

    // --- Improvement Proposals ---
    async findSnapshotForShare(tx, { snapshotId, organizationId }) {
      const [rows] = await tx.execute(
        `SELECT id, organization_id, cohort_id, distinct_contributors_count, suppression_state
         FROM aggregate_snapshots
         WHERE id = ? AND organization_id = ?
         LIMIT 1 FOR SHARE`,
        [snapshotId, organizationId],
      );
      return rows?.[0] ?? null;
    },

    async findActiveOrgOwnerForShare(tx, { organizationId, ownerUserId }) {
      const [rows] = await tx.execute(
        `SELECT 1 FROM org_memberships om JOIN users u ON u.id = om.user_id
          WHERE om.organization_id = ? AND om.user_id = ? AND om.status = 'active' AND u.status = 'active'
          AND EXISTS (SELECT 1 FROM membership_roles mr WHERE mr.org_membership_id = om.id AND mr.status = 'active' AND mr.role_code IN ('learner', 'instructor', 'mentor', 'org_admin'))
          LIMIT 1 FOR SHARE`,
        [organizationId, ownerUserId],
      );
      return rows?.[0] ?? null;
    },

    async findIndependentProposalReviewsForShare(tx, { organizationId, proposalId }) {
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
      return rows ?? [];
    },

    async findSnapshotsByIds(tx, { organizationId, ids }) {
      const [rows] = await tx.execute(
        `SELECT id, cohort_id, report_catalogue_code, period_bucket_key, distinct_contributors_count, metrics_payload_json, computed_at
           FROM aggregate_snapshots
          WHERE organization_id = ? AND suppression_state = 'visible' AND id IN (${ids.map(() => '?').join(', ')})`,
        [organizationId, ...ids],
      );
      return rows ?? [];
    },

    async listVisibleSnapshots(tx, { organizationId, cohortIds = null }) {
      if (cohortIds !== null && cohortIds.length === 0) return [];
      const scope = cohortIds === null ? '' : `AND cohort_id IN (${cohortIds.map(() => '?').join(', ')})`;
      const [rows] = await tx.execute(
        `SELECT id, cohort_id, (SELECT c.name FROM cohorts c WHERE c.id = aggregate_snapshots.cohort_id) AS cohort_name,
                report_catalogue_code, period_bucket_key, distinct_contributors_count, metrics_payload_json, computed_at
           FROM aggregate_snapshots
          WHERE organization_id = ? AND suppression_state = 'visible' ${scope}
          ORDER BY id DESC LIMIT 100`,
        [organizationId, ...(cohortIds ?? [])],
      );
      return rows ?? [];
    },

    async listReportCohorts(tx, { organizationId, cohortIds = null }) {
      if (cohortIds !== null && cohortIds.length === 0) return [];
      const scope = cohortIds === null ? '' : `AND id IN (${cohortIds.map(() => '?').join(', ')})`;
      const [rows] = await tx.execute(
        `SELECT id, name, term_label, status, similarity_pool_key FROM cohorts
          WHERE organization_id = ? ${scope} ORDER BY name, id`,
        [organizationId, ...(cohortIds ?? [])],
      );
      return rows ?? [];
    },

    async listProposalUpdates(tx, { proposalIds }) {
      const [rows] = await tx.execute(
        `SELECT pu.improvement_proposal_id, pu.previous_status, pu.new_status, pu.note_text, pu.created_at, u.display_name
           FROM proposal_updates pu JOIN users u ON u.id = pu.author_user_id
          WHERE pu.improvement_proposal_id IN (${proposalIds.map(() => '?').join(', ')})
          ORDER BY pu.id`,
        [...proposalIds],
      );
      return rows ?? [];
    },

    async findUserNames(tx, { userIds }) {
      const [rows] = await tx.execute(
        `SELECT id, display_name FROM users WHERE id IN (${userIds.map(() => '?').join(', ')})`,
        [...userIds],
      );
      return rows ?? [];
    },

    /** Organization admins, plus the instructors of the cohort: the people who may decide on a proposal. */
    async findProposalStaffUserIds(tx, { organizationId, cohortId }) {
      const [rows] = await tx.execute(
        `SELECT om.user_id FROM org_memberships om
           JOIN membership_roles mr ON mr.org_membership_id = om.id AND mr.status = 'active' AND mr.role_code = 'org_admin'
          WHERE om.organization_id = ? AND om.status = 'active'
         UNION
         SELECT ia.user_id FROM instructor_assignments ia
           JOIN cohorts c ON c.id = ia.cohort_id
           JOIN org_memberships om ON om.organization_id = c.organization_id AND om.user_id = ia.user_id AND om.status = 'active'
          WHERE c.organization_id = ? AND ia.cohort_id = ? AND ia.status = 'active'`,
        [organizationId, organizationId, cohortId ?? null],
      );
      return rows ?? [];
    },

    async listProposals(tx, { organizationId, statusFilter = null, cohortFilter = null, visibleTo = null, query = {} }) {
      const conditions = ['organization_id = ?'];
      const params = [organizationId];
      if (visibleTo) {
        const cohorts = visibleTo.cohortIds.length > 0 ? ` OR cohort_id IN (${visibleTo.cohortIds.map(() => '?').join(', ')})` : '';
        conditions.push(`(owner_user_id = ?${cohorts})`);
        params.push(visibleTo.userId, ...visibleTo.cohortIds);
      }
      if (statusFilter) {
        conditions.push('status = ?');
        params.push(statusFilter);
      }
      if (cohortFilter) {
        conditions.push('cohort_id = ?');
        params.push(cohortFilter);
      }

      const sql = `SELECT id, organization_id, cohort_id, aggregate_snapshot_id, owner_user_id,
                (SELECT c.name FROM cohorts c WHERE c.id = improvement_proposals.cohort_id) AS cohort_name,
                created_by_user_id,
                (CASE
                  WHEN EXISTS (
                    SELECT 1 FROM proposal_reviews rr
                    WHERE rr.improvement_proposal_id = improvement_proposals.id
                      AND rr.decision = 'reject'
                      AND EXISTS (
                        SELECT 1 FROM org_memberships om
                          JOIN users u ON u.id = om.user_id AND u.status = 'active'
                          JOIN membership_roles mr ON mr.org_membership_id = om.id
                            AND mr.status = 'active' AND mr.role_code IN ('instructor', 'org_admin')
                        WHERE om.organization_id = improvement_proposals.organization_id
                          AND om.user_id = rr.reviewer_user_id AND om.status = 'active'
                      )
                  ) THEN 0
                  ELSE (
                    SELECT COUNT(DISTINCT r.reviewer_user_id)
                    FROM proposal_reviews r
                    WHERE r.improvement_proposal_id = improvement_proposals.id
                      AND r.decision = 'approve'
                      AND (improvement_proposals.owner_user_id IS NULL OR r.reviewer_user_id <> improvement_proposals.owner_user_id)
                      AND EXISTS (
                        SELECT 1 FROM org_memberships om
                          JOIN users u ON u.id = om.user_id AND u.status = 'active'
                          JOIN membership_roles mr ON mr.org_membership_id = om.id
                            AND mr.status = 'active' AND mr.role_code IN ('instructor', 'org_admin')
                        WHERE om.organization_id = improvement_proposals.organization_id
                          AND om.user_id = r.reviewer_user_id AND om.status = 'active'
                      )
                  )
                END) AS approving_reviews,
                title, problem_summary, evidence_summary, status,
                decision_reason, implementation_note, outcome_summary,
                created_at, updated_at
         FROM improvement_proposals
         WHERE ${conditions.join(' AND ')}`;
      const list = parseListQuery(query, PROPOSALS_LIST_SPEC);
      if (list) {
        const listed = await runListQuery(tx, sql, params, list);
        return { rows: listed.rows ?? [], pagination: listed.pagination };
      }
      const [rows] = await tx.execute(`${sql}
         ORDER BY created_at DESC, id DESC`, params);
      return { rows: rows ?? [], pagination: undefined };
    },

    async findProposalById(tx, { id, organizationId }) {
      const [rows] = await tx.execute(
        `SELECT id, organization_id, cohort_id, aggregate_snapshot_id, owner_user_id,
                (SELECT c.name FROM cohorts c WHERE c.id = improvement_proposals.cohort_id) AS cohort_name,
                created_by_user_id,
                (CASE
                  WHEN EXISTS (
                    SELECT 1 FROM proposal_reviews rr
                    WHERE rr.improvement_proposal_id = improvement_proposals.id
                      AND rr.decision = 'reject'
                      AND EXISTS (
                        SELECT 1 FROM org_memberships om
                          JOIN users u ON u.id = om.user_id AND u.status = 'active'
                          JOIN membership_roles mr ON mr.org_membership_id = om.id
                            AND mr.status = 'active' AND mr.role_code IN ('instructor', 'org_admin')
                        WHERE om.organization_id = improvement_proposals.organization_id
                          AND om.user_id = rr.reviewer_user_id AND om.status = 'active'
                      )
                  ) THEN 0
                  ELSE (
                    SELECT COUNT(DISTINCT r.reviewer_user_id)
                    FROM proposal_reviews r
                    WHERE r.improvement_proposal_id = improvement_proposals.id
                      AND r.decision = 'approve'
                      AND (improvement_proposals.owner_user_id IS NULL OR r.reviewer_user_id <> improvement_proposals.owner_user_id)
                      AND EXISTS (
                        SELECT 1 FROM org_memberships om
                          JOIN users u ON u.id = om.user_id AND u.status = 'active'
                          JOIN membership_roles mr ON mr.org_membership_id = om.id
                            AND mr.status = 'active' AND mr.role_code IN ('instructor', 'org_admin')
                        WHERE om.organization_id = improvement_proposals.organization_id
                          AND om.user_id = r.reviewer_user_id AND om.status = 'active'
                      )
                  )
                END) AS approving_reviews,
                title, problem_summary, evidence_summary, status,
                decision_reason, implementation_note, outcome_summary,
                created_at, updated_at
         FROM improvement_proposals
         WHERE id = ? AND organization_id = ?
         LIMIT 1`,
        [id, organizationId],
      );
      return rows?.[0] ?? null;
    },

    async findProposalForReviewUpdate(tx, { id, organizationId }) {
      const [rows] = await tx.execute(
        'SELECT id, cohort_id, owner_user_id, created_by_user_id, status FROM improvement_proposals WHERE id = ? AND organization_id = ? LIMIT 1 FOR UPDATE',
        [id, organizationId],
      );
      return rows?.[0] ?? null;
    },

    async findProposalUpdateByAuthor(tx, { proposalId, authorUserId }) {
      const [rows] = await tx.execute(
        'SELECT id FROM proposal_updates WHERE improvement_proposal_id = ? AND author_user_id = ? LIMIT 1',
        [proposalId, authorUserId],
      );
      return rows ?? [];
    },

    async findProposalForUpdate(tx, { id, organizationId }) {
      const [rows] = await tx.execute(
        `SELECT id, organization_id, cohort_id, aggregate_snapshot_id, owner_user_id,
                title, problem_summary, evidence_summary, status,
                decision_reason, implementation_note, outcome_summary,
                created_at, updated_at, created_by_user_id
         FROM improvement_proposals
         WHERE id = ? AND organization_id = ?
         LIMIT 1 FOR UPDATE`,
        [id, organizationId],
      );
      return rows?.[0] ?? null;
    },

    async insertProposal(tx, {
      organizationId,
      cohortId,
      snapshotId,
      ownerUserId,
      title,
      problemSummary,
      evidenceSummary,
      createdByUserId,
    }) {
      const [result] = await tx.execute(
        `INSERT INTO improvement_proposals (
           organization_id, cohort_id, aggregate_snapshot_id, owner_user_id,
           title, problem_summary, evidence_summary, status,
           decision_reason, implementation_note, outcome_summary,
           created_at, updated_at, created_by_user_id
         ) VALUES (?, ?, ?, ?, ?, ?, ?, 'draft', NULL, NULL, NULL, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), ?)`,
        [organizationId, cohortId, snapshotId, ownerUserId, title, problemSummary, evidenceSummary, createdByUserId],
      );
      return result?.insertId !== undefined ? String(result.insertId) : null;
    },

    async insertProposalUpdate(tx, { proposalId, authorUserId, previousStatus, newStatus, noteText }) {
      await tx.execute(
        `INSERT INTO proposal_updates (
           improvement_proposal_id, author_user_id, previous_status, new_status, note_text,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
        [proposalId, authorUserId, previousStatus, newStatus, noteText],
      );
    },

    async insertProposalReview(tx, { proposalId, reviewerUserId, decision, reason }) {
      await tx.execute(
        'INSERT INTO proposal_reviews (improvement_proposal_id, reviewer_user_id, decision, reason, created_at) VALUES (?, ?, ?, ?, UTC_TIMESTAMP(3))',
        [proposalId, reviewerUserId, decision, reason],
      );
    },

    async updateProposal(tx, {
      id,
      organizationId,
      status,
      aggregateSnapshotId,
      ownerUserId,
      decisionReason,
      implementationNote,
      outcomeSummary,
    }) {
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
          status,
          aggregateSnapshotId,
          ownerUserId,
          decisionReason,
          implementationNote,
          outcomeSummary,
          id,
          organizationId,
        ],
      );
    },

    // --- You Said-We Did ---
    async findCohortIdForShare(tx, { cohortId, organizationId }) {
      const [rows] = await tx.execute(
        'SELECT id, name FROM cohorts WHERE id = ? AND organization_id = ? LIMIT 1 FOR SHARE',
        [cohortId, organizationId],
      );
      return rows?.[0] ?? null;
    },

    async findProposalScopeForShare(tx, { proposalId, organizationId }) {
      const [rows] = await tx.execute(
        'SELECT id, cohort_id, status FROM improvement_proposals WHERE id = ? AND organization_id = ? LIMIT 1 FOR SHARE',
        [proposalId, organizationId],
      );
      return rows?.[0] ?? null;
    },

    /** Learners who can read a newly published item: those of the cohort, or all of the organization. */
    async findOutcomeReaderUserIds(tx, { organizationId, cohortId = null }) {
      const [rows] = await tx.execute(
        `SELECT om.user_id FROM org_memberships om
           JOIN membership_roles mr ON mr.org_membership_id = om.id AND mr.status = 'active' AND mr.role_code = 'learner'
          WHERE om.organization_id = ? AND om.status = 'active'
            AND (? IS NULL OR om.id IN (SELECT org_membership_id FROM cohort_memberships WHERE cohort_id = ? AND status = 'active'))`,
        [organizationId, cohortId, cohortId],
      );
      return rows ?? [];
    },

    async listYswdItems(tx, {
      organizationId,
      statusFilter = null,
      cohortFilter = null,
      proposalFilter = null,
      restrictToMemberCohortsForMembershipId = null,
      query = {},
    }) {
      const conditions = ['organization_id = ?'];
      const params = [organizationId];
      if (statusFilter) {
        conditions.push('status = ?');
        params.push(statusFilter);
      }
      if (cohortFilter) {
        conditions.push('cohort_id = ?');
        params.push(cohortFilter);
      }
      if (restrictToMemberCohortsForMembershipId) {
        conditions.push("(cohort_id IS NULL OR cohort_id IN (SELECT cohort_id FROM cohort_memberships WHERE org_membership_id = ? AND status = 'active'))");
        params.push(restrictToMemberCohortsForMembershipId);
      }
      if (proposalFilter) {
        conditions.push('improvement_proposal_id = ?');
        params.push(proposalFilter);
      }

      const sql = `SELECT id, organization_id, cohort_id, improvement_proposal_id,
                (SELECT c.name FROM cohorts c WHERE c.id = you_said_we_did_items.cohort_id) AS cohort_name,
                summary_headline, status, action_or_reason,
                published_at, updated_at
         FROM you_said_we_did_items
         WHERE ${conditions.join(' AND ')}`;
      const list = parseListQuery(query, YSWD_LIST_SPEC);
      if (list) {
        const listed = await runListQuery(tx, sql, params, list);
        return { rows: listed.rows ?? [], pagination: listed.pagination };
      }
      const [rows] = await tx.execute(`${sql}
         ORDER BY published_at DESC, id DESC`, params);
      return { rows: rows ?? [], pagination: undefined };
    },

    async findYswdItemForUpdate(tx, { id, organizationId }) {
      const [rows] = await tx.execute(
        `SELECT id, organization_id, cohort_id, improvement_proposal_id,
                summary_headline, status, action_or_reason,
                published_at, updated_at
         FROM you_said_we_did_items
         WHERE id = ? AND organization_id = ?
         LIMIT 1 FOR UPDATE`,
        [id, organizationId],
      );
      return rows?.[0] ?? null;
    },

    async insertYswdItem(tx, {
      organizationId,
      cohortId,
      improvementProposalId,
      summaryHeadline,
      status,
      actionOrReason,
      actorUserId,
    }) {
      const [result] = await tx.execute(
        `INSERT INTO you_said_we_did_items (
           organization_id, cohort_id, improvement_proposal_id,
           summary_headline, status, action_or_reason,
           published_by_user_id, updated_by_user_id,
           published_at, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
        [
          organizationId,
          cohortId,
          improvementProposalId,
          summaryHeadline,
          status,
          actionOrReason,
          actorUserId,
          actorUserId,
        ],
      );
      return result?.insertId !== undefined ? String(result.insertId) : null;
    },

    async updateYswdItem(tx, {
      id,
      organizationId,
      cohortId,
      improvementProposalId,
      summaryHeadline,
      status,
      actionOrReason,
      actorUserId,
    }) {
      await tx.execute(
        `UPDATE you_said_we_did_items
         SET cohort_id = ?,
             improvement_proposal_id = ?,
             summary_headline = ?,
             status = ?,
             action_or_reason = ?,
             updated_by_user_id = ?,
             updated_at = UTC_TIMESTAMP(3)
         WHERE id = ? AND organization_id = ?`,
        [
          cohortId,
          improvementProposalId,
          summaryHeadline,
          status,
          actionOrReason,
          actorUserId,
          id,
          organizationId,
        ],
      );
    },

    // --- Academic Hierarchy: Eligibility & Membership Lookup ---
    async findMembershipUserIdForShare(tx, { orgMembershipId, organizationId }) {
      const [rows] = await tx.execute(
        'SELECT user_id FROM org_memberships WHERE id = ? AND organization_id = ? LIMIT 1 FOR SHARE',
        [orgMembershipId, organizationId],
      );
      return rows?.[0] ?? null;
    },

    async findOrgMembershipForEligibilityForShare(tx, { organizationId, userId }) {
      const [rows] = await tx.execute(
        'SELECT id, organization_id, user_id, status FROM org_memberships WHERE organization_id = ? AND user_id = ? LIMIT 1 FOR SHARE',
        [organizationId, userId],
      );
      return rows?.[0] ?? null;
    },

    async findUserForEligibilityForShare(tx, userId) {
      const [rows] = await tx.execute(
        'SELECT id, status, email_verified_at FROM users WHERE id = ? LIMIT 1 FOR SHARE',
        [userId],
      );
      return rows?.[0] ?? null;
    },

    async findActiveMembershipRoleForShare(tx, { membershipId, roleCode }) {
      const [rows] = await tx.execute(
        "SELECT role_code FROM membership_roles WHERE org_membership_id = ? AND role_code = ? AND status = 'active' LIMIT 1 FOR SHARE",
        [membershipId, roleCode],
      );
      return rows?.[0] ?? null;
    },

    // --- Academic Hierarchy: Education Units ---
    async listUnits(tx, { organizationId, statusFilter = null, query = {} }) {
      const conditions = ['organization_id = ?'];
      const params = [organizationId];
      if (statusFilter) {
        conditions.push('status = ?');
        params.push(statusFilter);
      }
      const sql = `SELECT id, organization_id, code, name, status, created_at, updated_at
         FROM education_units
         WHERE ${conditions.join(' AND ')}`;
      const list = parseListQuery(query, UNIT_LIST_SPEC);
      if (list) {
        const listed = await runListQuery(tx, sql, params, list);
        return { rows: listed.rows ?? [], pagination: listed.pagination };
      }
      const [rows] = await tx.execute(`${sql}
         ORDER BY id ASC`, params);
      return { rows: rows ?? [], pagination: undefined };
    },

    async findUnitByCodeForShare(tx, { organizationId, code }) {
      const [rows] = await tx.execute(
        'SELECT id FROM education_units WHERE organization_id = ? AND code = ? LIMIT 1 FOR SHARE',
        [organizationId, code],
      );
      return rows?.[0] ?? null;
    },

    async findUnitByCodeExcludingIdForShare(tx, { organizationId, code, excludeId }) {
      const [rows] = await tx.execute(
        'SELECT id FROM education_units WHERE organization_id = ? AND code = ? AND id <> ? LIMIT 1 FOR SHARE',
        [organizationId, code, excludeId],
      );
      return rows?.[0] ?? null;
    },

    async findUnitStatusForShare(tx, { id, organizationId }) {
      const [rows] = await tx.execute(
        'SELECT id, organization_id, status FROM education_units WHERE id = ? AND organization_id = ? LIMIT 1 FOR SHARE',
        [id, organizationId],
      );
      return rows?.[0] ?? null;
    },

    async findUnitForUpdate(tx, { id, organizationId }) {
      const [rows] = await tx.execute(
        `SELECT id, organization_id, code, name, status, created_at, updated_at
         FROM education_units
         WHERE id = ? AND organization_id = ?
         LIMIT 1 FOR UPDATE`,
        [id, organizationId],
      );
      return rows?.[0] ?? null;
    },

    async insertUnit(tx, { organizationId, code, name }) {
      const [result] = await tx.execute(
        `INSERT INTO education_units (organization_id, code, name, status, created_at, updated_at)
         VALUES (?, ?, ?, 'active', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
        [organizationId, code, name],
      );
      return result?.insertId !== undefined ? String(result.insertId) : null;
    },

    async updateUnit(tx, { id, organizationId, code, name }) {
      await tx.execute(
        `UPDATE education_units
         SET code = ?, name = ?, updated_at = UTC_TIMESTAMP(3)
         WHERE id = ? AND organization_id = ?`,
        [code, name, id, organizationId],
      );
    },

    async archiveUnit(tx, { id, organizationId }) {
      await tx.execute(
        `UPDATE education_units
         SET status = 'archived', updated_at = UTC_TIMESTAMP(3)
         WHERE id = ? AND organization_id = ?`,
        [id, organizationId],
      );
    },

    async restoreUnit(tx, { id, organizationId }) {
      await tx.execute(
        `UPDATE education_units SET status = 'active', updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND organization_id = ?`,
        [id, organizationId],
      );
    },

    async listOpenProgramsOfUnit(tx, { organizationId, unitId }) {
      const [rows] = await tx.execute(
        `SELECT id, name FROM programs WHERE organization_id = ? AND education_unit_id = ? AND status <> 'archived' ORDER BY name FOR SHARE`,
        [organizationId, unitId],
      );
      return rows ?? [];
    },

    async listOpenCohortsOfProgram(tx, { organizationId, programId }) {
      const [rows] = await tx.execute(
        `SELECT id, name FROM cohorts WHERE organization_id = ? AND program_id = ? AND status <> 'archived' ORDER BY name FOR SHARE`,
        [organizationId, programId],
      );
      return rows ?? [];
    },

    async restoreProgram(tx, { id, organizationId }) {
      await tx.execute(
        `UPDATE programs SET status = 'active', updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND organization_id = ?`,
        [id, organizationId],
      );
    },

    async restoreCohort(tx, { id, organizationId, status }) {
      await tx.execute(
        `UPDATE cohorts SET status = ?, updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND organization_id = ?`,
        [status, id, organizationId],
      );
    },

    // --- Academic Hierarchy: Programs ---
    async listPrograms(tx, { organizationId, statusFilter = null, unitFilter = null, query = {} }) {
      const conditions = ['organization_id = ?'];
      const params = [organizationId];
      if (statusFilter) {
        conditions.push('status = ?');
        params.push(statusFilter);
      }
      if (unitFilter) {
        conditions.push('education_unit_id = ?');
        params.push(unitFilter);
      }
      const sql = `SELECT id, organization_id, education_unit_id, code, name, status, created_at, updated_at
         FROM programs
         WHERE ${conditions.join(' AND ')}`;
      const list = parseListQuery(query, PROGRAM_LIST_SPEC);
      if (list) {
        const listed = await runListQuery(tx, sql, params, list);
        return { rows: listed.rows ?? [], pagination: listed.pagination };
      }
      const [rows] = await tx.execute(`${sql}
         ORDER BY id ASC`, params);
      return { rows: rows ?? [], pagination: undefined };
    },

    async findProgramByCodeForShare(tx, { organizationId, code }) {
      const [rows] = await tx.execute(
        'SELECT id FROM programs WHERE organization_id = ? AND code = ? LIMIT 1 FOR SHARE',
        [organizationId, code],
      );
      return rows?.[0] ?? null;
    },

    async findProgramByCodeExcludingIdForShare(tx, { organizationId, code, excludeId }) {
      const [rows] = await tx.execute(
        'SELECT id FROM programs WHERE organization_id = ? AND code = ? AND id <> ? LIMIT 1 FOR SHARE',
        [organizationId, code, excludeId],
      );
      return rows?.[0] ?? null;
    },

    async findProgramStatusForShare(tx, { id, organizationId }) {
      const [rows] = await tx.execute(
        'SELECT id, organization_id, status FROM programs WHERE id = ? AND organization_id = ? LIMIT 1 FOR SHARE',
        [id, organizationId],
      );
      return rows?.[0] ?? null;
    },

    async findProgramForUpdate(tx, { id, organizationId }) {
      const [rows] = await tx.execute(
        `SELECT id, organization_id, education_unit_id, code, name, status, created_at, updated_at
         FROM programs
         WHERE id = ? AND organization_id = ?
         LIMIT 1 FOR UPDATE`,
        [id, organizationId],
      );
      return rows?.[0] ?? null;
    },

    async insertProgram(tx, { organizationId, educationUnitId, code, name }) {
      const [result] = await tx.execute(
        `INSERT INTO programs (organization_id, education_unit_id, code, name, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'active', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
        [organizationId, educationUnitId, code, name],
      );
      return result?.insertId !== undefined ? String(result.insertId) : null;
    },

    async updateProgram(tx, { id, organizationId, educationUnitId, code, name }) {
      await tx.execute(
        `UPDATE programs
         SET education_unit_id = ?, code = ?, name = ?, updated_at = UTC_TIMESTAMP(3)
         WHERE id = ? AND organization_id = ?`,
        [educationUnitId, code, name, id, organizationId],
      );
    },

    async archiveProgram(tx, { id, organizationId }) {
      await tx.execute(
        `UPDATE programs
         SET status = 'archived', updated_at = UTC_TIMESTAMP(3)
         WHERE id = ? AND organization_id = ?`,
        [id, organizationId],
      );
    },

    // --- Academic Hierarchy: Cohorts ---
    async listCohorts(tx, { organizationId, statusFilter = null, programFilter = null, query = {} }) {
      const conditions = ['organization_id = ?'];
      const params = [organizationId];
      if (statusFilter) {
        conditions.push('status = ?');
        params.push(statusFilter);
      }
      if (programFilter) {
        conditions.push('program_id = ?');
        params.push(programFilter);
      }
      const sql = `SELECT id, organization_id, program_id, code, name, term_label,
                start_date, end_date, similarity_pool_key, status, created_at, updated_at
         FROM cohorts
         WHERE ${conditions.join(' AND ')}`;
      const list = parseListQuery(query, COHORT_LIST_SPEC);
      if (list) {
        const listed = await runListQuery(tx, sql, params, list);
        return { rows: listed.rows ?? [], pagination: listed.pagination };
      }
      const [rows] = await tx.execute(`${sql}
         ORDER BY id ASC`, params);
      return { rows: rows ?? [], pagination: undefined };
    },

    async findCohortByCodeForShare(tx, { organizationId, code }) {
      const [rows] = await tx.execute(
        'SELECT id FROM cohorts WHERE organization_id = ? AND code = ? LIMIT 1 FOR SHARE',
        [organizationId, code],
      );
      return rows?.[0] ?? null;
    },

    async findCohortByCodeExcludingIdForShare(tx, { organizationId, code, excludeId }) {
      const [rows] = await tx.execute(
        'SELECT id FROM cohorts WHERE organization_id = ? AND code = ? AND id <> ? LIMIT 1 FOR SHARE',
        [organizationId, code, excludeId],
      );
      return rows?.[0] ?? null;
    },

    async findCohortForUpdate(tx, { id, organizationId }) {
      const [rows] = await tx.execute(
        `SELECT id, organization_id, program_id, code, name, term_label,
                start_date, end_date, similarity_pool_key, status, created_at, updated_at
         FROM cohorts
         WHERE id = ? AND organization_id = ?
         LIMIT 1 FOR UPDATE`,
        [id, organizationId],
      );
      return rows?.[0] ?? null;
    },

    async findCohortStatusForUpdate(tx, { id, organizationId }) {
      const [rows] = await tx.execute(
        'SELECT id, organization_id, name, status FROM cohorts WHERE id = ? AND organization_id = ? LIMIT 1 FOR UPDATE',
        [id, organizationId],
      );
      return rows?.[0] ?? null;
    },

    async insertCohort(tx, {
      organizationId,
      programId,
      code,
      name,
      termLabel,
      startDate,
      endDate,
      similarityPoolKey,
      status,
    }) {
      const [result] = await tx.execute(
        `INSERT INTO cohorts (
           organization_id, program_id, code, name, term_label,
           start_date, end_date, similarity_pool_key, status,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
        [organizationId, programId, code, name, termLabel, startDate, endDate, similarityPoolKey, status],
      );
      return result?.insertId !== undefined ? String(result.insertId) : null;
    },

    async updateCohort(tx, {
      id,
      organizationId,
      programId,
      code,
      name,
      termLabel,
      startDate,
      endDate,
      similarityPoolKey,
      status,
    }) {
      await tx.execute(
        `UPDATE cohorts
         SET program_id = ?, code = ?, name = ?, term_label = ?,
             start_date = ?, end_date = ?, similarity_pool_key = ?, status = ?,
             updated_at = UTC_TIMESTAMP(3)
         WHERE id = ? AND organization_id = ?`,
        [programId, code, name, termLabel, startDate, endDate, similarityPoolKey, status, id, organizationId],
      );
    },

    async archiveCohort(tx, { id, organizationId }) {
      await tx.execute(
        `UPDATE cohorts
         SET status = 'archived', updated_at = UTC_TIMESTAMP(3)
         WHERE id = ? AND organization_id = ?`,
        [id, organizationId],
      );
    },

    // --- Academic Hierarchy: Cohort Memberships ---
    async listCohortMembers(tx, { cohortId, statusFilter = null, query = {} }) {
      const conditions = ['cm.cohort_id = ?'];
      const params = [cohortId];
      if (statusFilter) {
        conditions.push('cm.status = ?');
        params.push(statusFilter);
      }
      const sql = `SELECT cm.id, cm.cohort_id, cm.org_membership_id, cm.user_id, cm.status,
                cm.enrolled_at, cm.revoked_at, cm.created_at, cm.updated_at, u.display_name
         FROM cohort_memberships cm JOIN users u ON u.id = cm.user_id
         WHERE ${conditions.join(' AND ')}`;
      const list = parseListQuery(query, MEMBER_LIST_SPEC);
      if (list) {
        const listed = await runListQuery(tx, sql, params, list);
        return { rows: listed.rows ?? [], pagination: listed.pagination };
      }
      const [rows] = await tx.execute(`${sql}
         ORDER BY cm.id ASC`, params);
      return { rows: rows ?? [], pagination: undefined };
    },

    async findCohortMemberByUserForUpdate(tx, { cohortId, userId }) {
      const [rows] = await tx.execute(
        'SELECT id, status FROM cohort_memberships WHERE cohort_id = ? AND user_id = ? LIMIT 1 FOR UPDATE',
        [cohortId, userId],
      );
      return rows?.[0] ?? null;
    },

    async findCohortMemberForUpdate(tx, { id, cohortId }) {
      const [rows] = await tx.execute(
        `SELECT id, cohort_id, org_membership_id, user_id, status,
                enrolled_at, revoked_at, created_at, updated_at
         FROM cohort_memberships
         WHERE id = ? AND cohort_id = ?
         LIMIT 1 FOR UPDATE`,
        [id, cohortId],
      );
      return rows?.[0] ?? null;
    },

    async insertCohortMember(tx, { cohortId, orgMembershipId, userId }) {
      const [result] = await tx.execute(
        `INSERT INTO cohort_memberships (
           cohort_id, org_membership_id, user_id, status,
           enrolled_at, revoked_at, created_at, updated_at
         ) VALUES (?, ?, ?, 'active', UTC_TIMESTAMP(3), NULL, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
        [cohortId, orgMembershipId, userId],
      );
      return result?.insertId !== undefined ? String(result.insertId) : null;
    },

    async reactivateCohortMember(tx, { id, cohortId, orgMembershipId }) {
      await tx.execute(
        `UPDATE cohort_memberships
         SET org_membership_id = ?, status = 'active', enrolled_at = UTC_TIMESTAMP(3),
             revoked_at = NULL, updated_at = UTC_TIMESTAMP(3)
         WHERE id = ? AND cohort_id = ? AND status = 'revoked'`,
        [orgMembershipId, id, cohortId],
      );
    },

    async revokeCohortMember(tx, { id, cohortId }) {
      await tx.execute(
        `UPDATE cohort_memberships
         SET status = 'revoked', revoked_at = UTC_TIMESTAMP(3), updated_at = UTC_TIMESTAMP(3)
         WHERE id = ? AND cohort_id = ?`,
        [id, cohortId],
      );
    },

    // --- Academic Hierarchy: Instructor Assignments ---
    async listCohortInstructors(tx, { cohortId, organizationId, statusFilter = null, roleScopeFilter = null, query = {} }) {
      const conditions = ['ia.cohort_id = ?', 'ia.organization_id = ?'];
      const params = [cohortId, organizationId];
      if (statusFilter) {
        conditions.push('ia.status = ?');
        params.push(statusFilter);
      }
      if (roleScopeFilter) {
        conditions.push('ia.role_scope = ?');
        params.push(roleScopeFilter);
      }
      const sql = `SELECT ia.id, ia.cohort_id, ia.org_membership_id, ia.user_id, ia.organization_id,
                ia.role_scope, ia.status, ia.assigned_at, ia.revoked_at, ia.created_at, ia.updated_at, u.display_name
         FROM instructor_assignments ia JOIN users u ON u.id = ia.user_id
         WHERE ${conditions.join(' AND ')}`;
      const list = parseListQuery(query, INSTRUCTOR_LIST_SPEC);
      if (list) {
        const listed = await runListQuery(tx, sql, params, list);
        return { rows: listed.rows ?? [], pagination: listed.pagination };
      }
      const [rows] = await tx.execute(`${sql}
         ORDER BY ia.id ASC`, params);
      return { rows: rows ?? [], pagination: undefined };
    },

    async findInstructorAssignmentByKeyForUpdate(tx, { cohortId, userId, roleScope }) {
      const [rows] = await tx.execute(
        'SELECT id, status FROM instructor_assignments WHERE cohort_id = ? AND user_id = ? AND role_scope = ? LIMIT 1 FOR UPDATE',
        [cohortId, userId, roleScope],
      );
      return rows?.[0] ?? null;
    },

    async findInstructorAssignmentForUpdate(tx, { id, cohortId, organizationId }) {
      const [rows] = await tx.execute(
        `SELECT id, cohort_id, org_membership_id, user_id, organization_id,
                role_scope, status, assigned_at, revoked_at, created_at, updated_at
         FROM instructor_assignments
         WHERE id = ? AND cohort_id = ? AND organization_id = ?
         LIMIT 1 FOR UPDATE`,
        [id, cohortId, organizationId],
      );
      return rows?.[0] ?? null;
    },

    async insertInstructorAssignment(tx, { cohortId, orgMembershipId, userId, organizationId, roleScope }) {
      const [result] = await tx.execute(
        `INSERT INTO instructor_assignments (
           cohort_id, org_membership_id, user_id, organization_id, role_scope,
           status, assigned_at, revoked_at, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, 'active', UTC_TIMESTAMP(3), NULL, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
        [cohortId, orgMembershipId, userId, organizationId, roleScope],
      );
      return result?.insertId !== undefined ? String(result.insertId) : null;
    },

    async reactivateInstructorAssignment(tx, { id, cohortId, organizationId, orgMembershipId }) {
      await tx.execute(
        `UPDATE instructor_assignments
         SET org_membership_id = ?, status = 'active', assigned_at = UTC_TIMESTAMP(3),
             revoked_at = NULL, updated_at = UTC_TIMESTAMP(3)
         WHERE id = ? AND cohort_id = ? AND organization_id = ? AND status = 'revoked'`,
        [orgMembershipId, id, cohortId, organizationId],
      );
    },

    async revokeInstructorAssignment(tx, { id, cohortId, organizationId }) {
      await tx.execute(
        `UPDATE instructor_assignments
         SET status = 'revoked', revoked_at = UTC_TIMESTAMP(3), updated_at = UTC_TIMESTAMP(3)
         WHERE id = ? AND cohort_id = ? AND organization_id = ?`,
        [id, cohortId, organizationId],
      );
    },
  });
}

export const educationRepository = createEducationRepository();
