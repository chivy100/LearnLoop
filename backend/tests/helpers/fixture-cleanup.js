import { assertSafeDbTarget } from '../../../db/seeds/env-guard.js';

/**
 * Exact Child -> Parent fixture cleanup order matching (Zero TRUNCATE, zero DROP, zero FK_CHECKS=0).
 * Tables conditional / are included only if caller provides explicit IDs for them;
 * otherwise empty ID arrays are safely skipped.
 */
export const CHILD_TO_PARENT_CLEANUP_STEPS = Object.freeze([
  // Wave Leaf Audits & Community / Support Interactions (008 -> 006)
  { table: 'moderation_actions', keyColumn: 'id' },
  { table: 'content_reports', keyColumn: 'id' },
  { table: 'content_reactions', keyColumn: 'id' },
  // Delete child comments (depth=2) before parents (depth=1) without violating chk_pc_parent_depth
  { table: 'post_comments', keyColumn: 'id', orderBy: 'depth DESC, id DESC' },
  { table: 'community_posts', keyColumn: 'id' },
  { table: 'you_said_we_did_items', keyColumn: 'id' },
  { table: 'proposal_updates', keyColumn: 'id' },
  { table: 'improvement_proposals', keyColumn: 'id' },
  { table: 'aggregate_snapshots', keyColumn: 'id' },
  { table: 'case_responses', keyColumn: 'id' },
  { table: 'case_status_history', keyColumn: 'id' },
  { table: 'support_cases', keyColumn: 'id' },
  { table: 'feedback_restricted_linkages', keyColumn: 'feedback_id' },
  { table: 'feedback_submissions', keyColumn: 'id' },
  { table: 'learning_pulses', keyColumn: 'id' },

  // Wave Containers & Growth Children (005 -> 004)
  { table: 'group_owner_offers', keyColumn: 'id' },
  { table: 'group_memberships', keyColumn: 'id' },
  { table: 'study_groups', keyColumn: 'id' },
  { table: 'instructor_assignments', keyColumn: 'id' },
  { table: 'cohort_memberships', keyColumn: 'id' },
  { table: 'cohorts', keyColumn: 'id' },
  { table: 'programs', keyColumn: 'id' },
  { table: 'education_units', keyColumn: 'id' },
  { table: 'user_notifications', keyColumn: 'id' },
  { table: 'account_closure_requests', keyColumn: 'id' },
  { table: 'user_contextual_dismissals', keyColumn: 'id' },
  { table: 'user_onboarding_step_progress', keyColumn: 'id' },
  { table: 'user_onboarding_progress', keyColumn: 'id' },
  { table: 'consent_records', keyColumn: 'id' },
  { table: 'learning_journals', keyColumn: 'id' },
  { table: 'roadmap_items', keyColumn: 'id' },
  { table: 'roadmaps', keyColumn: 'id' },
  { table: 'skill_check_attempts', keyColumn: 'id' },
  { table: 'membership_scoped_shares', keyColumn: 'id' },
  { table: 'skill_evidence_reviews', keyColumn: 'id' },
  { table: 'skill_evidence', keyColumn: 'id' },
  { table: 'user_skills', keyColumn: 'id' },
  { table: 'career_goals', keyColumn: 'id' },
  { table: 'learner_profiles', keyColumn: 'user_id' },
  { table: 'watchlist_items', keyColumn: 'id' },
  { table: 'watchlists', keyColumn: 'id' },

  // Wave Market & Identity Core (002 -> 001)
  { table: 'market_report_sources', keyColumn: 'market_report_id' },
  { table: 'market_reports', keyColumn: 'id' },
  { table: 'job_posting_skills', keyColumn: 'job_posting_id' },
  { table: 'job_postings', keyColumn: 'id' },
  { table: 'import_rows', keyColumn: 'id' },
  { table: 'import_batches', keyColumn: 'id' },
  { table: 'taxonomy_proposals', keyColumn: 'id' },
  { table: 'role_skill_requirements', keyColumn: 'id' },
  { table: 'skill_aliases', keyColumn: 'id' },
  { table: 'skill_check_questions', keyColumn: 'id' },
  { table: 'skill_checks', keyColumn: 'id' },
  { table: 'onboarding_steps', keyColumn: 'id' },
  { table: 'onboarding_programs', keyColumn: 'id' },
  { table: 'canonical_skills_unlink_self', tableName: 'canonical_skills', action: 'unlink_self_fk', selfFkColumn: 'replaced_by_skill_id', keyColumn: 'id' },
  { table: 'canonical_skills', keyColumn: 'id' },
  { table: 'canonical_roles_unlink_self', tableName: 'canonical_roles', action: 'unlink_self_fk', selfFkColumn: 'replaced_by_role_id', keyColumn: 'id' },
  { table: 'canonical_roles', keyColumn: 'id' },
  { table: 'data_sources', keyColumn: 'id' },
  { table: 'ai_invocation_logs', keyColumn: 'id' },
  { table: 'audit_logs', keyColumn: 'id' },
  { table: 'membership_roles', keyColumn: 'id' },
  { table: 'org_memberships', keyColumn: 'id' },
  { table: 'organizations', keyColumn: 'id' },
  { table: 'account_status_history', keyColumn: 'id' },
  { table: 'platform_role_grants', keyColumn: 'id' },
  // Delete rotated ancestors before successors (T0 -> T1 -> ... -> Tn) using real replaced_by_session_id graph
  { table: 'auth_sessions', keyColumn: 'id', action: 'topological_delete_by_fk', selfFkColumn: 'replaced_by_session_id' },
  { table: 'user_security_tokens', keyColumn: 'id' },
  { table: 'credentials', keyColumn: 'user_id' },
  { table: 'users', keyColumn: 'id' },
]);

function normalizeExactIds(rawIds) {
  if (!Array.isArray(rawIds) || rawIds.length === 0) return [];
  const seen = new Set();
  const out = [];
  for (const id of rawIds) {
    const num = Number(id);
    if (!Number.isSafeInteger(num) || num <= 0) {
      const err = new Error(`Invalid fixture cleanup exact ID: ${String(id)}`);
      err.code = 'INVALID_CLEANUP_ID';
      throw err;
    }
    if (!seen.has(num)) {
      seen.add(num);
      out.push(num);
    }
  }
  return out;
}

function coerceDbPositiveId(rawId, label) {
  const num = Number(rawId);
  if (!Number.isSafeInteger(num) || num <= 0) {
    const err = new Error(`Invalid ${label} value in fixture graph: ${String(rawId)}`);
    err.code = 'INVALID_FIXTURE_GRAPH';
    throw err;
  }
  return num;
}

/**
 * Resolve topological delete order for self-referencing auth_sessions rows (`A.replaced_by_session_id = B.id`):
 * A depends on (must be deleted BEFORE) B so fk_as_replaced_by ON DELETE RESTRICT is never violated and
 * chk_as_state_consistency is never broken by mutating rotated state.
 * Fails closed on cycles, self-references, invalid fan-in relationships, or references outside trackedIds.
 */
export function resolveSelfReferencingDeleteOrder({
  rows,
  trackedIds,
  fkColumn = 'replaced_by_session_id',
  tableName = 'auth_sessions',
}) {
  if (!Array.isArray(rows)) {
    const err = new Error(`Invalid query result inspecting ${tableName} dependency graph`);
    err.code = 'INVALID_FIXTURE_GRAPH';
    throw err;
  }

  const trackedSet = new Set(trackedIds);
  const rowMap = new Map();
  const inDegree = new Map();
  const seenReplacementTargets = new Set();

  for (const row of rows) {
    const id = coerceDbPositiveId(row?.id, `${tableName}.id`);
    if (!trackedSet.has(id)) {
      const err = new Error(
        `Fail-closed cleanup abort: external ${tableName} row ${id} outside tracked fixtures references a tracked row`,
      );
      err.code = 'EXTERNAL_FIXTURE_REFERENCE';
      throw err;
    }
    if (rowMap.has(id)) {
      const err = new Error(`Duplicate ${tableName} row id ${id} in cleanup graph`);
      err.code = 'INVALID_FIXTURE_GRAPH';
      throw err;
    }

    const rawNext = row?.[fkColumn];
    const nextId =
      rawNext === null || rawNext === undefined ? null : coerceDbPositiveId(rawNext, `${tableName}.${fkColumn}`);

    if (nextId !== null) {
      if (nextId === id) {
        const err = new Error(`Self-referencing cycle detected on ${tableName} row ${id}`);
        err.code = 'FIXTURE_DEPENDENCY_CYCLE';
        throw err;
      }
      if (!trackedSet.has(nextId)) {
        const err = new Error(
          `Fail-closed cleanup abort: ${tableName} row ${id} references external session ${nextId} outside tracked fixtures`,
        );
        err.code = 'EXTERNAL_FIXTURE_REFERENCE';
        throw err;
      }
      if (seenReplacementTargets.has(nextId)) {
        const err = new Error(
          `Invalid ${tableName} lineage: multiple rows reference the same ${fkColumn} target ${nextId}`,
        );
        err.code = 'INVALID_FIXTURE_GRAPH';
        throw err;
      }
      seenReplacementTargets.add(nextId);
    }

    rowMap.set(id, nextId);
    inDegree.set(id, 0);
  }

  for (const [id, nextId] of rowMap.entries()) {
    if (nextId !== null) {
      if (!rowMap.has(nextId)) {
        const err = new Error(
          `Fail-closed cleanup abort: ${tableName} row ${id} references missing/unloaded target ${nextId}`,
        );
        err.code = 'EXTERNAL_FIXTURE_REFERENCE';
        throw err;
      }
      inDegree.set(nextId, (inDegree.get(nextId) ?? 0) + 1);
    }
  }

  const queue = [];
  for (const id of trackedIds) {
    if (rowMap.has(id) && inDegree.get(id) === 0) {
      queue.push(id);
    }
  }

  const orderedDeleteIds = [];
  while (queue.length > 0) {
    const currentId = queue.shift();
    orderedDeleteIds.push(currentId);
    const nextId = rowMap.get(currentId);
    if (nextId !== null) {
      const updated = (inDegree.get(nextId) ?? 0) - 1;
      inDegree.set(nextId, updated);
      if (updated === 0) {
        queue.push(nextId);
      }
    }
  }

  if (orderedDeleteIds.length !== rowMap.size) {
    const err = new Error(`Cycle detected in ${tableName}.${fkColumn} fixture dependency graph`);
    err.code = 'FIXTURE_DEPENDENCY_CYCLE';
    throw err;
  }

  return orderedDeleteIds;
}

/**
 * Delete only exact tracked fixture IDs inside one fail-closed transaction strictly targeting learnloop_test.
 * Rejects wildcard cleanup and aborts transaction immediately if affectedRows deviates from expectedAffectedRows.
 */
export async function cleanupTrackedFixtures({
  dbGateway,
  appEnv,
  nodeEnv,
  databaseName,
  trackedIdsByTable = {},
  expectedAffectedByTable = {},
}) {
  assertSafeDbTarget({
    appEnv,
    nodeEnv,
    databaseName,
    operation: 'test_fixture_cleanup',
  });

  const executedSteps = [];

  await dbGateway.withTransaction(async (tx) => {
    for (const step of CHILD_TO_PARENT_CLEANUP_STEPS) {
      const targetTable = step.tableName ?? step.table;
      const ids = normalizeExactIds(trackedIdsByTable[targetTable]);
      if (ids.length === 0) continue;

      const placeholders = ids.map(() => '?').join(', ');

      if (step.action === 'topological_delete_by_fk') {
        const selectSql = `SELECT ${step.keyColumn}, ${step.selfFkColumn} FROM ${targetTable} WHERE ${step.keyColumn} IN (${placeholders}) OR ${step.selfFkColumn} IN (${placeholders})`;
        const [rows] = await tx.execute(selectSql, [...ids, ...ids]);
        const orderedDeleteIds = resolveSelfReferencingDeleteOrder({
          rows,
          trackedIds: ids,
          fkColumn: step.selfFkColumn,
          tableName: targetTable,
        });

        let totalAffected = 0;
        for (const deleteId of orderedDeleteIds) {
          const delSql = `DELETE FROM ${targetTable} WHERE ${step.keyColumn} = ?`;
          const [delResult] = await tx.execute(delSql, [deleteId]);
          totalAffected += Number(delResult?.affectedRows ?? 0);
        }

        if (Object.hasOwn(expectedAffectedByTable, targetTable)) {
          const expected = expectedAffectedByTable[targetTable];
          if (totalAffected !== expected) {
            const err = new Error(
              `Fixture cleanup affectedRows mismatch on "${targetTable}": expected ${expected}, actual ${totalAffected}`,
            );
            err.code = 'CLEANUP_AFFECTED_ROWS_MISMATCH';
            throw err;
          }
        }

        executedSteps.push({
          action: 'topological_delete_by_fk',
          table: targetTable,
          idCount: ids.length,
          deletedIds: orderedDeleteIds,
          affectedRows: totalAffected,
        });
        continue;
      }

      if (step.action === 'unlink_self_fk') {
        const sql = `UPDATE ${targetTable} SET ${step.selfFkColumn} = NULL WHERE ${step.keyColumn} IN (${placeholders})`;
        await tx.execute(sql, ids);
        executedSteps.push({ action: 'unlink_self_fk', table: targetTable, idCount: ids.length });
        continue;
      }

      const orderClause = step.orderBy ? ` ORDER BY ${step.orderBy}` : '';
      const sql = `DELETE FROM ${targetTable} WHERE ${step.keyColumn} IN (${placeholders})${orderClause}`;
      const [result] = await tx.execute(sql, ids);
      const affected = Number(result?.affectedRows ?? 0);

      if (Object.hasOwn(expectedAffectedByTable, targetTable)) {
        const expected = expectedAffectedByTable[targetTable];
        if (affected !== expected) {
          const err = new Error(
            `Fixture cleanup affectedRows mismatch on "${targetTable}": expected ${expected}, actual ${affected}`,
          );
          err.code = 'CLEANUP_AFFECTED_ROWS_MISMATCH';
          throw err;
        }
      }

      executedSteps.push({ action: 'delete', table: targetTable, idCount: ids.length, affectedRows: affected });
    }
  });

  return Object.freeze({ executedSteps });
}
