import { wordsKey } from '../../shared/text-key.js';
import { EducationError, fail } from './education-errors.js';
import { REPORT_CODES } from './report-catalogue.js';
import { isBannedPrivacyKey } from './suppression-solver.js';
import { educationRepository } from './education.repository.js';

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

function addToPerson(byPerson, userId, value) {
  const person = byPerson.get(String(userId)) ?? { sum: 0, count: 0 };
  person.sum += value;
  person.count += 1;
  byPerson.set(String(userId), person);
}

/** Each person counts once: their own average first, then the average of those. */
function meanOfPeople(byPerson) {
  if (byPerson.size === 0) return null;
  let sum = 0;
  for (const person of byPerson.values()) sum += person.sum / person.count;
  return sum / byPerson.size;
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
export function createLearningSupportAggregatePort({
  AppError = EducationError,
  repository = educationRepository,
} = {}) {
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
        const rows = await repository.findFeedbackTopicAggregateRows(tx, {
          organizationId,
          startIso,
          endIso,
          cohortIds,
        });

        const byTopic = new Map();
        const poolTotals = new Map();
        const scopeNames = new Map();
        const similarityByCohort = {};
        for (const row of rows ?? []) {
          const cid = String(row.cohort_id);
          const simKey = row.similarity_pool_key ? String(row.similarity_pool_key) : `cohort:${cid}`;
          if (row.similarity_pool_key) similarityByCohort[cid] = String(row.similarity_pool_key);
          const topicLabel = String(row.topic);
          const topicCode = wordsKey(topicLabel, '_') || 'topic';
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
          if (!scopeNames.has(simKey)) scopeNames.set(simKey, new Set());
          if (row.cohort_label) scopeNames.get(simKey).add(String(row.cohort_label));
        }

        const cells = Array.from(byTopic.values()).map((entry) => {
          const poolTotal = poolTotals.get(entry.similarityKey) ?? 0;
          const sharePct = poolTotal > 0 ? Number(((entry.responseCount / poolTotal) * 100).toFixed(2)) : 0;
          return {
            id: entry.id,
            label: entry.label,
            similarityKey: entry.similarityKey,
            scopeNames: [...(scopeNames.get(entry.similarityKey) ?? [])].sort(),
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

      const rows = await repository.findLearningPulseAggregateRows(tx, {
        organizationId,
        startIso,
        endIso,
        cohortIds,
        measureDifficulty: reportCode === REPORT_CODES.COHORT_PULSE_DIFFICULTY,
      });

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
          confidence: new Map(),
          difficulty: new Map(),
          total: 0,
        };
        existing.contributorIds.push(String(row.user_id));
        if (isEmployerOnly) (existing.cohorts ??= new Set()).add(String(row.cohort_id));
        if (row.confidence_score !== null && row.confidence_score !== undefined) {
          addToPerson(existing.confidence, row.user_id, Number(row.confidence_score));
        }
        if (row.difficulty_level !== null && row.difficulty_level !== undefined) {
          addToPerson(existing.difficulty, row.user_id, Number(row.difficulty_level) >= 4 ? 1 : 0);
        }
        existing.total += 1;
        byCohort.set(cid, existing);
      }

      const readable = Array.from(byCohort.values()).filter((entry) => !isEmployerOnly || entry.cohorts.size >= 2);
      const cells = readable.map((entry) => {
        const confidence = meanOfPeople(entry.confidence);
        const meanConfidence = confidence === null ? null : Number(confidence.toFixed(2));
        // The people counted for the privacy threshold must be the people behind every figure shown.
        const everyoneRated = entry.difficulty.size === new Set(entry.contributorIds).size;
        const difficultyRate = everyoneRated ? Number(meanOfPeople(entry.difficulty).toFixed(4)) : null;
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
