import { EducationError, fail } from './education-errors.js';
import { REPORT_CODES } from './report-catalogue.js';
import { isBannedPrivacyKey } from './suppression-solver.js';

/**
 * Forbidden keys that must NEVER leak out of the Support -> Education read-only aggregate port.
 * Exact normalized match (case/underscore/hyphen insensitive) plus pattern check via isBannedPrivacyKey.
 * Note: `contributorIds` is permitted strictly on each cell entry for server-side N=10 Set suppression.
 */
export const FORBIDDEN_PORT_OUTPUT_KEYS = Object.freeze([
  'learning_journals',
  'learningJournals',
  'journal',
  'journalText',
  'body',
  'notes',
  'public_id',
  'publicId',
  'sender_email',
  'senderEmail',
  'email',
  'target_recipient_user_id',
  'targetRecipientUserId',
  'sender_user_id',
  'senderUserId',
  'user_id',
  'userId',
  'learner_id',
  'learnerId',
  'learner_name',
  'learnerName',
  'learner_email',
  'learnerEmail',
  'feedback_restricted_linkages',
  'feedback_sender_refs',
  'sender_ref',
  'feedbackRestrictedLinkages',
  'rawFeedback',
  'privateNote',
  'privateNotes',
  'verbatim',
  'riskScore',
  'predictiveRisk',
  'dropoutRisk',
  'password',
  'token',
  'secret',
]);

const FORBIDDEN_KEY_NORM_SET = new Set(
  FORBIDDEN_PORT_OUTPUT_KEYS.map((key) => key.replace(/[^a-z0-9]/gi, '').toLowerCase()),
);

const SQL_DATETIME_PATTERN = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d{1,3})?$/;

function isForbiddenPortKey(key) {
  if (typeof key !== 'string') return false;
  const normalized = key.replace(/[^a-z0-9]/gi, '').toLowerCase();
  return FORBIDDEN_KEY_NORM_SET.has(normalized) || isBannedPrivacyKey(key);
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function toSqlUtcDateTime(value, fieldName, ErrorClass) {
  if (typeof value === 'string' && SQL_DATETIME_PATTERN.test(value.trim())) {
    return value.trim();
  }
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) {
    fail(
      422,
      'VALIDATION_ERROR',
      `${fieldName} must be a valid timestamp`,
      [{ field: fieldName, issue: 'INVALID_TIMESTAMP', message: 'Expected valid UTC timestamp' }],
      ErrorClass,
    );
  }
  return date.toISOString().slice(0, 23).replace('T', ' ');
}

function scanObjectForForbiddenKeys(value, { ErrorClass, context, ignoreTopLevelKeys = [] }) {
  const ignored = new Set(ignoreTopLevelKeys);
  const seen = new WeakSet();

  const walk = (node, depth) => {
    if (node === null || node === undefined || typeof node !== 'object') return;
    if (seen.has(node)) {
      fail(422, 'VALIDATION_ERROR', `Circular reference rejected in ${context}`, undefined, ErrorClass);
    }
    seen.add(node);

    if (Array.isArray(node)) {
      for (const item of node) {
        if (item && typeof item === 'object') walk(item, depth + 1);
      }
      return;
    }

    if (!isPlainObject(node)) {
      fail(422, 'VALIDATION_ERROR', `Non-plain object rejected in ${context}`, undefined, ErrorClass);
    }

    for (const [key, val] of Object.entries(node)) {
      if (depth === 0 && ignored.has(key)) continue;
      if (isForbiddenPortKey(key)) {
        fail(
          422,
          'PRIVATE_DATA_FORBIDDEN',
          `Forbidden field "${key}" rejected in ${context}`,
          [{ field: key, issue: 'FORBIDDEN_PORT_KEY', message: 'Field must not cross Support->Education aggregate port' }],
          ErrorClass,
        );
      }
      if (val && typeof val === 'object') {
        walk(val, depth + 1);
      }
    }
  };

  walk(value, 0);
}

/**
 * Strict sanitizer verifying zero forbidden Support raw/PII/journal/linkage fields leak out
 * of `getAggregateContributorsAndTopics`.
 */
export function sanitizeAggregatePortOutput(output, { ErrorClass = EducationError } = {}) {
  if (!isPlainObject(output)) {
    fail(500, 'INTERNAL_ERROR', 'Aggregate port output must be a plain object', undefined, ErrorClass);
  }
  // Check top-level keys of the port envelope (reject forbidden keys alongside cells/similarityKeyByCohort).
  for (const key of Object.keys(output)) {
    if (isForbiddenPortKey(key)) {
      fail(
        422,
        'PRIVATE_DATA_FORBIDDEN',
        `Forbidden field "${key}" rejected in learning-support aggregate port output`,
        [{ field: key, issue: 'FORBIDDEN_PORT_KEY', message: 'Field must not cross Support->Education aggregate port' }],
        ErrorClass,
      );
    }
  }
  if (!Array.isArray(output.cells)) {
    fail(500, 'INTERNAL_ERROR', 'Aggregate port output requires a cells array', undefined, ErrorClass);
  }
  for (const cell of output.cells) {
    if (!isPlainObject(cell)) {
      fail(500, 'INTERNAL_ERROR', 'Aggregate port cell must be a plain object', undefined, ErrorClass);
    }
    scanObjectForForbiddenKeys(cell, {
      ErrorClass,
      context: 'learning-support aggregate port cell',
      ignoreTopLevelKeys: ['contributorIds'],
    });
  }
  if (output.similarityKeyByCohort !== undefined && output.similarityKeyByCohort !== null) {
    if (!isPlainObject(output.similarityKeyByCohort)) {
      fail(500, 'INTERNAL_ERROR', 'Aggregate port similarityKeyByCohort must be a plain object or null', undefined, ErrorClass);
    }
    scanObjectForForbiddenKeys(output.similarityKeyByCohort, {
      ErrorClass,
      context: 'learning-support aggregate port similarityKeyByCohort',
    });
  }
  return output;
}

/**
 * Read-only Support -> Education aggregate port adapter aligned strictly with:
 * - db/migrations/005_edu_hierarchy_and_community_core.sql (cohorts)
 * - db/migrations/006_learning_support_core.sql (learning_pulses, feedback_submissions, feedback_restricted_linkages)
 * - db/migrations/009_po_db_01_forward_compliance.sql (timestamps)
 *
 * Strictly NEVER queries learning_journals, lp.notes, fs.body, fs.public_id, or fs.target_recipient_user_id.
 * Reads the sender pseudonym / lp.user_id strictly into the server-side `contributorIds` array for N=10 Set suppression.
 * Zero external npm imports.
 */
export function createLearningSupportAggregatePort({ AppError = EducationError } = {}) {
  return Object.freeze({
    async getAggregateContributorsAndTopics({
      tx,
      organizationId,
      cohortIds = [],
      periodStart,
      periodEnd,
      reportCode,
      isEmployerOnly = false,
    } = {}) {
      if (!tx || typeof tx.execute !== 'function') {
        fail(500, 'INTERNAL_ERROR', 'Aggregate port requires an active transaction executor', undefined, AppError);
      }
      if (organizationId === undefined || organizationId === null || String(organizationId).trim() === '') {
        fail(422, 'VALIDATION_ERROR', 'organizationId is required for aggregate port query', undefined, AppError);
      }
      if (!Array.isArray(cohortIds)) {
        fail(422, 'VALIDATION_ERROR', 'cohortIds must be an array for aggregate port query', undefined, AppError);
      }

      const startIso = toSqlUtcDateTime(periodStart, 'periodStart', AppError);
      const endIso = toSqlUtcDateTime(periodEnd, 'periodEnd', AppError);

      if (reportCode === REPORT_CODES.COHORT_FEEDBACK_TOPICS) {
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

        const byTopic = new Map();
        const poolTotals = new Map();
        const similarityByCohort = {};
        for (const row of rows ?? []) {
          const cid = String(row.cohort_id);
          const simKey = row.similarity_pool_key ? String(row.similarity_pool_key) : `cohort:${cid}`;
          if (row.similarity_pool_key) similarityByCohort[cid] = String(row.similarity_pool_key);
          const topicLabel = String(row.topic);
          const topicCode = topicLabel
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '_')
            .replace(/^_+|_+$/g, '')
            || 'topic';
          const key = `${simKey}::${topicCode}`;
          const existing = byTopic.get(key) ?? {
            id: key,
            label: topicLabel,
            similarityKey: simKey,
            contributorIds: [],
            topicCode,
            responseCount: 0,
          };
          existing.contributorIds.push(String(row.sender_ref));
          existing.responseCount += 1;
          byTopic.set(key, existing);
          poolTotals.set(simKey, (poolTotals.get(simKey) ?? 0) + 1);
        }

        const cells = Array.from(byTopic.values()).map((entry) => {
          const poolTotal = poolTotals.get(entry.similarityKey) ?? 0;
          const sharePct = poolTotal > 0 ? Number(((entry.responseCount / poolTotal) * 100).toFixed(2)) : 0;
          return {
            id: entry.id,
            label: entry.label,
            similarityKey: entry.similarityKey,
            contributorIds: entry.contributorIds,
            value: sharePct,
            metrics: {
              topicCode: entry.topicCode,
              topicLabel: entry.label,
              sharePct,
            },
          };
        });

        return sanitizeAggregatePortOutput(
          { cells, similarityKeyByCohort: similarityByCohort },
          { ErrorClass: AppError },
        );
      }

      const cohortFilter = cohortIds.length > 0
        ? `AND lp.cohort_id IN (${cohortIds.map(() => '?').join(', ')})`
        : '';
      const cohortParams = cohortIds.length > 0 ? cohortIds : [];
      // A check-in without the measured value is no response: not in the mean, not towards N.
      const measured = reportCode === REPORT_CODES.COHORT_PULSE_DIFFICULTY ? 'lp.difficulty_level' : 'lp.confidence_score';
      const [rows] = await tx.execute(
        `SELECT lp.cohort_id, c.name AS cohort_label, c.similarity_pool_key,
                lp.confidence_score, lp.difficulty_level, lp.user_id
         FROM learning_pulses lp
         JOIN cohorts c ON c.id = lp.cohort_id AND c.organization_id = lp.organization_id
         WHERE lp.organization_id = ?
           AND lp.cohort_id IS NOT NULL
           AND ${measured} IS NOT NULL
           AND lp.submitted_at >= ? AND lp.submitted_at < ?
           ${cohortFilter}`,
        [organizationId, startIso, endIso, ...cohortParams],
      );

      const byCohort = new Map();
      const similarityByCohort = {};
      for (const row of rows ?? []) {
        // An outside partner reads one row per pool of comparable classes, never a named class.
        // A pool with data from a single class is left out: it would be that class under another name.
        if (isEmployerOnly && !row.similarity_pool_key) continue;
        const cid = isEmployerOnly ? String(row.similarity_pool_key) : String(row.cohort_id);
        const simKey = row.similarity_pool_key ? String(row.similarity_pool_key) : `cohort:${cid}`;
        if (row.similarity_pool_key && !isEmployerOnly) similarityByCohort[cid] = String(row.similarity_pool_key);
        const existing = byCohort.get(cid) ?? {
          id: cid,
          label: isEmployerOnly ? cid : String(row.cohort_label ?? cid),
          similarityKey: simKey,
          contributorIds: [],
          confidenceSum: 0,
          highDifficultyCount: 0,
          scored: 0,
          rated: 0,
          total: 0,
        };
        existing.contributorIds.push(String(row.user_id));
        if (isEmployerOnly) (existing.cohorts ??= new Set()).add(String(row.cohort_id));
        if (row.confidence_score !== null && row.confidence_score !== undefined) {
          existing.confidenceSum += Number(row.confidence_score);
          existing.scored += 1;
        }
        if (row.difficulty_level !== null && row.difficulty_level !== undefined) existing.rated += 1;
        existing.highDifficultyCount += Number(row.difficulty_level ?? 0) >= 4 ? 1 : 0;
        existing.total += 1;
        byCohort.set(cid, existing);
      }

      const readable = Array.from(byCohort.values()).filter((entry) => !isEmployerOnly || entry.cohorts.size >= 2);
      const cells = readable.map((entry) => {
        const meanConfidence = entry.scored > 0 ? Number((entry.confidenceSum / entry.scored).toFixed(2)) : 0;
        const difficultyRate = entry.rated > 0 ? Number((entry.highDifficultyCount / entry.rated).toFixed(4)) : 0;
        const value = reportCode === REPORT_CODES.COHORT_PULSE_DIFFICULTY ? difficultyRate : meanConfidence;
        return {
          id: entry.id,
          label: entry.label,
          similarityKey: entry.similarityKey,
          contributorIds: entry.contributorIds,
          value,
          metrics: {
            cohortPoolLabel: entry.label,
            meanConfidence,
            difficultyRate,
            responseCount: entry.total,
          },
        };
      });

      return sanitizeAggregatePortOutput(
        { cells, similarityKeyByCohort: similarityByCohort },
        { ErrorClass: AppError },
      );
    },
  });
}
