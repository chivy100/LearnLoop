/**
 * Keeps the data sync inside the publishers' terms: one sync at a time, and no more requests in
 * 24 hours than a publisher allows. Each request is recorded in the audit log before it is made, so a
 * failed or repeated run counts too. A dry run has no database and is not counted.
 */
export const MARKET_SYNC_LOCK = 'learnloop:market-sync';
export const MARKET_SYNC_FETCH_ACTION = 'MARKET_SYNC_FETCH_STARTED';

function syncError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

/** The lock belongs to the connection, so MySQL frees it even if this process is killed. */
export async function withMarketSyncLock({ dbGateway }, callback) {
  return dbGateway.withConnection(async (connection) => {
    const [rows] = await connection.execute('SELECT GET_LOCK(?, 0) AS acquired', [MARKET_SYNC_LOCK]);
    if (Number(rows[0]?.acquired) !== 1) {
      throw syncError('MARKET_SYNC_ALREADY_RUNNING', 'Another data sync is running; try again when it has finished');
    }
    try {
      return await callback();
    } finally {
      await connection.execute('SELECT RELEASE_LOCK(?) AS released', [MARKET_SYNC_LOCK]);
    }
  });
}

/** Call inside the lock. Returns the providers that may be asked now and those that must wait. */
export async function reserveProviderFetches({ dbGateway, auditWriter, providers }) {
  return dbGateway.withTransaction(async (tx) => {
    const allowed = [];
    const deferred = [];
    for (const provider of providers) {
      const limit = provider.dailyFetchLimit ?? null;
      const sourceKey = provider.source.sourceKey;
      if (limit !== null) {
        const [recent] = await tx.execute(
          `SELECT DATE_ADD(created_at, INTERVAL 24 HOUR) AS free_at FROM audit_logs
           WHERE action_code = ? AND target_ref = ? AND created_at > DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 24 HOUR)
           ORDER BY created_at DESC, id DESC`,
          [MARKET_SYNC_FETCH_ACTION, sourceKey],
        );
        if (recent.length >= limit) {
          deferred.push({ provider: provider.id, sourceKey, limit, nextAllowedAt: new Date(recent[limit - 1].free_at).toISOString() });
          continue;
        }
      }
      await auditWriter.record({
        tx, requestId: null, actorUserId: null, actionCode: MARKET_SYNC_FETCH_ACTION,
        targetType: 'data_source', targetRef: sourceKey, outcome: 'success',
      });
      allowed.push(provider);
    }
    return { allowed, deferred };
  });
}
