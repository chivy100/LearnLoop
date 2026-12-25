/**
 * Numbers the product owner has not yet fixed as policy. The defaults are what the code proposes;
 * set the variable to change one. A value that is not a whole number in range stops the start-up.
 */
export function readPolicyNumber(env, name, fallback, { min, max }) {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be a whole number from ${min} to ${max}`);
  }
  return value;
}

export function readPolicyParameters(env = process.env) {
  return Object.freeze({
    ledgerRetentionHours: readPolicyNumber(env, 'ANALYTICS_LEDGER_RETENTION_HOURS', 24, { min: 1, max: 720 }),
    ledgerMaxPerActor: readPolicyNumber(env, 'ANALYTICS_LEDGER_MAX_PER_ACTOR', 60, { min: 1, max: 10_000 }),
    ledgerMaxPerScope: readPolicyNumber(env, 'ANALYTICS_LEDGER_MAX_PER_SCOPE', 500, { min: 1, max: 100_000 }),
    reportOverdueHighHours: readPolicyNumber(env, 'MODERATION_OVERDUE_HIGH_HOURS', 24, { min: 1, max: 720 }),
    reportOverdueNormalHours: readPolicyNumber(env, 'MODERATION_OVERDUE_NORMAL_HOURS', 72, { min: 1, max: 720 }),
  });
}

export const policyParameters = readPolicyParameters();
