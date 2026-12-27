import { AppError, mapDatabaseError } from '../../shared/errors/app-error.js';

export const MAX_DEADLOCK_RETRIES = 2;
const COMMITTED_REJECTION = Symbol('committed-authz-rejection');

/**
 * Execute a full database transaction with bounded MySQL 1213 deadlock retry (max 2 retries,
 * 3 total attempts) strictly gated by opt-in `retrySafe === true` (default fail-closed: no retry).
 * MySQL 1205 lock-wait timeouts, AppErrors, and all non-1213 errors never retry.
 * Each retry starts a brand-new `dbGateway.withTransaction()` call so the caller re-runs live
 * authorization, locking reads, and all state checks on a fresh connection/transaction.
 */
export async function runTransactionWithDeadlockRetry({
  dbGateway,
  operation,
  retrySafe = false,
  logger = null,
  logContext = 'Transaction',
} = {}) {
  if (!dbGateway || typeof dbGateway.withTransaction !== 'function') {
    throw new Error('runTransactionWithDeadlockRetry requires dbGateway');
  }
  if (typeof operation !== 'function') {
    throw new Error('runTransactionWithDeadlockRetry requires an operation callback');
  }

  let attempt = 0;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    attempt += 1;
    try {
      return await dbGateway.withTransaction(operation);
    } catch (error) {
      if (error instanceof AppError) throw error;
      if (error?.errno === 1205) throw mapDatabaseError(error);
      if (error?.errno === 1213) {
        if (retrySafe === true && attempt <= MAX_DEADLOCK_RETRIES) {
          try {
            logger?.warn(`${logContext} rolled back on deadlock; retrying complete transaction`, {
              attempt,
              maxAttempts: 1 + MAX_DEADLOCK_RETRIES,
            });
          } catch {
            // Logging must not interrupt the explicitly approved bounded retry policy.
          }
          continue;
        }
        throw mapDatabaseError(error);
      }
      throw error;
    }
  }
}

function auditedOrganizationId(value) {
  if (value === null || value === undefined) return null;
  if (!/^[1-9]\d{0,19}$/u.test(String(value))) {
    throw new AppError({ statusCode: 500, code: 'INTERNAL_ERROR', message: 'The audited organization is not a valid identifier' });
  }
  return value;
}

/** Return an action result that commits its denial audit before surfacing the domain error. */
export function rejectAfterAuthorizedAudit(error, auditOverrides = {}) {
  if (!(error instanceof AppError)) {
    throw new TypeError('rejectAfterAuthorizedAudit requires an AppError');
  }
  return Object.freeze({
    [COMMITTED_REJECTION]: true,
    error,
    auditOverrides: Object.freeze({ ...auditOverrides }),
  });
}

/**
 * Trust & Governance Transaction Coordinator Interface.
 * Coordinates DB transaction execution + live authorization policy check + fail-closed audit logging.
 *
 * IMPORTANT BOUNDARIES:
 * - Ordered InnoDB FOR SHARE / FOR UPDATE lock acquisition is implemented by caller callbacks;
 *   one narrow two-connection duplicate-assignment integration test has passed on learnloop_test (MySQL80_2),
 *   while broader S/X revocation races, audit-failure rollback, and live 1205/1213 behavior are tracked separately.
 * - Bounded 1213 deadlock retry is delegated to `runTransactionWithDeadlockRetry` using MAX_DEADLOCK_RETRIES = 2,
 *  gated by opt-in boolean `retrySafe = false` (default fail-closed: no retry). Lock-wait timeout (1205) never retries and maps to 503.
 */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_COMMUNITY_OWNER_SUCCESSORS = 100;

function normalizeClosureCommunityOwnerSuccessors(input) {
  if (input === undefined) return Object.freeze([]);
  if (!Array.isArray(input) || input.length > MAX_COMMUNITY_OWNER_SUCCESSORS) {
    throw new AppError({
      statusCode: 500,
      code: 'INTERNAL_ERROR',
      message: 'Account closure communityOwnerSuccessors must be an array of at most 100 entries',
    });
  }
  const seenGroups = new Set();
  const normalized = [];
  for (const entry of input) {
    if (
      !entry
      || typeof entry !== 'object'
      || Array.isArray(entry)
      || Object.keys(entry).length !== 2
      || !Object.hasOwn(entry, 'groupPublicId')
      || !Object.hasOwn(entry, 'successorUserPublicId')
      || typeof entry.groupPublicId !== 'string'
      || typeof entry.successorUserPublicId !== 'string'
      || !UUID_PATTERN.test(entry.groupPublicId)
      || !UUID_PATTERN.test(entry.successorUserPublicId)
    ) {
      throw new AppError({
        statusCode: 500,
        code: 'INTERNAL_ERROR',
        message: 'Account closure communityOwnerSuccessors entries must be valid UUID pairs',
      });
    }
    const groupPublicId = entry.groupPublicId.toLowerCase();
    const successorUserPublicId = entry.successorUserPublicId.toLowerCase();
    if (seenGroups.has(groupPublicId)) {
      throw new AppError({
        statusCode: 500,
        code: 'INTERNAL_ERROR',
        message: 'Account closure communityOwnerSuccessors contains duplicate groupPublicId entries',
      });
    }
    seenGroups.add(groupPublicId);
    normalized.push(Object.freeze({ groupPublicId, successorUserPublicId }));
  }
  return Object.freeze(normalized);
}

/**
 * Register transaction participants that must run with the final account-closure transition.
 * A participant receives the coordinator-owned transaction executor and must not open or commit
 * another transaction. It should use closure.eventId as its idempotency key. Closure calls are
 * deliberately not deadlock-retried by the coordinator, so a failed participant rolls back the
 * complete closure and is surfaced to the caller.
 */
export function createAuthzTransactionCoordinator({
  dbGateway,
  auditWriter,
  policyEvaluator,
  logger = null,
  accountClosureParticipants = [],
}) {
  if (!dbGateway || typeof dbGateway.withTransaction !== 'function') {
    throw new Error('createAuthzTransactionCoordinator requires dbGateway');
  }
  if (!auditWriter || typeof auditWriter.record !== 'function') {
    throw new Error('createAuthzTransactionCoordinator requires auditWriter');
  }
  if (typeof policyEvaluator !== 'function') {
    throw new Error('createAuthzTransactionCoordinator requires policyEvaluator');
  }
  if (!Array.isArray(accountClosureParticipants) || accountClosureParticipants.some((participant) => (
    !participant
    || typeof participant.name !== 'string'
    || participant.name.trim() === ''
    || typeof participant.execute !== 'function'
  ))) {
    throw new Error('accountClosureParticipants must be named transaction participant callbacks');
  }
  const participantNames = accountClosureParticipants.map((participant) => participant.name.trim());
  if (new Set(participantNames).size !== participantNames.length) {
    throw new Error('accountClosureParticipants names must be unique');
  }
  const participants = Object.freeze(accountClosureParticipants.map((participant) => Object.freeze({
    name: participant.name.trim(),
    execute: participant.execute,
  })));

  return Object.freeze({
    async runAuthorizedTransaction({
      loadContext,
      resolveAuthorizedResources = null,
      lockAuthorizedResources = null,
      authzCriteria,
      action,
      auditEvent = null,
      retrySafe = false,
      accountClosure = null,
    }) {
      if (
        typeof loadContext !== 'function'
        || typeof action !== 'function'
        || (resolveAuthorizedResources !== null && typeof resolveAuthorizedResources !== 'function')
        || (lockAuthorizedResources !== null && typeof lockAuthorizedResources !== 'function')
      ) {
        throw new AppError({
          statusCode: 500,
          code: 'INTERNAL_ERROR',
          message: 'Coordinator requires valid context and action callbacks',
        });
      }
      if (accountClosure !== null && (
        !accountClosure
        || !UUID_PATTERN.test(String(accountClosure.eventId ?? ''))
        || (accountClosure.userId !== undefined && accountClosure.userId !== null && !/^[1-9]\d{0,19}$/u.test(String(accountClosure.userId)))
        || !['platform_admin', 'self_delete'].includes(accountClosure.source)
        || retrySafe
      )) {
        throw new AppError({
          statusCode: 500,
          code: 'INTERNAL_ERROR',
          message: 'Account closure requires a valid event, user, source, and non-retrying transaction',
        });
      }
      const closureCommunityOwnerSuccessors = accountClosure !== null
        ? normalizeClosureCommunityOwnerSuccessors(accountClosure.communityOwnerSuccessors)
        : null;

      const result = await runTransactionWithDeadlockRetry({
        dbGateway,
        retrySafe,
        logger,
        logContext: 'Authorized transaction',
        operation: async (tx) => {
          let liveContext = await loadContext(tx);
          let mergedOrgScope = liveContext?.orgScope !== undefined
            ? liveContext.orgScope
            : (authzCriteria?.orgScope ?? null);
          const evaluate = (context, orgScope) => policyEvaluator({
            ...authzCriteria,
            user: context?.user,
            orgScope,
          });

          // Authorize the request context before resolving target/domain resources.
          evaluate(liveContext, mergedOrgScope);
          const authorizedResources = resolveAuthorizedResources
            ? await resolveAuthorizedResources({ tx, liveContext })
            : null;

          // Callers acquire their ordered locks here, then return a fresh locked context.
          if (lockAuthorizedResources) {
            liveContext = await lockAuthorizedResources({ tx, liveContext, authorizedResources });
            mergedOrgScope = liveContext?.orgScope !== undefined
              ? liveContext.orgScope
              : (authzCriteria?.orgScope ?? null);
            evaluate(liveContext, mergedOrgScope);
          }

          const actionResult = await action({ tx, liveContext, authorizedResources });
          if (accountClosure !== null && !actionResult?.[COMMITTED_REJECTION]) {
            if (actionResult?.accountClosureTransition !== true) {
              throw new AppError({
                statusCode: 500,
                code: 'INTERNAL_ERROR',
                message: 'Account closure participants require a completed final closure transition',
              });
            }
            const closureUserId = actionResult?.accountClosure?.userId ?? accountClosure.userId;
            if (!/^[1-9]\d{0,19}$/u.test(String(closureUserId ?? ''))) {
              throw new AppError({ statusCode: 500, code: 'INTERNAL_ERROR', message: 'Account closure target is missing from the final transition' });
            }
            const closure = Object.freeze({
              eventId: accountClosure.eventId,
              userId: String(closureUserId),
              source: accountClosure.source,
              // A confirmed request carries the successors chosen when it was made.
              communityOwnerSuccessors: actionResult?.accountClosure?.communityOwnerSuccessors === undefined
                ? closureCommunityOwnerSuccessors
                : normalizeClosureCommunityOwnerSuccessors(actionResult.accountClosure.communityOwnerSuccessors),
            });
            for (const participant of participants) {
              await participant.execute(Object.freeze({
                tx,
                closure,
                actorUserId: liveContext.user.id,
                actionResult,
              }));
            }
          } else if (actionResult?.accountClosureTransition === true) {
            throw new AppError({
              statusCode: 500,
              code: 'INTERNAL_ERROR',
              message: 'Account closure transition requires closure coordinator metadata',
            });
          }
          if (auditEvent) {
            const auditOverrides = actionResult?.auditOverrides && typeof actionResult.auditOverrides === 'object'
              ? actionResult.auditOverrides
              : {};
            // `anonymousActor` keeps an act on restricted feedback from naming its sender.
            const { anonymousActor = false, ...event } = { ...auditEvent, ...auditOverrides };
            // Actor and organization identity come from the live, rechecked context.
            // Outside an organization scope the server action names the organization it dealt with.
            const organizationId = mergedOrgScope?.requestedOrgId ?? auditedOrganizationId(auditOverrides.organizationId);
            if (anonymousActor) {
              // Kept apart from audit_logs, without actor or case, where the application cannot read it.
              await auditWriter.recordAnonymous({ tx, organizationId, actionCode: event.actionCode, outcome: event.outcome });
            } else {
              await auditWriter.record({ ...event, actorUserId: liveContext.user.id, organizationId, tx });
            }
          }
          return actionResult;
        },
      });

      if (result?.[COMMITTED_REJECTION]) {
        throw result.error;
      }
      return result;
    },
  });
}
