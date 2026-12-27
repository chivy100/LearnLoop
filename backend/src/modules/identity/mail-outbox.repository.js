/**
 * The email queue (table email_outbox). One row means "this account is owed this kind of message";
 * the address is read and the one-time token is created only when the message is sent.
 */
import { toMysqlUtcDatetime3 } from '../../shared/date-helpers.js';
import { NO_PASSWORD_ALGORITHM } from './auth.repository.js';

/** A second request within this window does not queue another message. */
export const MAIL_COOLDOWN_MS = 60_000;

// Who may be sent which message. password_reset also covers pending_verification so the real email owner
// can claim and replace a password set during an unverified duplicate registration.
const ELIGIBLE_STATUSES = Object.freeze({
  email_verification: Object.freeze(['pending_verification']),
  password_reset: Object.freeze(['active', 'pending_verification']),
});
const REQUEST_AUDIT = Object.freeze({ email_verification: 'AUTH_EMAIL_VERIFICATION_RESEND', password_reset: 'AUTH_PASSWORD_RESET_REQUEST' });

export function createMailOutboxRepository({ dbGateway, auditWriter }) {
  const sql = (date) => toMysqlUtcDatetime3(date);

  async function insert(tx, { userId, kind, now }) {
    await tx.execute(
      `INSERT INTO email_outbox (user_id, mail_kind, status, next_attempt_at, created_at, updated_at)
       VALUES (?, ?, 'pending', ?, ?, ?)`,
      [userId, kind, sql(now), sql(now), sql(now)],
    );
  }

  return Object.freeze({
    /** Queues inside the caller's transaction, so the account and its message are stored together. */
    enqueueInTransaction: insert,

    /** Queues for the address if it belongs to an eligible account. The caller answers the same either way. */
    async enqueueByEmail({ emailNormalized, kind: requestedKind, requestId = null, now }) {
      return dbGateway.withTransaction(async (tx) => {
        // The user row lock serializes repeated requests for one account.
        const [users] = await tx.execute(
          'SELECT id, public_id, status FROM users WHERE email_normalized = ? LIMIT 1 FOR UPDATE',
          [emailNormalized],
        );
        const user = users[0];
        let kind = requestedKind;
        if (user && kind === 'email_verification') {
          // An unverified account whose password was discarded needs a new password, not a verification link.
          const [credentials] = await tx.execute('SELECT hash_algorithm FROM credentials WHERE user_id = ? LIMIT 1', [user.id]);
          if (credentials[0]?.hash_algorithm === NO_PASSWORD_ALGORITHM) kind = 'password_reset';
        }
        if (!user || !ELIGIBLE_STATUSES[kind].includes(user.status)) return { queued: false };
        const cooledDown = sql(new Date(now.getTime() - MAIL_COOLDOWN_MS));
        const [rows] = await tx.execute(
          `SELECT id, status, (created_at > ?) AS recent FROM email_outbox
           WHERE user_id = ? AND mail_kind = ? ORDER BY id DESC LIMIT 1 FOR UPDATE`,
          [cooledDown, user.id, kind],
        );
        const latest = rows[0];
        if (latest && Number(latest.recent) === 1) return { queued: false };
        if (latest?.status === 'pending') {
          // A message is already waiting for its next retry: send it now instead of adding another.
          await tx.execute('UPDATE email_outbox SET next_attempt_at = ?, updated_at = ? WHERE id = ?', [sql(now), sql(now), latest.id]);
        } else {
          await insert(tx, { userId: user.id, kind, now });
        }
        await auditWriter.record({
          tx, requestId, actorUserId: user.id, actionCode: REQUEST_AUDIT[kind],
          targetType: 'user', targetRef: user.public_id, outcome: 'success',
        });
        return { queued: true };
      });
    },

    /** Takes one due message and leases it; a lease that ran out (the server stopped) is taken again. */
    async claimNext({ now, leaseMs }) {
      return dbGateway.withTransaction(async (tx) => {
        const [rows] = await tx.execute(
          `SELECT id, user_id, mail_kind, attempts FROM email_outbox
           WHERE (status = 'pending' AND next_attempt_at <= ?) OR (status = 'sending' AND locked_until <= ?)
           ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED`,
          [sql(now), sql(now)],
        );
        const row = rows[0];
        if (!row) return null;
        await tx.execute(
          `UPDATE email_outbox SET status = 'sending', attempts = attempts + 1, locked_until = ?, updated_at = ? WHERE id = ?`,
          [sql(new Date(now.getTime() + leaseMs)), sql(now), row.id],
        );
        const [users] = await tx.execute('SELECT email_normalized, public_id, status FROM users WHERE id = ? LIMIT 1', [row.user_id]);
        return {
          id: row.id,
          kind: row.mail_kind,
          attempts: Number(row.attempts) + 1,
          emailNormalized: users[0]?.email_normalized ?? null,
          userPublicId: users[0]?.public_id ?? null,
          userStatus: users[0]?.status ?? null,
        };
      });
    },

    async finish({ id, status, errorCode = null, nextAttemptAt = null, now }) {
      await dbGateway.withTransaction(async (tx) => {
        await tx.execute(
          `UPDATE email_outbox SET status = ?, last_error_code = ?, next_attempt_at = COALESCE(?, next_attempt_at),
             locked_until = NULL, sent_at = ?, updated_at = ? WHERE id = ?`,
          [status, errorCode, nextAttemptAt ? sql(nextAttemptAt) : null, status === 'sent' ? sql(now) : null, sql(now), id],
        );
      });
    },

    /** Fails at startup, not on the first registration, when the table or its grants are missing. */
    async assertReady() {
      await dbGateway.withConnection((connection) => connection.execute('SELECT 1 FROM email_outbox LIMIT 1'));
    },
  });
}
