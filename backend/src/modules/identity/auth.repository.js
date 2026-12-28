import { AppError, mapDatabaseError } from '../../shared/errors/app-error.js';
import { toMysqlUtcDatetime3 } from '../../shared/date-helpers.js';
import { normalizeTokenVersionDecimal } from './jwt.service.js';

const DEFAULT_MAX_DEADLOCK_RETRIES = 2;

function toMysqlTimestampOrNull(value) {
  if (value === null || value === undefined) return null;
  return toMysqlUtcDatetime3(value);
}

// credentials.password_hash is NOT NULL, so "no password" is a value that no password can match.
const NO_PASSWORD = '!';
export const NO_PASSWORD_ALGORITHM = 'none';

/**
 * Execute an atomic single-connection DB transaction with bounded retry ONLY for MySQL 1213 deadlock,
 * ZERO retry for MySQL 1205 lock timeout, and safe commit-before-domain-reject support for security revocations.
 */
export async function runAuthTransaction(
  { dbGateway, transactionRunner, retryOnDeadlock = true, maxDeadlockRetries = DEFAULT_MAX_DEADLOCK_RETRIES, logger = null },
  workFn,
) {
  const executeTransaction = transactionRunner
    ?? (typeof dbGateway?.withTransaction === 'function' ? (callback) => dbGateway.withTransaction(callback) : null);
  if (!dbGateway || typeof executeTransaction !== 'function') {
    throw new Error('runAuthTransaction requires a transaction-capable dbGateway');
  }

  let attempt = 0;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    attempt += 1;
    try {
      const txOutcome = await executeTransaction(async (tx) => workFn(tx));
      if (txOutcome?.domainError) {
        throw txOutcome.domainError;
      }
      return txOutcome?.result;
    } catch (err) {
      if (err instanceof AppError) {
        throw err;
      }

      if (err?.errno === 1205) {
        try {
          logger?.warn('Auth transaction encountered MySQL lock wait timeout (1205); not retrying', {
            errno: 1205,
          });
        } catch {
          // Preserve the database error classification if logging is unavailable.
        }
        throw mapDatabaseError(err);
      }

      if (err?.errno === 1213) {
        if (retryOnDeadlock && attempt <= maxDeadlockRetries) {
          try {
            logger?.warn('Auth transaction rolled back on MySQL deadlock (1213); retrying full TX cleanly', {
              attempt,
              maxAttempts: 1 + maxDeadlockRetries,
            });
          } catch {
            // Logging must not interrupt the configured deadlock retry policy.
          }
          continue;
        }
        throw mapDatabaseError(err);
      }

      throw err;
    }
  }
}

/**
 * A suspended organization stays in the list with its status, so that its members see what happened to it.
 * Nothing in it opens: every organization request checks the live status again.
 */
async function loadActiveContextsWithExecutor(exec, userId) {
  const [roleRows] = await exec.execute(
    "SELECT role_code FROM platform_role_grants WHERE user_id = ? AND status = 'active' ORDER BY role_code ASC",
    [userId],
  );
  // Older accounts carry a 'learner' platform grant. Being registered is an account state, not a role.
  const platformRoles = roleRows.map((row) => row.role_code).filter((role) => role !== 'learner');

  const [orgRows] = await exec.execute(
    `SELECT o.public_id AS organization_public_id,
            o.slug AS organization_slug,
            o.name AS organization_name,
            o.status AS organization_status,
            CAST(om.permission_version AS CHAR) AS permission_version,
            mr.role_code AS role_code,
            (SELECT GROUP_CONCAT(sg.share_code ORDER BY sg.share_code)
               FROM org_share_grants sg
              WHERE sg.org_membership_id = om.id AND sg.status = 'active') AS shared_items
     FROM org_memberships om
     INNER JOIN organizations o ON o.id = om.organization_id
     LEFT JOIN membership_roles mr ON mr.org_membership_id = om.id AND mr.status = 'active'
     WHERE om.user_id = ? AND om.status = 'active' AND o.status IN ('approved', 'suspended')
     ORDER BY o.id ASC, mr.role_code ASC`,
    [userId],
  );

  const orgMap = new Map();
  for (const row of orgRows) {
    let entry = orgMap.get(row.organization_public_id);
    if (!entry) {
      entry = {
        organizationPublicId: row.organization_public_id,
        slug: row.organization_slug,
        name: row.organization_name,
        organizationStatus: row.organization_status,
        permissionVersion: normalizeTokenVersionDecimal(row.permission_version ?? '1'),
        roles: [],
      };
      orgMap.set(row.organization_public_id, entry);
    }
    if (row.role_code) {
      entry.roles.push(row.role_code);
      // What the organization shares with this employer, so that the app only offers pages that will open.
      if (row.role_code === 'employer') entry.sharedItems = row.shared_items ? String(row.shared_items).split(',') : [];
    }
  }

  return {
    platformRoles,
    orgContexts: Array.from(orgMap.values()),
  };
}

/**
 * Auth Repository strictly aligned with DDL (`users`, `credentials`, `user_security_tokens`,
 * `auth_sessions`, `platform_role_grants`, `account_status_history`, `audit_logs`) and lock ordering:
 * - Auth flows without org scope: non-locking lookup first -> lock `users` -> lock `auth_sessions` / `user_security_tokens`.
 * - Password Reset Confirm: `users` -> `user_security_tokens` -> `credentials` -> `auth_sessions`.
 * - Never executes pool.query(); uses only DbGateway connection/transaction executors.
 * - Preserves `token_version` as exact decimal strings via SQL CAST(... AS CHAR).
 */
export function createAuthRepository({ dbGateway, auditWriter, logger = null }) {
  if (!dbGateway || typeof dbGateway.withConnection !== 'function' || typeof dbGateway.withTransaction !== 'function') {
    throw new Error('createAuthRepository requires dbGateway');
  }
  if (!auditWriter || typeof auditWriter.record !== 'function') {
    throw new Error('createAuthRepository requires auditWriter');
  }

  async function findLiveAuthContextByPublicIdAndFamily({ userPublicId, tokenFamilyId }) {
    return dbGateway.withConnection(async (conn) => {
      const [userRows] = await conn.execute(
        'SELECT id, public_id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE public_id = ? LIMIT 1',
        [userPublicId],
      );
      if (!userRows || userRows.length === 0) {
        return { user: null, family: null };
      }
      const userRow = userRows[0];

      const [sessionRows] = await conn.execute(
        `SELECT id,
                status,
                CAST(token_version_snapshot AS CHAR) AS token_version_snapshot,
                idle_expires_at,
                absolute_expires_at
         FROM auth_sessions
         WHERE user_id = ? AND token_family_id = ?
         ORDER BY id ASC`,
        [userRow.id, tokenFamilyId],
      );

      let activeSession = null;
      let hasCompromisedOrRevokedRow = false;
      for (const s of sessionRows) {
        if (s.status === 'active') {
          activeSession = {
            id: s.id,
            status: s.status,
            tokenVersionSnapshot: normalizeTokenVersionDecimal(s.token_version_snapshot),
            idleExpiresAt: s.idle_expires_at,
            absoluteExpiresAt: s.absolute_expires_at,
          };
        } else if (s.status === 'revoked' || s.status === 'compromised_reused') {
          hasCompromisedOrRevokedRow = true;
        }
      }

      const [roleRows] = await conn.execute(
        "SELECT role_code FROM platform_role_grants WHERE user_id = ? AND status = 'active' ORDER BY role_code ASC",
        [userRow.id],
      );

      return {
        user: {
          id: userRow.id,
          publicId: userRow.public_id,
          status: userRow.status,
          tokenVersion: normalizeTokenVersionDecimal(userRow.token_version),
          platformRoles: roleRows.map((row) => row.role_code),
        },
        family:
          sessionRows.length > 0
            ? {
                tokenFamilyId,
                activeSession,
                hasCompromisedOrRevokedRow,
              }
            : null,
      };
    });
  }

  async function registerLearner({
    publicId,
    emailNormalized,
    emailDisplay,
    displayName,
    passwordHash,
    verificationTokenHash,
    verificationExpiresAt,
    requestId,
    now,
    afterInsert = null,
  }) {
    const nowSql = toMysqlTimestampOrNull(now);
    const expiresSql = toMysqlTimestampOrNull(verificationExpiresAt);

    return runAuthTransaction({ dbGateway, logger }, async (tx) => {
      const [existing] = await tx.execute(
        'SELECT id FROM users WHERE email_normalized = ? LIMIT 1 FOR UPDATE',
        [emailNormalized],
      );
      if (existing.length > 0) {
        return {
          domainError: new AppError({
            statusCode: 409,
            code: 'DUPLICATE_RESOURCE',
            message: 'An account with this email already exists',
          }),
        };
      }

      const [userInsert] = await tx.execute(
        `INSERT INTO users
           (public_id, email_normalized, email_display, display_name, status, token_version, deletion_source, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'pending_verification', 1, 'none', ?, ?)`,
        [publicId, emailNormalized, emailDisplay, displayName, nowSql, nowSql],
      );
      const userId = userInsert.insertId;

      await tx.execute(
        `INSERT INTO credentials (user_id, password_hash, hash_algorithm, password_updated_at)
         VALUES (?, ?, 'argon2id', ?)`,
        [userId, passwordHash, nowSql],
      );

      // Authoritative First-time Onboarding Cohort A marker (PENDING) created atomically on registration.
      // Existing pre-onboarding accounts lack this row and will NOT be misclassified as newly registered.
      await tx.execute(
        `INSERT INTO user_onboarding_progress
           (user_id, program_key, latest_completed_version, dismissed_major_version, created_at, updated_at)
         VALUES (?, 'learnloop-core', NULL, NULL, ?, ?)
         ON DUPLICATE KEY UPDATE updated_at = updated_at`,
        [userId, nowSql, nowSql],
      );

      await tx.execute(
        `INSERT INTO user_security_tokens (user_id, token_purpose, token_hash, expires_at, created_at)
         VALUES (?, 'email_verification', ?, ?, ?)`,
        [userId, verificationTokenHash, expiresSql, nowSql],
      );

      await tx.execute(
        `INSERT INTO account_status_history
           (user_id, previous_status, new_status, actor_user_id, reason_text, request_id, created_at)
         VALUES (?, NULL, 'pending_verification', ?, 'Self registration', ?, ?)`,
        [userId, userId, requestId || null, nowSql],
      );

      await auditWriter.record({
        tx,
        requestId,
        actorUserId: userId,
        actionCode: 'AUTH_REGISTER',
        targetType: 'user',
        targetRef: publicId,
        outcome: 'success',
      });

      if (afterInsert) await afterInsert(tx, { userId });

      return {
        result: {
          userId,
          publicId,
          emailNormalized,
          displayName,
          status: 'pending_verification',
        },
      };
    });
  }

  async function bootstrapInitialPlatformAdmin({
    publicId,
    emailNormalized,
    emailDisplay,
    displayName,
    passwordHash,
    reason,
    requestId,
    now,
  }) {
    const nowSql = toMysqlTimestampOrNull(now);
    return runAuthTransaction({
      dbGateway,
      logger,
      transactionRunner: (callback) => {
        if (typeof dbGateway.withNamedLockTransaction !== 'function') {
          throw new Error('The database gateway does not support the required bootstrap lock');
        }
        return dbGateway.withNamedLockTransaction('learnloop:bootstrap-admin:v1', 5, callback);
      },
    }, async (tx) => {
      const [existingUsers] = await tx.execute(
        'SELECT id FROM users WHERE email_normalized = ? LIMIT 1 FOR UPDATE',
        [emailNormalized],
      );
      if (existingUsers.length > 0) {
        return {
          domainError: new AppError({
            statusCode: 409,
            code: 'BOOTSTRAP_ACCOUNT_EXISTS',
            message: 'An account already exists for the supplied address',
          }),
        };
      }

      const [activeAdmins] = await tx.execute(
        // Any admin grant at all, also a revoked or suspended one: bootstrap is for an empty system only.
        "SELECT id FROM platform_role_grants WHERE role_code = 'platform_admin' ORDER BY id ASC LIMIT 1 FOR UPDATE",
      );
      if (activeAdmins.length > 0) {
        return {
          domainError: new AppError({
            statusCode: 409,
            code: 'BOOTSTRAP_ALREADY_COMPLETED',
            message: 'Initial Platform Admin bootstrap has already completed',
          }),
        };
      }

      const [userInsert] = await tx.execute(
        `INSERT INTO users
           (public_id, email_normalized, email_display, display_name, status, token_version, email_verified_at, deletion_source, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'active', 1, ?, 'none', ?, ?)`,
        [publicId, emailNormalized, emailDisplay, displayName, nowSql, nowSql, nowSql],
      );
      const userId = userInsert.insertId;

      await tx.execute(
        `INSERT INTO credentials (user_id, password_hash, hash_algorithm, password_updated_at)
         VALUES (?, ?, 'argon2id', ?)`,
        [userId, passwordHash, nowSql],
      );
      await tx.execute(
        `INSERT INTO platform_role_grants (user_id, role_code, status, granted_by_user_id, granted_at)
         VALUES (?, 'platform_admin', 'active', NULL, ?)`,
        [userId, nowSql],
      );
      await tx.execute(
        `INSERT INTO user_onboarding_progress
           (user_id, program_key, latest_completed_version, dismissed_major_version, created_at, updated_at)
         VALUES (?, 'learnloop-core:platform:platform_admin', NULL, NULL, ?, ?)
         ON DUPLICATE KEY UPDATE updated_at = updated_at`,
        [userId, nowSql, nowSql],
      );
      await tx.execute(
        `INSERT INTO account_status_history
           (user_id, previous_status, new_status, actor_user_id, reason_text, request_id, created_at)
         VALUES (?, NULL, 'active', NULL, ?, ?, ?)`,
        [userId, reason, requestId, nowSql],
      );
      await auditWriter.record({
        tx,
        requestId,
        actorUserId: null,
        actionCode: 'CLI_ADMIN_BOOTSTRAP',
        targetType: 'user',
        targetRef: publicId,
        outcome: 'success',
        reasonText: reason,
        metadata: { bootstrapMode: 'initial_local_cli', initialRole: 'platform_admin' },
      });

      return { result: { userId, publicId, status: 'active' } };
    });
  }

  /**
   * Someone registered again with the address of an unverified account. Nobody has proved ownership yet,
   * so the stored password may belong to a stranger: remove it and revoke the links that would activate it.
   * From here only a set-password link sent to the address can activate the account.
   */
  async function discardUnverifiedPassword({ emailNormalized, now }) {
    const nowSql = toMysqlTimestampOrNull(now);
    return runAuthTransaction({ dbGateway, logger }, async (tx) => {
      const [userRows] = await tx.execute(
        'SELECT id, public_id, status FROM users WHERE email_normalized = ? LIMIT 1 FOR UPDATE',
        [emailNormalized],
      );
      const user = userRows[0];
      if (!user || user.status !== 'pending_verification') return { result: { discarded: false } };
      await tx.execute(
        `UPDATE user_security_tokens
           SET revoked_at = ?, updated_at = ?
           WHERE user_id = ? AND token_purpose = 'email_verification' AND consumed_at IS NULL AND revoked_at IS NULL`,
        [nowSql, nowSql, user.id],
      );
      await tx.execute(
        'UPDATE credentials SET password_hash = ?, hash_algorithm = ?, password_updated_at = ?, updated_at = ? WHERE user_id = ?',
        [NO_PASSWORD, NO_PASSWORD_ALGORITHM, nowSql, nowSql, user.id],
      );
      return { result: { discarded: true } };
    });
  }

  async function resendEmailVerification({ emailNormalized, tokenHash, expiresAt, requestId, now, audit = true }) {
    const nowSql = toMysqlTimestampOrNull(now);
    const expiresSql = toMysqlTimestampOrNull(expiresAt);

    return runAuthTransaction({ dbGateway, logger }, async (tx) => {
      // Parent user lock serializes concurrent resend requests before child token locks.
      const [userRows] = await tx.execute(
        `SELECT id, public_id, email_normalized, status
         FROM users
         WHERE email_normalized = ?
         LIMIT 1
         FOR UPDATE`,
        [emailNormalized],
      );
      const user = userRows[0];
      if (!user || user.status !== 'pending_verification') {
        return { result: { issued: false } };
      }

      // Without a password there is nothing a verification link may activate.
      const [credentialRows] = await tx.execute(
        'SELECT hash_algorithm FROM credentials WHERE user_id = ? LIMIT 1',
        [user.id],
      );
      if (credentialRows[0]?.hash_algorithm === NO_PASSWORD_ALGORITHM) {
        return { result: { issued: false, passwordRequired: true } };
      }

      // Lock every verification record in a stable child-row order before revoking effective tokens.
      await tx.execute(
        `SELECT id
         FROM user_security_tokens
         WHERE user_id = ? AND token_purpose = 'email_verification'
         ORDER BY id ASC
         FOR UPDATE`,
        [user.id],
      );

      await tx.execute(
        `UPDATE user_security_tokens
         SET revoked_at = ?, updated_at = ?
         WHERE user_id = ?
           AND token_purpose = 'email_verification'
           AND consumed_at IS NULL
           AND revoked_at IS NULL
           AND expires_at > ?`,
        [nowSql, nowSql, user.id, nowSql],
      );

      await tx.execute(
        `INSERT INTO user_security_tokens (user_id, token_purpose, token_hash, expires_at, created_at)
         VALUES (?, 'email_verification', ?, ?, ?)`,
        [user.id, tokenHash, expiresSql, nowSql],
      );

      if (audit) await auditWriter.record({
        tx,
        requestId,
        actorUserId: user.id,
        actionCode: 'AUTH_EMAIL_VERIFICATION_RESEND',
        targetType: 'user',
        targetRef: user.public_id,
        outcome: 'success',
      });

      return {
        result: {
          issued: true,
          userPublicId: user.public_id,
          emailNormalized: user.email_normalized,
        },
      };
    });
  }

  async function verifyEmailToken({ tokenHash, requestId, now }) {
    const nowSql = toMysqlTimestampOrNull(now);
    const nowMs = now.getTime();

    return runAuthTransaction({ dbGateway, logger }, async (tx) => {
      //  step 1: non-locking lookup first to find user_id
      const [tokenPreRows] = await tx.execute(
        'SELECT id, user_id FROM user_security_tokens WHERE token_hash = ? LIMIT 1',
        [tokenHash],
      );
      if (tokenPreRows.length === 0) {
        return {
          domainError: new AppError({
            statusCode: 401,
            code: 'TOKEN_INVALID_OR_EXPIRED',
            message: 'Email verification token is invalid or expired',
          }),
        };
      }

      const preUserId = tokenPreRows[0].user_id;
      const preTokenId = tokenPreRows[0].id;

      //  step 2: lock users BEFORE locking token row
      const [userRows] = await tx.execute(
        'SELECT id, public_id, status FROM users WHERE id = ? LIMIT 1 FOR UPDATE',
        [preUserId],
      );
      if (userRows.length === 0) {
        return {
          domainError: new AppError({
            statusCode: 401,
            code: 'TOKEN_INVALID_OR_EXPIRED',
            message: 'Email verification token is invalid or expired',
          }),
        };
      }
      const user = userRows[0];

      //  step 3: lock token row and re-verify inside TX
      const [tokenRows] = await tx.execute(
        `SELECT id, user_id, token_purpose, expires_at, consumed_at, revoked_at
         FROM user_security_tokens
         WHERE id = ?
         LIMIT 1
         FOR UPDATE`,
        [preTokenId],
      );
      const tokenRow = tokenRows[0];
      const expiresMs =
        tokenRow?.expires_at instanceof Date ? tokenRow.expires_at.getTime() : Date.parse(tokenRow?.expires_at);

      if (
        !tokenRow ||
        tokenRow.user_id !== user.id ||
        tokenRow.token_purpose !== 'email_verification' ||
        tokenRow.consumed_at !== null ||
        tokenRow.revoked_at !== null ||
        !Number.isFinite(expiresMs) ||
        nowMs >= expiresMs ||
        user.status !== 'pending_verification'
      ) {
        return {
          domainError: new AppError({
            statusCode: 401,
            code: 'TOKEN_INVALID_OR_EXPIRED',
            message: 'Email verification token is invalid or expired',
          }),
        };
      }

      await tx.execute(
        'UPDATE user_security_tokens SET consumed_at = ?, updated_at = ? WHERE id = ?',
        [nowSql, nowSql, tokenRow.id],
      );

      await tx.execute(
        "UPDATE users SET status = 'active', email_verified_at = ?, updated_at = ? WHERE id = ?",
        [nowSql, nowSql, user.id],
      );

      await tx.execute(
        `INSERT INTO account_status_history
           (user_id, previous_status, new_status, actor_user_id, reason_text, request_id, created_at)
         VALUES (?, 'pending_verification', 'active', ?, 'Email verification completed', ?, ?)`,
        [user.id, user.id, requestId || null, nowSql],
      );

      await auditWriter.record({
        tx,
        requestId,
        actorUserId: user.id,
        actionCode: 'AUTH_EMAIL_VERIFIED',
        targetType: 'user',
        targetRef: user.public_id,
        outcome: 'success',
      });

      return { result: { verified: true, userPublicId: user.public_id } };
    });
  }

  async function findLoginCandidateByEmail(emailNormalized) {
    return dbGateway.withConnection(async (conn) => {
      const [rows] = await conn.execute(
        `SELECT u.id,
                u.public_id,
                u.email_normalized,
                u.display_name,
                u.status,
                CAST(u.token_version AS CHAR) AS token_version,
                c.password_hash
         FROM users u
         LEFT JOIN credentials c ON c.user_id = u.id
         WHERE u.email_normalized = ?
         LIMIT 1`,
        [emailNormalized],
      );
      if (rows.length === 0) return null;
      const r = rows[0];
      return {
        id: r.id,
        publicId: r.public_id,
        emailNormalized: r.email_normalized,
        displayName: r.display_name,
        status: r.status,
        tokenVersion: normalizeTokenVersionDecimal(r.token_version),
        passwordHash: r.password_hash || null,
      };
    });
  }

  async function createLoginSession({
    userId,
    tokenFamilyId,
    refreshTokenHash,
    idleExpiresAt,
    absoluteExpiresAt,
    userAgentSummary,
    ipPrefix,
    requestId,
    now,
  }) {
    const nowSql = toMysqlTimestampOrNull(now);
    const idleSql = toMysqlTimestampOrNull(idleExpiresAt);
    const absSql = toMysqlTimestampOrNull(absoluteExpiresAt);

    return runAuthTransaction({ dbGateway, logger }, async (tx) => {
      // Lock users FOR SHARE before creating auth_sessions row
      const [userRows] = await tx.execute(
        `SELECT id, public_id, email_normalized, display_name, status, CAST(token_version AS CHAR) AS token_version
         FROM users
         WHERE id = ?
         LIMIT 1
         FOR SHARE`,
        [userId],
      );
      if (userRows.length === 0) {
        return {
          domainError: new AppError({
            statusCode: 401,
            code: 'INVALID_CREDENTIALS',
            message: 'Invalid email or password',
          }),
        };
      }
      const user = userRows[0];
      if (user.status === 'pending_verification') {
        return {
          domainError: new AppError({
            statusCode: 403,
            code: 'ACCOUNT_PENDING_VERIFICATION',
            message: 'Account email verification is pending',
          }),
        };
      }
      if (user.status === 'suspended') {
        return {
          domainError: new AppError({
            statusCode: 403,
            code: 'ACCOUNT_SUSPENDED',
            message: 'Account is suspended',
          }),
        };
      }
      if (user.status !== 'active') {
        return {
          domainError: new AppError({
            statusCode: 401,
            code: 'INVALID_CREDENTIALS',
            message: 'Invalid email or password',
          }),
        };
      }

      const tokenVersion = normalizeTokenVersionDecimal(user.token_version);
      const { platformRoles, orgContexts } = await loadActiveContextsWithExecutor(tx, user.id);

      await tx.execute(
        `INSERT INTO auth_sessions
           (user_id, token_family_id, refresh_token_hash, token_version_snapshot, status,
            replaced_by_session_id, rotated_at, grace_hit_count, user_agent_summary, ip_prefix,
            idle_expires_at, absolute_expires_at, revoked_at, revoke_reason, created_at)
         VALUES (?, ?, ?, ?, 'active', NULL, NULL, 0, ?, ?, ?, ?, NULL, NULL, ?)`,
        [
          user.id,
          tokenFamilyId,
          refreshTokenHash,
          tokenVersion,
          userAgentSummary || null,
          ipPrefix || null,
          idleSql,
          absSql,
          nowSql,
        ],
      );

      await auditWriter.record({
        tx,
        requestId,
        actorUserId: user.id,
        actionCode: 'AUTH_LOGIN_SUCCESS',
        targetType: 'user',
        targetRef: user.public_id,
        outcome: 'success',
        metadata: { sessionFamilyRef: tokenFamilyId },
      });

      return {
        result: {
          user: {
            id: user.id,
            publicId: user.public_id,
            email: user.email_normalized,
            displayName: user.display_name,
            status: user.status,
            tokenVersion,
          },
          platformRoles,
          orgContexts,
        },
      };
    });
  }

  /**
   * Atomic Row-per-Token Refresh Rotation & Reuse Detection:
   * - Non-locking pre-read to locate user_id -> Lock `users` FOR SHARE -> Lock `auth_sessions` FOR UPDATE.
   * - Grace window: <= 2000 ms AND grace_hit_count < 2 (only when immediate successor is still active).
   * - Inserts T1 FIRST, then updates T0 -> 'rotated' + replaced_by_session_id = T1.id.
   */
  async function rotateRefreshSession({
    presentedTokenHash,
    newRefreshTokenHash,
    idleTtlSeconds,
    graceWindowMs = 2000,
    maxGraceHits = 2,
    userAgentSummary,
    ipPrefix,
    requestId,
    now,
  }) {
    const nowSql = toMysqlTimestampOrNull(now);
    const nowMs = now.getTime();

    return runAuthTransaction({ dbGateway, logger }, async (tx) => {
      //  step 1: Non-locking lookup of session token_hash to discover user_id
      const [preRows] = await tx.execute(
        'SELECT id, user_id, token_family_id FROM auth_sessions WHERE refresh_token_hash = ? LIMIT 1',
        [presentedTokenHash],
      );
      if (preRows.length === 0) {
        return {
          domainError: new AppError({
            statusCode: 401,
            code: 'SESSION_REVOKED',
            message: 'Refresh session is invalid or revoked',
          }),
        };
      }
      const preSessionId = preRows[0].id;
      const preUserId = preRows[0].user_id;
      const preFamilyId = preRows[0].token_family_id;

      //  step 2: Lock `users` BEFORE locking `auth_sessions`
      const [userRows] = await tx.execute(
        'SELECT id, public_id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ? LIMIT 1 FOR SHARE',
        [preUserId],
      );
      if (userRows.length === 0) {
        return {
          domainError: new AppError({
            statusCode: 401,
            code: 'SESSION_REVOKED',
            message: 'User account not found',
          }),
        };
      }
      const user = userRows[0];
      const liveTokenVersion = normalizeTokenVersionDecimal(user.token_version);

      //  step 3: Lock all rows in token_family_id in ONE deterministic query (ORDER BY id ASC FOR UPDATE)
      // Eliminates intra-table PRIMARY(id) vs family-scan lock inversion between concurrent T0 & T1 requests.
      const [familyRows] = await tx.execute(
        `SELECT id,
                user_id,
                token_family_id,
                CAST(token_version_snapshot AS CHAR) AS token_version_snapshot,
                status,
                replaced_by_session_id,
                rotated_at,
                grace_hit_count,
                idle_expires_at,
                absolute_expires_at,
                revoked_at
         FROM auth_sessions
         WHERE token_family_id = ?
         ORDER BY id ASC
         FOR UPDATE`,
        [preFamilyId],
      );
      const session = familyRows.find((r) => r.id === preSessionId);
      if (!session || session.user_id !== user.id) {
        return {
          domainError: new AppError({
            statusCode: 401,
            code: 'SESSION_REVOKED',
            message: 'Refresh session is invalid or revoked',
          }),
        };
      }
      const familyHasCompromised = familyRows.some((r) => r.status === 'compromised_reused');
      const familyHasRevoked = familyRows.some((r) => r.status === 'revoked');

      if (session.status === 'compromised_reused' || familyHasCompromised) {
        return {
          domainError: new AppError({
            statusCode: 401,
            code: 'TOKEN_REUSE_DETECTED',
            message: 'Refresh token reuse detected; session family revoked',
          }),
        };
      }
      if (session.status === 'revoked' || familyHasRevoked) {
        return {
          domainError: new AppError({
            statusCode: 401,
            code: 'SESSION_REVOKED',
            message: 'Refresh session has been revoked',
          }),
        };
      }

      const snapshotTv = normalizeTokenVersionDecimal(session.token_version_snapshot);
      const accountInactive = user.status !== 'active';
      const tokenVersionStale = snapshotTv !== liveTokenVersion;
      if (accountInactive || tokenVersionStale) {
        const reason = accountInactive && tokenVersionStale
          ? 'ACCOUNT_INACTIVE_AND_TOKEN_VERSION_STALE'
          : accountInactive
            ? 'ACCOUNT_INACTIVE'
            : 'TOKEN_VERSION_STALE';
        const [revokeResult] = await tx.execute(
          `UPDATE auth_sessions
           SET status = 'revoked', revoked_at = ?, revoke_reason = ?, updated_at = ?
           WHERE token_family_id = ? AND status = 'active'`,
          [nowSql, reason, nowSql, session.token_family_id],
        );
        const revokedSessionCount = Number(revokeResult?.affectedRows ?? 0);
        if (revokedSessionCount > 0) {
          await auditWriter.record({
            tx,
            requestId,
            actorUserId: user.id,
            actionCode: 'AUTH_SESSION_LAZY_REVOKED',
            targetType: 'auth_session',
            targetRef: session.token_family_id,
            outcome: 'denied',
            reasonText: 'Active refresh sessions were lazily revoked after account security state changed',
            metadata: { reason, revokedSessionCount },
          });
        }

        if (accountInactive) {
          return {
            domainError:
              user.status === 'suspended'
                ? new AppError({ statusCode: 403, code: 'ACCOUNT_SUSPENDED', message: 'Account is suspended' })
                : user.status === 'pending_verification'
                  ? new AppError({ statusCode: 403, code: 'ACCOUNT_PENDING_VERIFICATION', message: 'Account verification pending' })
                  : new AppError({ statusCode: 401, code: 'SESSION_REVOKED', message: 'Account is not active' }),
          };
        }
        return {
          domainError: new AppError({
            statusCode: 401,
            code: 'TOKEN_VERSION_STALE',
            message: 'Session invalidated due to account security change',
          }),
        };
      }

      // Check rotated state & grace window BEFORE T0 idle_expires_at
      // so valid duplicate T0 hits inside <=2s grace do not falsely wipe active T1 cookie!
      if (session.status === 'rotated') {
        const rotatedAtMs =
          session.rotated_at instanceof Date ? session.rotated_at.getTime() : Date.parse(session.rotated_at);
        const elapsedMs = Number.isFinite(rotatedAtMs) ? nowMs - rotatedAtMs : Number.POSITIVE_INFINITY;
        const successorRow = familyRows.find((r) => r.id === session.replaced_by_session_id);
        const successorIsStillActive = successorRow?.status === 'active';
        const graceHits = Number(session.grace_hit_count ?? 0);

        // nowMs was read before this request waited for the lock, so a request racing the one that rotated
        // the token can see a rotation slightly later than its own clock. Either side of it is the same race.
        if (Math.abs(elapsedMs) <= graceWindowMs && graceHits < maxGraceHits && successorIsStillActive) {
          const succIdleMs =
            successorRow.idle_expires_at instanceof Date
              ? successorRow.idle_expires_at.getTime()
              : Date.parse(successorRow.idle_expires_at);
          const succAbsMs =
            successorRow.absolute_expires_at instanceof Date
              ? successorRow.absolute_expires_at.getTime()
              : Date.parse(successorRow.absolute_expires_at);

          if (!Number.isFinite(succIdleMs) || !Number.isFinite(succAbsMs) || nowMs >= succIdleMs || nowMs >= succAbsMs) {
            await tx.execute(
              "UPDATE auth_sessions SET status = 'revoked', revoked_at = ?, revoke_reason = 'SESSION_EXPIRED', updated_at = ? WHERE token_family_id = ? AND status = 'active'",
              [nowSql, nowSql, session.token_family_id],
            );
            return {
              domainError: new AppError({
                statusCode: 401,
                code: 'SESSION_EXPIRED',
                message: 'Refresh session has expired',
              }),
            };
          }

          await tx.execute(
            'UPDATE auth_sessions SET grace_hit_count = grace_hit_count + 1, updated_at = ? WHERE id = ?',
            [nowSql, session.id],
          );

          return {
            domainError: new AppError({
              statusCode: 409,
              code: 'CONCURRENT_REFRESH_RETRY',
              message: 'Concurrent token refresh in progress; retry with updated session cookie',
              headers: { 'Retry-After': '1' },
            }),
          };
        }

        // Outside grace window, >= 3rd hit, or ancestor replay -> Compromised reuse + revoke entire family
        await tx.execute(
          `UPDATE auth_sessions
           SET status = 'compromised_reused', revoked_at = ?, revoke_reason = 'TOKEN_REUSE_DETECTED', updated_at = ?
           WHERE id = ?`,
          [nowSql, nowSql, session.id],
        );

        await tx.execute(
          `UPDATE auth_sessions
           SET status = 'revoked', revoked_at = ?, revoke_reason = 'TOKEN_REUSE_DETECTED', updated_at = ?
           WHERE token_family_id = ? AND status = 'active'`,
          [nowSql, nowSql, session.token_family_id],
        );

        await auditWriter.record({
          tx,
          requestId,
          actorUserId: user.id,
          actionCode: 'AUTH_TOKEN_REUSE_DETECTED',
          targetType: 'auth_session',
          targetRef: session.token_family_id,
          outcome: 'denied',
          reasonText: 'Refresh token reuse detected outside grace policy',
          metadata: { elapsedMs: Number.isFinite(elapsedMs) ? Math.max(0, Math.trunc(elapsedMs)) : null, graceHits },
        });

        return {
          domainError: new AppError({
            statusCode: 401,
            code: 'TOKEN_REUSE_DETECTED',
            message: 'Refresh token reuse detected; session family revoked',
          }),
        };
      }

      const idleMs =
        session.idle_expires_at instanceof Date ? session.idle_expires_at.getTime() : Date.parse(session.idle_expires_at);
      const absMs =
        session.absolute_expires_at instanceof Date ? session.absolute_expires_at.getTime() : Date.parse(session.absolute_expires_at);

      if (!Number.isFinite(idleMs) || !Number.isFinite(absMs) || nowMs >= idleMs || nowMs >= absMs) {
        if (session.status === 'active') {
          await tx.execute(
            "UPDATE auth_sessions SET status = 'revoked', revoked_at = ?, revoke_reason = 'SESSION_EXPIRED', updated_at = ? WHERE id = ?",
            [nowSql, nowSql, session.id],
          );
        }
        return {
          domainError: new AppError({
            statusCode: 401,
            code: 'SESSION_EXPIRED',
            message: 'Refresh session has expired',
          }),
        };
      }

      // Active token -> Rotate atomically (INSERT T1 FIRST, THEN UPDATE T0)
      if (session.status === 'active') {
        const nextIdleMs = Math.min(nowMs + idleTtlSeconds * 1000, absMs);
        const nextIdleSql = toMysqlTimestampOrNull(new Date(nextIdleMs));
        const absSql = toMysqlTimestampOrNull(new Date(absMs));

        const [insertRes] = await tx.execute(
          `INSERT INTO auth_sessions
             (user_id, token_family_id, refresh_token_hash, token_version_snapshot, status,
              replaced_by_session_id, rotated_at, grace_hit_count, user_agent_summary, ip_prefix,
              idle_expires_at, absolute_expires_at, revoked_at, revoke_reason, created_at)
           VALUES (?, ?, ?, ?, 'active', NULL, NULL, 0, ?, ?, ?, ?, NULL, NULL, ?)`,
          [
            user.id,
            session.token_family_id,
            newRefreshTokenHash,
            liveTokenVersion,
            userAgentSummary || null,
            ipPrefix || null,
            nextIdleSql,
            absSql,
            nowSql,
          ],
        );
        const successorId = insertRes.insertId;

        await tx.execute(
          `UPDATE auth_sessions
           SET status = 'rotated', rotated_at = ?, replaced_by_session_id = ?, updated_at = ?
           WHERE id = ?`,
          [nowSql, successorId, nowSql, session.id],
        );

        return {
          result: {
            userId: user.id,
            userPublicId: user.public_id,
            tokenVersion: liveTokenVersion,
            tokenFamilyId: session.token_family_id,
            cookieMaxAgeMs: Math.max(1000, nextIdleMs - nowMs),
          },
        };
      }

      return {
        domainError: new AppError({
          statusCode: 401,
          code: 'SESSION_REVOKED',
          message: 'Refresh session is no longer valid',
        }),
      };
    });
  }

  /**
   * Logout single session: revoke entire `token_family_id` transactionally and idempotently.
   * Never leaks whether token existed.
   */
  async function logoutSessionByTokenHash({ refreshTokenHash, requestId, now }) {
    if (!refreshTokenHash) {
      return { revokedFamily: false };
    }
    const nowSql = toMysqlTimestampOrNull(now);

    return runAuthTransaction({ dbGateway, logger }, async (tx) => {
      const [preRows] = await tx.execute(
        'SELECT id, user_id, token_family_id FROM auth_sessions WHERE refresh_token_hash = ? LIMIT 1',
        [refreshTokenHash],
      );
      if (preRows.length === 0) {
        return { result: { revokedFamily: false } };
      }

      const preUserId = preRows[0].user_id;
      const tokenFamilyId = preRows[0].token_family_id;

      //  lock order: lock users FIRST, then auth_sessions
      const [userRows] = await tx.execute(
        'SELECT id, public_id FROM users WHERE id = ? LIMIT 1 FOR SHARE',
        [preUserId],
      );
      if (userRows.length === 0) {
        return { result: { revokedFamily: false } };
      }

      await tx.execute(
        'SELECT id, status FROM auth_sessions WHERE token_family_id = ? ORDER BY id ASC FOR UPDATE',
        [tokenFamilyId],
      );

      const [updateRes] = await tx.execute(
        `UPDATE auth_sessions
         SET status = 'revoked', revoked_at = ?, revoke_reason = 'USER_LOGOUT', updated_at = ?
         WHERE token_family_id = ? AND status = 'active'`,
        [nowSql, nowSql, tokenFamilyId],
      );

      await auditWriter.record({
        tx,
        requestId,
        actorUserId: preUserId,
        actionCode: 'AUTH_LOGOUT',
        targetType: 'auth_session',
        targetRef: tokenFamilyId,
        outcome: 'success',
        metadata: { revokedActiveRows: updateRes.affectedRows ?? 0 },
      });

      return { result: { revokedFamily: true, tokenFamilyId } };
    });
  }

  /**
   * Dual-credential Logout All:
   * - Requires authenticated Bearer user + checks optional Refresh cookie user_id against mismatch (403).
   * - Locks users FOR UPDATE -> verifies token_version -> increments token_version -> revokes 100% active sessions -> audit.
   */
  async function logoutAllSessions({
    userId,
    expectedTokenVersion,
    optionalCookieHash = null,
    requestId,
    now,
  }) {
    const nowSql = toMysqlTimestampOrNull(now);

    return runAuthTransaction({ dbGateway, logger }, async (tx) => {
      // Non-locking pre-read of optional cookie BEFORE acquiring any FOR UPDATE lock
      if (optionalCookieHash) {
        const [preCookieRows] = await tx.execute(
          'SELECT id, user_id FROM auth_sessions WHERE refresh_token_hash = ? LIMIT 1',
          [optionalCookieHash],
        );
        if (preCookieRows.length > 0 && preCookieRows[0].user_id !== userId) {
          return {
            domainError: new AppError({
              statusCode: 403,
              code: 'FORBIDDEN',
              message: 'Credential mismatch between Bearer token and session cookie',
            }),
          };
        }
      }

      // Lock Bearer user FOR UPDATE FIRST
      const [userRows] = await tx.execute(
        'SELECT id, public_id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ? LIMIT 1 FOR UPDATE',
        [userId],
      );
      if (userRows.length === 0 || userRows[0].status !== 'active') {
        return {
          domainError: new AppError({
            statusCode: 401,
            code: 'SESSION_REVOKED',
            message: 'User account is not active',
          }),
        };
      }
      const user = userRows[0];
      const liveTv = normalizeTokenVersionDecimal(user.token_version);
      if (liveTv !== normalizeTokenVersionDecimal(expectedTokenVersion)) {
        return {
          domainError: new AppError({
            statusCode: 401,
            code: 'TOKEN_VERSION_STALE',
            message: 'Access token version is stale',
          }),
        };
      }

      // Re-verify optional cookie ownership post-user-lock without taking locks on foreign users' sessions
      if (optionalCookieHash) {
        const [postCookieRows] = await tx.execute(
          'SELECT id, user_id FROM auth_sessions WHERE refresh_token_hash = ? LIMIT 1',
          [optionalCookieHash],
        );
        if (postCookieRows.length > 0 && postCookieRows[0].user_id !== user.id) {
          return {
            domainError: new AppError({
              statusCode: 403,
              code: 'FORBIDDEN',
              message: 'Credential mismatch between Bearer token and session cookie',
            }),
          };
        }
      }

      await tx.execute(
        'UPDATE users SET token_version = token_version + 1, updated_at = ? WHERE id = ?',
        [nowSql, user.id],
      );

      await tx.execute(
        'SELECT id FROM auth_sessions WHERE user_id = ? AND status = \'active\' ORDER BY id ASC FOR UPDATE',
        [user.id],
      );

      const [revRes] = await tx.execute(
        `UPDATE auth_sessions
         SET status = 'revoked', revoked_at = ?, revoke_reason = 'LOGOUT_ALL', updated_at = ?
         WHERE user_id = ? AND status = 'active'`,
        [nowSql, nowSql, user.id],
      );

      await auditWriter.record({
        tx,
        requestId,
        actorUserId: user.id,
        actionCode: 'AUTH_LOGOUT_ALL',
        targetType: 'user',
        targetRef: user.public_id,
        outcome: 'success',
        metadata: { revokedActiveRows: revRes.affectedRows ?? 0 },
      });

      return { result: { loggedOutAll: true } };
    });
  }

  async function issuePasswordResetToken({ emailNormalized, tokenHash, expiresAt, requestId, now, audit = true }) {
    const nowSql = toMysqlTimestampOrNull(now);
    const expiresSql = toMysqlTimestampOrNull(expiresAt);

    return runAuthTransaction({ dbGateway, logger }, async (tx) => {
      // Lock user FOR UPDATE FIRST to serialize concurrent reset token issuance per user
      const [userRows] = await tx.execute(
        'SELECT id, public_id, status FROM users WHERE email_normalized = ? LIMIT 1 FOR UPDATE',
        [emailNormalized],
      );
      if (userRows.length === 0 || !['active', 'pending_verification'].includes(userRows[0].status)) {
        return { result: { issued: false } };
      }
      const user = userRows[0];

      // When a reset is requested for an unverified account, revoke any outstanding email_verification
      // tokens so an attacker-chosen password cannot be activated by clicking an older verify link.
      if (user.status === 'pending_verification') {
        await tx.execute(
          `SELECT id
           FROM user_security_tokens
           WHERE user_id = ? AND token_purpose = 'email_verification' AND consumed_at IS NULL AND revoked_at IS NULL
           ORDER BY id ASC
           FOR UPDATE`,
          [user.id],
        );
        await tx.execute(
          `UPDATE user_security_tokens
           SET revoked_at = ?, updated_at = ?
           WHERE user_id = ? AND token_purpose = 'email_verification' AND consumed_at IS NULL AND revoked_at IS NULL`,
          [nowSql, nowSql, user.id],
        );
      }

      // Strict order: users -> user_security_tokens (ORDER BY id ASC FOR UPDATE)
      await tx.execute(
        `SELECT id
         FROM user_security_tokens
         WHERE user_id = ? AND token_purpose = 'password_reset' AND consumed_at IS NULL AND revoked_at IS NULL
         ORDER BY id ASC
         FOR UPDATE`,
        [user.id],
      );

      await tx.execute(
        `UPDATE user_security_tokens
         SET revoked_at = ?, updated_at = ?
         WHERE user_id = ? AND token_purpose = 'password_reset' AND consumed_at IS NULL AND revoked_at IS NULL`,
        [nowSql, nowSql, user.id],
      );

      await tx.execute(
        `INSERT INTO user_security_tokens (user_id, token_purpose, token_hash, expires_at, created_at)
         VALUES (?, 'password_reset', ?, ?, ?)`,
        [user.id, tokenHash, expiresSql, nowSql],
      );

      if (audit) await auditWriter.record({
        tx,
        requestId,
        actorUserId: user.id,
        actionCode: 'AUTH_PASSWORD_RESET_REQUEST',
        targetType: 'user',
        targetRef: user.public_id,
        outcome: 'success',
      });

      return {
        result: {
          issued: true,
          userId: user.id,
          userPublicId: user.public_id,
          emailNormalized,
        },
      };
    });
  }

  async function findResetContextByTokenHash(tokenHash) {
    return dbGateway.withConnection(async (conn) => {
      const [rows] = await conn.execute(
        `SELECT ust.id AS token_id,
                ust.user_id,
                ust.token_purpose,
                ust.expires_at,
                ust.consumed_at,
                ust.revoked_at,
                u.email_normalized,
                u.display_name,
                u.status
         FROM user_security_tokens ust
         INNER JOIN users u ON u.id = ust.user_id
         WHERE ust.token_hash = ?
         LIMIT 1`,
        [tokenHash],
      );
      if (rows.length === 0) return null;
      const r = rows[0];
      return {
        tokenId: r.token_id,
        userId: r.user_id,
        tokenPurpose: r.token_purpose,
        expiresAt: r.expires_at,
        consumedAt: r.consumed_at,
        revokedAt: r.revoked_at,
        emailNormalized: r.email_normalized,
        displayName: r.display_name,
        userStatus: r.status,
      };
    });
  }

  /**
   * Password Reset Confirm:
   * non-locking lookup -> `users` -> `user_security_tokens` -> `credentials` -> `auth_sessions`.
   */
  async function confirmPasswordReset({ tokenHash, newPasswordHash, requestId, now }) {
    const nowSql = toMysqlTimestampOrNull(now);
    const nowMs = now.getTime();

    return runAuthTransaction({ dbGateway, logger }, async (tx) => {
      const [preRows] = await tx.execute(
        'SELECT id, user_id FROM user_security_tokens WHERE token_hash = ? LIMIT 1',
        [tokenHash],
      );
      if (preRows.length === 0) {
        return {
          domainError: new AppError({
            statusCode: 401,
            code: 'INVALID_RESET_TOKEN',
            message: 'Password reset token is invalid or expired',
          }),
        };
      }

      const preTokenId = preRows[0].id;
      const preUserId = preRows[0].user_id;

      // (1) Lock users FIRST
      const [userRows] = await tx.execute(
        'SELECT id, public_id, status FROM users WHERE id = ? LIMIT 1 FOR UPDATE',
        [preUserId],
      );
      if (userRows.length === 0 || userRows[0].status === 'disabled_pseudonymized') {
        return {
          domainError: new AppError({
            statusCode: 401,
            code: 'INVALID_RESET_TOKEN',
            message: 'Password reset token is invalid or expired',
          }),
        };
      }
      const user = userRows[0];
      if (!['active', 'pending_verification'].includes(user.status)) {
        return {
          domainError: new AppError({
            statusCode: 401,
            code: 'INVALID_RESET_TOKEN',
            message: 'Password reset token is invalid or expired',
          }),
        };
      }

      // (2) Lock user_security_tokens SECOND
      const [tokenRows] = await tx.execute(
        `SELECT id, user_id, token_purpose, expires_at, consumed_at, revoked_at
         FROM user_security_tokens
         WHERE id = ?
         LIMIT 1
         FOR UPDATE`,
        [preTokenId],
      );
      const tokenRow = tokenRows[0];
      const expiresMs =
        tokenRow?.expires_at instanceof Date ? tokenRow.expires_at.getTime() : Date.parse(tokenRow?.expires_at);

      if (
        !tokenRow ||
        tokenRow.user_id !== user.id ||
        tokenRow.token_purpose !== 'password_reset' ||
        tokenRow.consumed_at !== null ||
        tokenRow.revoked_at !== null ||
        !Number.isFinite(expiresMs) ||
        nowMs >= expiresMs
      ) {
        return {
          domainError: new AppError({
            statusCode: 401,
            code: 'INVALID_RESET_TOKEN',
            message: 'Password reset token is invalid or expired',
          }),
        };
      }

      // (3) Lock & update credentials THIRD
      await tx.execute('SELECT user_id FROM credentials WHERE user_id = ? LIMIT 1 FOR UPDATE', [user.id]);
      await tx.execute(
        "UPDATE credentials SET password_hash = ?, hash_algorithm = 'argon2id', password_updated_at = ?, updated_at = ? WHERE user_id = ?",
        [newPasswordHash, nowSql, nowSql, user.id],
      );

      await tx.execute(
        'UPDATE user_security_tokens SET consumed_at = ?, updated_at = ? WHERE id = ?',
        [nowSql, nowSql, tokenRow.id],
      );
      await tx.execute(
        `UPDATE user_security_tokens
         SET revoked_at = ?, updated_at = ?
         WHERE user_id = ? AND token_purpose = 'password_reset' AND consumed_at IS NULL AND revoked_at IS NULL`,
        [nowSql, nowSql, user.id],
      );

      await tx.execute(
        `UPDATE users
         SET token_version = token_version + 1,
             status = 'active',
             email_verified_at = COALESCE(email_verified_at, ?),
             updated_at = ?
         WHERE id = ?`,
        [nowSql, nowSql, user.id],
      );

      // (4) Lock & revoke active auth_sessions FOURTH
      await tx.execute(
        "SELECT id FROM auth_sessions WHERE user_id = ? AND status = 'active' ORDER BY id ASC FOR UPDATE",
        [user.id],
      );
      await tx.execute(
        `UPDATE auth_sessions
         SET status = 'revoked', revoked_at = ?, revoke_reason = 'PASSWORD_RESET', updated_at = ?
         WHERE user_id = ? AND status = 'active'`,
        [nowSql, nowSql, user.id],
      );

      await auditWriter.record({
        tx,
        requestId,
        actorUserId: user.id,
        actionCode: 'AUTH_PASSWORD_RESET_CONFIRM',
        targetType: 'user',
        targetRef: user.public_id,
        outcome: 'success',
      });

      return { result: { passwordReset: true, userPublicId: user.public_id } };
    });
  }

  async function findPasswordContext(userId) {
    return dbGateway.withConnection(async (conn) => {
      const [rows] = await conn.execute(
        `SELECT u.public_id, u.email_normalized, u.display_name, u.status, c.password_hash
         FROM users u INNER JOIN credentials c ON c.user_id = u.id WHERE u.id = ? LIMIT 1`,
        [userId],
      );
      const row = rows[0];
      return row
        ? { publicId: row.public_id, emailNormalized: row.email_normalized, displayName: row.display_name, status: row.status, passwordHash: row.password_hash }
        : null;
    });
  }

  async function recordPasswordChangeRefused({ userId, userPublicId, requestId = null }) {
    return runAuthTransaction({ dbGateway, logger }, async (tx) => {
      await auditWriter.record({
        tx, requestId, actorUserId: userId, actionCode: 'AUTH_PASSWORD_CHANGED', targetType: 'user', targetRef: userPublicId, outcome: 'denied',
      });
      return { result: { recorded: true } };
    });
  }

  /**
   * Replaces the password of a signed-in person. Every session ends, and the device they are on gets a new
   * one in the same transaction, so nobody else stays signed in with the old password.
   */
  async function changePassword({
    userId, expectedTokenVersion, verifiedPasswordHash, newPasswordHash,
    tokenFamilyId, refreshTokenHash, idleExpiresAt, absoluteExpiresAt, userAgentSummary, ipPrefix,
    requestId, now, afterChange = null,
  }) {
    const nowSql = toMysqlTimestampOrNull(now);
    const stale = () => ({ domainError: new AppError({ statusCode: 401, code: 'TOKEN_VERSION_STALE', message: 'Access token version is stale' }) });
    return runAuthTransaction({ dbGateway, logger }, async (tx) => {
      const [userRows] = await tx.execute(
        'SELECT id, public_id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ? LIMIT 1 FOR UPDATE',
        [userId],
      );
      const user = userRows[0];
      if (!user || user.status !== 'active') {
        return { domainError: new AppError({ statusCode: 401, code: 'SESSION_REVOKED', message: 'User account is not active' }) };
      }
      const liveVersion = normalizeTokenVersionDecimal(user.token_version);
      if (liveVersion !== normalizeTokenVersionDecimal(expectedTokenVersion)) return stale();
      await tx.execute(
        `UPDATE user_security_tokens SET revoked_at = ?, updated_at = ?
         WHERE user_id = ? AND token_purpose = 'password_reset' AND consumed_at IS NULL AND revoked_at IS NULL`,
        [nowSql, nowSql, user.id],
      );
      const [credentialRows] = await tx.execute('SELECT password_hash FROM credentials WHERE user_id = ? LIMIT 1 FOR UPDATE', [user.id]);
      // The password that was checked must still be the one stored.
      if (credentialRows[0]?.password_hash !== verifiedPasswordHash) return stale();
      await tx.execute(
        "UPDATE credentials SET password_hash = ?, hash_algorithm = 'argon2id', password_updated_at = ?, updated_at = ? WHERE user_id = ?",
        [newPasswordHash, nowSql, nowSql, user.id],
      );
      await tx.execute('UPDATE users SET token_version = token_version + 1, updated_at = ? WHERE id = ?', [nowSql, user.id]);
      await tx.execute("SELECT id FROM auth_sessions WHERE user_id = ? AND status = 'active' ORDER BY id ASC FOR UPDATE", [user.id]);
      const [ended] = await tx.execute(
        `UPDATE auth_sessions SET status = 'revoked', revoked_at = ?, revoke_reason = 'PASSWORD_CHANGED', updated_at = ?
         WHERE user_id = ? AND status = 'active'`,
        [nowSql, nowSql, user.id],
      );
      const tokenVersion = String(BigInt(liveVersion) + 1n);
      await tx.execute(
        `INSERT INTO auth_sessions
           (user_id, token_family_id, refresh_token_hash, token_version_snapshot, status,
            replaced_by_session_id, rotated_at, grace_hit_count, user_agent_summary, ip_prefix,
            idle_expires_at, absolute_expires_at, revoked_at, revoke_reason, created_at)
         VALUES (?, ?, ?, ?, 'active', NULL, NULL, 0, ?, ?, ?, ?, NULL, NULL, ?)`,
        [user.id, tokenFamilyId, refreshTokenHash, tokenVersion, userAgentSummary || null, ipPrefix || null,
          toMysqlTimestampOrNull(idleExpiresAt), toMysqlTimestampOrNull(absoluteExpiresAt), nowSql],
      );
      if (afterChange) await afterChange(tx, { userId: user.id });
      await auditWriter.record({
        tx, requestId, actorUserId: user.id, actionCode: 'AUTH_PASSWORD_CHANGED', targetType: 'user', targetRef: user.public_id,
        outcome: 'success', metadata: { endedSessions: ended.affectedRows ?? 0 },
      });
      return { result: { userPublicId: user.public_id, tokenVersion } };
    });
  }

  async function getLiveUserContextsByPublicId(userPublicId) {
    return dbGateway.withConnection(async (conn) => {
      const [userRows] = await conn.execute(
        `SELECT id, public_id, email_normalized, display_name, status, CAST(token_version AS CHAR) AS token_version
         FROM users
         WHERE public_id = ?
         LIMIT 1`,
        [userPublicId],
      );
      if (userRows.length === 0) {
        throw new AppError({
          statusCode: 401,
          code: 'SESSION_REVOKED',
          message: 'User account not found',
        });
      }
      const user = userRows[0];
      const { platformRoles, orgContexts } = await loadActiveContextsWithExecutor(conn, user.id);

      return {
        user: {
          publicId: user.public_id,
          email: user.email_normalized,
          displayName: user.display_name,
          status: user.status,
        },
        platformRoles,
        orgContexts,
      };
    });
  }

  async function recordLoginFailure({ userPublicId = null, reasonCode, requestId = null }) {
    return runAuthTransaction({ dbGateway, logger }, async (tx) => {
      await auditWriter.record({
        tx,
        requestId,
        actorUserId: null,
        actionCode: 'AUTH_LOGIN_FAILED',
        targetType: 'user',
        targetRef: userPublicId || 'anonymous',
        outcome: 'failed',
        metadata: { reasonCode },
      });
      return { result: { recorded: true } };
    });
  }

  return Object.freeze({
    findLiveAuthContextByPublicIdAndFamily,
    registerLearner,
    discardUnverifiedPassword,
    bootstrapInitialPlatformAdmin,
    resendEmailVerification,
    verifyEmailToken,
    findLoginCandidateByEmail,
    recordLoginFailure,
    createLoginSession,
    rotateRefreshSession,
    logoutSessionByTokenHash,
    logoutAllSessions,
    issuePasswordResetToken,
    findResetContextByTokenHash,
    confirmPasswordReset,
    findPasswordContext,
    recordPasswordChangeRefused,
    changePassword,
    getLiveUserContextsByPublicId,
  });
}
