import { createHmac, hkdfSync } from 'node:crypto';
import { evaluateCompositionLedger } from './report-catalogue.js';
import { EducationError, fail } from './education-errors.js';
import { policyParameters } from '../../config/policy-parameters.js';

/**
 * the groups of people that aggregate reports have shown, kept in MySQL for a limited time as keyed
 * tokens. Shared by every account and every application instance.
 */
export const RETENTION_HOURS = policyParameters.ledgerRetentionHours;
export const MAX_ENTRIES_PER_ACTOR = policyParameters.ledgerMaxPerActor;
export const MAX_ENTRIES_PER_SCOPE = policyParameters.ledgerMaxPerScope;

export function datasetOf(reportCode) {
  return /feedback/iu.test(String(reportCode)) ? 'feedback' : 'pulse';
}

const sqlTime = (ms) => new Date(ms).toISOString().replace('T', ' ').replace('Z', '');

export function createQueryLedger({ secret, AppError = EducationError } = {}) {
  if (typeof secret !== 'string' || secret.length < 32) throw new Error('The query ledger requires a server secret');
  const key = Buffer.from(hkdfSync('sha256', Buffer.from(secret, 'utf8'), Buffer.alloc(0), 'learnloop:analytics-query-ledger:v1', 32));
  const mac = (text) => createHmac('sha256', key).update(text).digest('hex');

  return Object.freeze({
    /**
     * Checks the groups a report is about to show and remembers them, inside the report's own
     * transaction. Throws when showing them would single out fewer than ten people; then nothing
     * of the report may be returned.
     */
    async admit({ tx, organizationId, actorUserId, reportCode, period, groups }) {
      const dataset = datasetOf(reportCode);
      const start = Number(period.startUtc);
      const end = Number(period.endUtc);
      const seen = new Set();
      const candidates = [];
      for (const group of groups) {
        const tokens = [...new Set(group.map((id) => mac(`${organizationId}|${dataset}|${String(id).trim()}`).slice(0, 32)))].sort();
        if (tokens.length === 0) continue;
        const fingerprint = mac(`${organizationId}|${dataset}|${start}|${end}|${tokens.join(',')}`);
        if (!seen.has(fingerprint)) candidates.push({ fingerprint, tokens });
        seen.add(fingerprint);
      }
      if (candidates.length === 0) return { recorded: 0 };

      // One report of a scope is checked at a time: this row stays locked until the report commits.
      await tx.execute(
        'INSERT INTO analytics_query_scopes (organization_id, dataset, touched_at) VALUES (?, ?, UTC_TIMESTAMP(3)) ON DUPLICATE KEY UPDATE touched_at = UTC_TIMESTAMP(3)',
        [organizationId, dataset],
      );
      await tx.execute('DELETE FROM analytics_query_releases WHERE organization_id = ? AND dataset = ? AND expires_at <= UTC_TIMESTAMP(3)', [organizationId, dataset]);
      // A locking read sees what other transactions have just committed, not this transaction's snapshot.
      const [rows] = await tx.execute(
        'SELECT fingerprint, actor_user_id AS actorId, period_start AS periodStart, period_end AS periodEnd, member_tokens AS tokens FROM analytics_query_releases WHERE organization_id = ? AND dataset = ? FOR SHARE',
        [organizationId, dataset],
      );
      const time = (value) => (value instanceof Date ? value.getTime() : Date.parse(`${String(value).replace(' ', 'T')}Z`));
      const priors = rows.map((row) => ({
        period: { startUtc: time(row.periodStart), endUtc: time(row.periodEnd) },
        cohortIds: [],
        contributorIds: typeof row.tokens === 'string' ? JSON.parse(row.tokens) : row.tokens,
      }));
      for (const candidate of candidates) {
        evaluateCompositionLedger({
          priorQueries: priors,
          candidateQuery: { period: { startUtc: start, endUtc: end }, cohortIds: [], contributorIds: candidate.tokens },
          ErrorClass: AppError,
        });
      }

      const known = new Set(rows.map((row) => row.fingerprint));
      const fresh = candidates.filter((candidate) => !known.has(candidate.fingerprint));
      const mine = rows.filter((row) => String(row.actorId) === String(actorUserId)).length;
      if (mine + fresh.length > MAX_ENTRIES_PER_ACTOR || rows.length + fresh.length > MAX_ENTRIES_PER_SCOPE) {
        fail(429, 'QUERY_BUDGET_EXCEEDED', 'Too many different report views recently', undefined, AppError);
      }
      for (const candidate of fresh) {
        await tx.execute(
          `INSERT INTO analytics_query_releases (organization_id, dataset, fingerprint, actor_user_id, period_start, period_end, member_tokens, created_at, expires_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(3), DATE_ADD(UTC_TIMESTAMP(3), INTERVAL ${RETENTION_HOURS} HOUR))`,
          [organizationId, dataset, candidate.fingerprint, actorUserId, sqlTime(start), sqlTime(end), JSON.stringify(candidate.tokens)],
        );
      }
      return { recorded: fresh.length };
    },
  });
}
