import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { SignJWT } from 'jose';

import { parseEnv } from '../../src/config/env.js';
import { createFoundationApp } from '../../src/http/app.js';
import {
  authenticateAccessRequest,
  createAuthenticateMiddleware,
  extractBearerToken,
} from '../../src/http/middleware/authenticate.js';
import {
  BoundedMemoryStore,
  DEFAULT_RATE_LIMIT_MAX_ENTRIES,
  createAuthRateLimiters,
} from '../../src/http/middleware/rate-limiter.js';
import { createSecurityHeadersMiddleware } from '../../src/http/middleware/security-headers.js';
import { createAuthRouter, createMeContextsRouter } from '../../src/modules/identity/auth.routes.js';
import {
  REFRESH_COOKIE_NAME,
  REFRESH_COOKIE_PATH,
  buildRefreshCookieOptions,
  generateOpaqueRefreshToken,
  hashOpaqueTokenSha256,
} from '../../src/http/security/refresh-cookie.js';
import { createDisabledMailer, createInMemoryTestMailer } from '../../src/infra/mailer.port.js';
import { createLogger } from '../../src/infra/logger.js';
import { createAuthRepository, runAuthTransaction } from '../../src/modules/identity/auth.repository.js';
import { createAuthService } from '../../src/modules/identity/auth.service.js';
import {
  createJwtService,
  createJwtServiceFromEnv,
  decodeBase64UrlSigningKey32,
  generateBase64UrlSigningKey32,
  normalizeTokenVersionDecimal,
} from '../../src/modules/identity/jwt.service.js';
import { hashNewPassword } from '../../src/modules/identity/password.service.js';
import { createAuditWriter } from '../../src/modules/trust-governance/audit-writer.js';
import { evaluateAuthorization } from '../../src/modules/trust-governance/permission-policy.js';

const KEY_K1 = Buffer.alloc(32, 0x11).toString('base64url');
const KEY_K2 = Buffer.alloc(32, 0x22).toString('base64url');
const ALLOWED_ORIGIN = 'http://localhost:5173';
const VALID_TEST_PASSWORD = 'Correct Horse Battery Staple!2026';
const NEW_TEST_PASSWORD = 'Another Very Strong Passphrase!2027';

function buildValidConfigEnv(overrides = {}) {
  return {
    NODE_ENV: 'test',
    APP_ENV: 'test',
    HOST: '127.0.0.1',
    PORT: '3000',
    TRUST_PROXY: 'false',
    CORS_ALLOWED_ORIGINS: ALLOWED_ORIGIN,
    MYSQL_HOST: '127.0.0.1',
    MYSQL_PORT: '3307',
    MYSQL_USER: 'learnloop_test_app',
    MYSQL_PASSWORD: 'synthetic_test_password',
    MYSQL_DATABASE: 'learnloop_test',
    MYSQL_CONNECTION_LIMIT: '10',
    MYSQL_SSL_CA: 'C:/certs/mysql-ca.pem',
    MYSQL_TLS_SERVER_NAME: 'mysql80-2.local',
    ACCESS_JWT_TTL_SECONDS: '900',
    REFRESH_IDLE_TTL_SECONDS: '604800',
    REFRESH_ABSOLUTE_TTL_SECONDS: '2592000',
    JWT_ISSUER: 'learnloop-api',
    JWT_AUDIENCE: 'learnloop-api-v1',
    JWT_CLOCK_TOLERANCE_SECONDS: '15',
    JWT_KEY_ID: 'k1',
    JWT_SIGNING_SECRET: KEY_K1,
    MAIL_TRANSPORT_MODE: 'console_mock',
    AI_PROVIDER_MODE: 'mock_deterministic',
    AI_UC_03_ENABLED: 'false',
    HTTP_DEFAULT_PAGE_SIZE: '20',
    HTTP_MAX_PAGE_SIZE: '100',
    JSON_BODY_LIMIT_BYTES: '262144',
    LOG_LEVEL: 'info',
    ...overrides,
  };
}

function createSpyLogger() {
  const entries = [];
  const record = (level, message, meta = {}) => {
    entries.push({ level, message, metaJson: JSON.stringify(meta) });
  };
  return {
    entries,
    info: (m, meta) => record('info', m, meta),
    warn: (m, meta) => record('warn', m, meta),
    error: (m, meta) => record('error', m, meta),
    debug: (m, meta) => record('debug', m, meta),
  };
}

function createSpyMailer(mode = 'console_mock', logger = null) {
  if (mode === 'disabled') {
    return createDisabledMailer();
  }
  const inner = createInMemoryTestMailer({ logger });
  return Object.freeze({
    ...inner,
    get sent() {
      return inner.getOutbox();
    },
  });
}

function parseSqlDate(val) {
  if (val === null || val === undefined) return null;
  if (val instanceof Date) return val;
  if (typeof val === 'string') {
    const iso = val.includes('T') ? val : `${val.replace(' ', 'T')}Z`;
    return new Date(iso);
  }
  return new Date(val);
}

/**
 * Stateful in-memory MySQL mock implementing connection/transaction isolation,
 * explicit rollback snapshots, lock-order telemetry (`FOR SHARE` / `FOR UPDATE`),
 * BIGINT unsigned decimal strings via CAST(... AS CHAR), and fault injection (`1213` / `1205`).
 */
function createStatefulAuthMockDb({
  onExecuteFault = null,
  serializeTransactions = false,
  sessionRevocationAffectedRowsOverride = null,
} = {}) {
  const state = {
    nextIds: {
      users: 1,
      tokens: 1,
      sessions: 1,
      history: 1,
      audit: 1,
      orgs: 1,
      memberships: 1,
    },
    users: [],
    credentials: [],
    platformRoleGrants: [],
    userSecurityTokens: [],
    authSessions: [],
    accountStatusHistory: [],
    organizations: [],
    orgMemberships: [],
    membershipRoles: [],
    auditLogs: [],
  };

  const lockTrace = [];
  let txCounter = 0;
  let transactionTail = Promise.resolve();

  function cloneState(src) {
    return {
      nextIds: { ...src.nextIds },
      users: src.users.map((r) => ({ ...r })),
      credentials: src.credentials.map((r) => ({ ...r })),
      platformRoleGrants: src.platformRoleGrants.map((r) => ({ ...r })),
      userSecurityTokens: src.userSecurityTokens.map((r) => ({
        ...r,
        token_hash: Buffer.from(r.token_hash),
      })),
      authSessions: src.authSessions.map((r) => ({
        ...r,
        refresh_token_hash: Buffer.from(r.refresh_token_hash),
      })),
      accountStatusHistory: src.accountStatusHistory.map((r) => ({ ...r })),
      organizations: src.organizations.map((r) => ({ ...r })),
      orgMemberships: src.orgMemberships.map((r) => ({ ...r })),
      membershipRoles: src.membershipRoles.map((r) => ({ ...r })),
      auditLogs: src.auditLogs.map((r) => ({ ...r })),
    };
  }

  function restoreState(snapshot) {
    for (const key of Object.keys(state)) {
      state[key] = snapshot[key];
    }
  }

  function detectLockMode(sql) {
    if (/\bFOR UPDATE\b/i.test(sql)) return 'FOR_UPDATE';
    if (/\bFOR SHARE\b/i.test(sql)) return 'FOR_SHARE';
    return 'NONE';
  }

  function normalizeTableFromSql(sql) {
    const compact = sql.replace(/\s+/g, ' ').trim();
    if (/FROM users\b/i.test(compact) || /UPDATE users\b/i.test(compact) || /INTO users\b/i.test(compact)) {
      return 'users';
    }
    if (/user_security_tokens\b/i.test(compact)) return 'user_security_tokens';
    if (/credentials\b/i.test(compact)) return 'credentials';
    if (/auth_sessions\b/i.test(compact)) return 'auth_sessions';
    if (/platform_role_grants\b/i.test(compact)) return 'platform_role_grants';
    if (/account_status_history\b/i.test(compact)) return 'account_status_history';
    if (/audit_logs\b/i.test(compact)) return 'audit_logs';
    if (/org_memberships\b/i.test(compact)) return 'org_memberships';
    return 'other';
  }

  async function executeSql(rawSql, params = [], ctxMeta = {}) {
    const sql = rawSql.replace(/\s+/g, ' ').trim();
    const lockMode = detectLockMode(sql);
    const table = normalizeTableFromSql(sql);

    if (ctxMeta.inTransaction) {
      lockTrace.push({
        txId: ctxMeta.txId,
        table,
        lockMode,
        op: sql.split(' ')[0].toUpperCase(),
        sql,
      });
    }

    if (typeof onExecuteFault === 'function') {
      const injectedErr = await onExecuteFault({ sql, params, table, lockMode, ...ctxMeta });
      if (injectedErr) {
        throw injectedErr;
      }
    }

    // 1. Register duplicate check
    if (sql.startsWith('SELECT id FROM users WHERE email_normalized = ? LIMIT 1 FOR UPDATE')) {
      const [email] = params;
      return [state.users.filter((u) => u.email_normalized === email).map((u) => ({ id: u.id }))];
    }

    if (sql.startsWith('SELECT id, public_id, email_normalized, status FROM users WHERE email_normalized = ? LIMIT 1 FOR UPDATE')) {
      const [email] = params;
      const user = state.users.find((u) => u.email_normalized === email);
      return [user ? [{
        id: user.id,
        public_id: user.public_id,
        email_normalized: user.email_normalized,
        status: user.status,
      }] : []];
    }

    if (sql.startsWith('INSERT INTO users')) {
      const [publicId, emailNormalized, emailDisplay, displayName, createdAt, updatedAt] = params;
      const id = state.nextIds.users++;
      state.users.push({
        id,
        public_id: publicId,
        email_normalized: emailNormalized,
        email_display: emailDisplay,
        display_name: displayName,
        status: 'pending_verification',
        token_version: '1',
        deletion_source: 'none',
        email_verified_at: null,
        created_at: parseSqlDate(createdAt),
        updated_at: parseSqlDate(updatedAt),
      });
      return [{ insertId: id, affectedRows: 1 }];
    }

    if (sql.startsWith('INSERT INTO credentials')) {
      const [userId, passwordHash, updatedAt] = params;
      state.credentials.push({
        user_id: userId,
        password_hash: passwordHash,
        hash_algorithm: 'argon2id',
        password_updated_at: parseSqlDate(updatedAt),
      });
      return [{ affectedRows: 1 }];
    }

    if (sql.startsWith('INSERT INTO platform_role_grants')) {
      const [userId, grantedAt] = params;
      state.platformRoleGrants.push({
        user_id: userId,
        role_code: 'learner',
        status: 'active',
        granted_by_user_id: null,
        granted_at: parseSqlDate(grantedAt),
      });
      return [{ affectedRows: 1 }];
    }

    if (sql.startsWith('INSERT INTO user_onboarding_progress')) {
      return [{ affectedRows: 1 }];
    }

    if (sql.startsWith('INSERT INTO user_security_tokens')) {
      const purpose = sql.includes("'email_verification'") ? 'email_verification' : 'password_reset';
      const [userId, tokenHash, expiresAt, createdAt] = params;
      const id = state.nextIds.tokens++;
      state.userSecurityTokens.push({
        id,
        user_id: userId,
        token_purpose: purpose,
        token_hash: Buffer.from(tokenHash),
        expires_at: parseSqlDate(expiresAt),
        consumed_at: null,
        revoked_at: null,
        created_at: parseSqlDate(createdAt),
      });
      return [{ insertId: id, affectedRows: 1 }];
    }

    if (sql.startsWith('SELECT id FROM user_security_tokens WHERE user_id = ? AND token_purpose = \'email_verification\' ORDER BY id ASC FOR UPDATE')) {
      const [userId] = params;
      return [state.userSecurityTokens
        .filter((token) => token.user_id === userId && token.token_purpose === 'email_verification')
        .sort((a, b) => a.id - b.id)
        .map((token) => ({ id: token.id }))];
    }

    if (sql.startsWith("UPDATE user_security_tokens SET revoked_at = ?, updated_at = ? WHERE user_id = ? AND token_purpose = 'email_verification'")) {
      const [revokedAt, updatedAt, userId] = params;
      const nowDate = parseSqlDate(revokedAt);
      let count = 0;
      for (const token of state.userSecurityTokens) {
        if (
          token.user_id === userId &&
          token.token_purpose === 'email_verification' &&
          token.consumed_at === null &&
          token.revoked_at === null &&
          token.expires_at > nowDate
        ) {
          token.revoked_at = nowDate;
          token.updated_at = parseSqlDate(updatedAt);
          count += 1;
        }
      }
      return [{ affectedRows: count }];
    }

    if (sql.startsWith('INSERT INTO account_status_history')) {
      const id = state.nextIds.history++;
      state.accountStatusHistory.push({ id, params: [...params] });
      return [{ insertId: id, affectedRows: 1 }];
    }

    if (sql.startsWith('INSERT INTO audit_logs')) {
      const id = state.nextIds.audit++;
      state.auditLogs.push({ id, sql, params: [...params] });
      return [{ insertId: id, affectedRows: 1 }];
    }

    // Verify / Reset non-locking token pre-lookup
    if (sql === 'SELECT id, user_id FROM user_security_tokens WHERE token_hash = ? LIMIT 1') {
      const [tokenHash] = params;
      const hit = state.userSecurityTokens.find((t) => Buffer.compare(t.token_hash, Buffer.from(tokenHash)) === 0);
      return [hit ? [{ id: hit.id, user_id: hit.user_id }] : []];
    }

    if (sql === 'SELECT id, public_id, status FROM users WHERE id = ? LIMIT 1 FOR UPDATE') {
      const [userId] = params;
      const u = state.users.find((x) => x.id === userId);
      return [u ? [{ id: u.id, public_id: u.public_id, status: u.status }] : []];
    }

    if (sql.startsWith('SELECT id, user_id, token_purpose, expires_at, consumed_at, revoked_at FROM user_security_tokens WHERE id = ?')) {
      const [id] = params;
      const t = state.userSecurityTokens.find((x) => x.id === id);
      return [t ? [{ ...t }] : []];
    }

    if (sql === 'UPDATE user_security_tokens SET consumed_at = ?, updated_at = ? WHERE id = ?') {
      const [consumedAt, updatedAt, id] = params;
      const t = state.userSecurityTokens.find((x) => x.id === id);
      if (t) {
        t.consumed_at = parseSqlDate(consumedAt);
        t.updated_at = parseSqlDate(updatedAt);
      }
      return [{ affectedRows: t ? 1 : 0 }];
    }

    if (sql.startsWith("UPDATE users SET status = 'active', email_verified_at = ?")) {
      const [verifiedAt, updatedAt, id] = params;
      const u = state.users.find((x) => x.id === id);
      if (u) {
        u.status = 'active';
        u.email_verified_at = parseSqlDate(verifiedAt);
        u.updated_at = parseSqlDate(updatedAt);
      }
      return [{ affectedRows: u ? 1 : 0 }];
    }

    // Login candidate lookup
    if (sql.includes('FROM users u LEFT JOIN credentials c ON c.user_id = u.id WHERE u.email_normalized = ?')) {
      const [email] = params;
      const u = state.users.find((x) => x.email_normalized === email);
      if (!u) return [[]];
      const cred = state.credentials.find((c) => c.user_id === u.id);
      return [[{
        id: u.id,
        public_id: u.public_id,
        email_normalized: u.email_normalized,
        display_name: u.display_name,
        status: u.status,
        token_version: String(u.token_version),
        password_hash: cred?.password_hash || null,
      }]];
    }

    // Users lookups / locks
    if (sql.startsWith('SELECT id, public_id, email_normalized, display_name, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ?')) {
      const [id] = params;
      const u = state.users.find((x) => x.id === id);
      return [u ? [{ ...u, token_version: String(u.token_version) }] : []];
    }

    if (sql.startsWith('SELECT id, public_id, email_normalized, display_name, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE public_id = ?')) {
      const [publicId] = params;
      const u = state.users.find((x) => x.public_id === publicId);
      return [u ? [{ ...u, token_version: String(u.token_version) }] : []];
    }

    if (sql.startsWith('SELECT id, public_id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE public_id = ?')) {
      const [publicId] = params;
      const u = state.users.find((x) => x.public_id === publicId);
      return [u ? [{
        id: u.id,
        public_id: u.public_id,
        status: u.status,
        token_version: String(u.token_version),
      }] : []];
    }

    if (sql.startsWith('SELECT id, public_id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ?')) {
      const [id] = params;
      const u = state.users.find((x) => x.id === id);
      return [u ? [{
        id: u.id,
        public_id: u.public_id,
        status: u.status,
        token_version: String(u.token_version),
      }] : []];
    }

    if (sql === 'SELECT id, public_id FROM users WHERE id = ? LIMIT 1 FOR SHARE') {
      const [id] = params;
      const u = state.users.find((x) => x.id === id);
      return [u ? [{ id: u.id, public_id: u.public_id }] : []];
    }

    if (sql === 'SELECT id, public_id, status FROM users WHERE email_normalized = ? LIMIT 1 FOR UPDATE') {
      const [email] = params;
      const u = state.users.find((x) => x.email_normalized === email);
      return [u ? [{ id: u.id, public_id: u.public_id, status: u.status }] : []];
    }

    // Active contexts loading
    if (sql.startsWith('SELECT role_code FROM platform_role_grants')) {
      const [userId] = params;
      return [
        state.platformRoleGrants
          .filter((g) => g.user_id === userId && g.status === 'active')
          .sort((a, b) => a.role_code.localeCompare(b.role_code))
          .map((g) => ({ role_code: g.role_code })),
      ];
    }

    if (sql.includes('FROM org_memberships om INNER JOIN organizations o ON o.id = om.organization_id')) {
      const [userId] = params;
      const joined = [];
      for (const m of state.orgMemberships) {
        if (m.user_id !== userId || m.status !== 'active') continue;
        const o = state.organizations.find((org) => org.id === m.organization_id);
        if (!o || o.status !== 'approved') continue;
        const roles = state.membershipRoles.filter((r) => r.org_membership_id === m.id && r.status === 'active');
        if (roles.length === 0) {
          joined.push({
            organization_public_id: o.public_id,
            organization_slug: o.slug,
            organization_name: o.name,
            organization_status: o.status,
            permission_version: String(m.permission_version),
            role_code: null,
          });
        } else {
          for (const r of roles) {
            joined.push({
              organization_public_id: o.public_id,
              organization_slug: o.slug,
              organization_name: o.name,
              organization_status: o.status,
              permission_version: String(m.permission_version),
              role_code: r.role_code,
            });
          }
        }
      }
      return [joined];
    }

    // Auth sessions
    if (sql.startsWith('INSERT INTO auth_sessions')) {
      const [
        userId,
        tokenFamilyId,
        refreshTokenHash,
        tokenVersionSnapshot,
        userAgentSummary,
        ipPrefix,
        idleExpiresAt,
        absoluteExpiresAt,
        createdAt,
      ] = params;
      const id = state.nextIds.sessions++;
      state.authSessions.push({
        id,
        user_id: userId,
        token_family_id: tokenFamilyId,
        refresh_token_hash: Buffer.from(refreshTokenHash),
        token_version_snapshot: String(tokenVersionSnapshot),
        status: 'active',
        replaced_by_session_id: null,
        rotated_at: null,
        grace_hit_count: 0,
        user_agent_summary: userAgentSummary,
        ip_prefix: ipPrefix,
        idle_expires_at: parseSqlDate(idleExpiresAt),
        absolute_expires_at: parseSqlDate(absoluteExpiresAt),
        revoked_at: null,
        revoke_reason: null,
        created_at: parseSqlDate(createdAt),
      });
      return [{ insertId: id, affectedRows: 1 }];
    }

    if (sql.startsWith('SELECT id, status, CAST(token_version_snapshot AS CHAR) AS token_version_snapshot, idle_expires_at, absolute_expires_at FROM auth_sessions WHERE user_id = ? AND token_family_id = ?')) {
      const [userId, tokenFamilyId] = params;
      return [
        state.authSessions
          .filter((s) => s.user_id === userId && s.token_family_id === tokenFamilyId)
          .sort((a, b) => a.id - b.id)
          .map((s) => ({
            id: s.id,
            status: s.status,
            token_version_snapshot: String(s.token_version_snapshot),
            idle_expires_at: s.idle_expires_at,
            absolute_expires_at: s.absolute_expires_at,
          })),
      ];
    }

    if (sql === 'SELECT id, user_id, token_family_id FROM auth_sessions WHERE refresh_token_hash = ? LIMIT 1') {
      const [hash] = params;
      const s = state.authSessions.find((x) => Buffer.compare(x.refresh_token_hash, Buffer.from(hash)) === 0);
      return [s ? [{ id: s.id, user_id: s.user_id, token_family_id: s.token_family_id }] : []];
    }

    if (sql === 'SELECT id, user_id FROM auth_sessions WHERE refresh_token_hash = ? LIMIT 1') {
      const [hash] = params;
      const s = state.authSessions.find((x) => Buffer.compare(x.refresh_token_hash, Buffer.from(hash)) === 0);
      return [s ? [{ id: s.id, user_id: s.user_id }] : []];
    }

    if (sql.startsWith('SELECT id, user_id, token_family_id, CAST(token_version_snapshot AS CHAR) AS token_version_snapshot, status') && sql.includes('WHERE token_family_id = ? ORDER BY id ASC FOR UPDATE')) {
      const [familyId] = params;
      return [
        state.authSessions
          .filter((x) => x.token_family_id === familyId)
          .sort((a, b) => a.id - b.id)
          .map((s) => ({ ...s, token_version_snapshot: String(s.token_version_snapshot) })),
      ];
    }

    if (sql === 'SELECT id, status FROM auth_sessions WHERE token_family_id = ? ORDER BY id ASC FOR UPDATE') {
      const [familyId] = params;
      return [
        state.authSessions
          .filter((x) => x.token_family_id === familyId)
          .sort((a, b) => a.id - b.id)
          .map((x) => ({ id: x.id, status: x.status })),
      ];
    }

    if (sql.startsWith("UPDATE auth_sessions SET status = 'rotated', rotated_at = ?, replaced_by_session_id = ?, updated_at = ? WHERE id = ?")) {
      const [rotatedAt, successorId, updatedAt, id] = params;
      const s = state.authSessions.find((x) => x.id === id);
      if (s) {
        s.status = 'rotated';
        s.rotated_at = parseSqlDate(rotatedAt);
        s.replaced_by_session_id = successorId;
        s.updated_at = parseSqlDate(updatedAt);
      }
      return [{ affectedRows: s ? 1 : 0 }];
    }

    if (sql === 'UPDATE auth_sessions SET grace_hit_count = grace_hit_count + 1, updated_at = ? WHERE id = ?') {
      const [updatedAt, id] = params;
      const s = state.authSessions.find((x) => x.id === id);
      if (s) {
        s.grace_hit_count += 1;
        s.updated_at = parseSqlDate(updatedAt);
      }
      return [{ affectedRows: s ? 1 : 0 }];
    }

    if (sql.startsWith("UPDATE auth_sessions SET status = 'compromised_reused', revoked_at = ?, revoke_reason = 'TOKEN_REUSE_DETECTED', updated_at = ? WHERE id = ?")) {
      const [revokedAt, updatedAt, id] = params;
      const s = state.authSessions.find((x) => x.id === id);
      if (s) {
        s.status = 'compromised_reused';
        s.revoked_at = parseSqlDate(revokedAt);
        s.revoke_reason = 'TOKEN_REUSE_DETECTED';
        s.updated_at = parseSqlDate(updatedAt);
      }
      return [{ affectedRows: s ? 1 : 0 }];
    }

    if (sql.startsWith("UPDATE auth_sessions SET status = 'revoked', revoked_at = ?, revoke_reason = 'TOKEN_REUSE_DETECTED', updated_at = ? WHERE token_family_id = ? AND status = 'active'")) {
      const [revokedAt, updatedAt, familyId] = params;
      let count = 0;
      for (const s of state.authSessions) {
        if (s.token_family_id === familyId && s.status === 'active') {
          s.status = 'revoked';
          s.revoked_at = parseSqlDate(revokedAt);
          s.revoke_reason = 'TOKEN_REUSE_DETECTED';
          s.updated_at = parseSqlDate(updatedAt);
          count += 1;
        }
      }
      return [{ affectedRows: count }];
    }

    if (sql.startsWith("UPDATE auth_sessions SET status = 'revoked', revoked_at = ?, revoke_reason = 'USER_LOGOUT', updated_at = ? WHERE token_family_id = ? AND status = 'active'")) {
      const [revokedAt, updatedAt, familyId] = params;
      let count = 0;
      for (const s of state.authSessions) {
        if (s.token_family_id === familyId && s.status === 'active') {
          s.status = 'revoked';
          s.revoked_at = parseSqlDate(revokedAt);
          s.revoke_reason = 'USER_LOGOUT';
          s.updated_at = parseSqlDate(updatedAt);
          count += 1;
        }
      }
      return [{ affectedRows: count }];
    }

    if (sql.startsWith("UPDATE auth_sessions SET status = 'revoked', revoked_at = ?, revoke_reason =")) {
      const match = sql.match(/revoke_reason = '([A-Z_]+)'/);
      const reason = match ? match[1] : (sql.includes('revoke_reason = ?') ? params[1] : 'REVOKED');
      const [revokedAt] = params;
      const updatedAt = parseSqlDate(params[sql.includes('revoke_reason = ?') ? 2 : 1]);
      if (sql.includes('WHERE token_family_id = ?')) {
        const familyId = params.at(-1);
        if (sessionRevocationAffectedRowsOverride !== null) {
          return [{ affectedRows: sessionRevocationAffectedRowsOverride }];
        }
        let count = 0;
        for (const s of state.authSessions) {
          if (s.token_family_id === familyId && s.status === 'active') {
            s.status = 'revoked';
            s.revoked_at = parseSqlDate(revokedAt);
            s.revoke_reason = reason;
            s.updated_at = updatedAt;
            count += 1;
          }
        }
        return [{ affectedRows: count }];
      }
      if (sql.includes('WHERE id = ?')) {
        const id = params.at(-1);
        const s = state.authSessions.find((x) => x.id === id);
        if (s) {
          s.status = 'revoked';
          s.revoked_at = parseSqlDate(revokedAt);
          s.revoke_reason = reason;
          s.updated_at = updatedAt;
        }
        return [{ affectedRows: s ? 1 : 0 }];
      }
      const userId = params.at(-1);
      let count = 0;
      for (const s of state.authSessions) {
        if (s.user_id === userId && s.status === 'active') {
          s.status = 'revoked';
          s.revoked_at = parseSqlDate(revokedAt);
          s.revoke_reason = reason;
          s.updated_at = updatedAt;
          count += 1;
        }
      }
      return [{ affectedRows: count }];
    }

    if (
      sql === 'UPDATE users SET token_version = token_version + 1, updated_at = ? WHERE id = ?'
      || sql.startsWith("UPDATE users SET token_version = token_version + 1, status = 'active'")
    ) {
      const userId = params[params.length - 1];
      const updatedAt = params[params.length - 2];
      const u = state.users.find((x) => x.id === userId);
      if (u) {
        u.token_version = (BigInt(u.token_version) + 1n).toString(10);
        u.updated_at = parseSqlDate(updatedAt);
        if (sql.includes("status = 'active'")) {
          u.status = 'active';
          if (!u.email_verified_at) u.email_verified_at = parseSqlDate(params[0]);
        }
      }
      return [{ affectedRows: u ? 1 : 0 }];
    }

    if (sql === "SELECT id FROM user_security_tokens WHERE user_id = ? AND token_purpose = 'email_verification' AND consumed_at IS NULL AND revoked_at IS NULL ORDER BY id ASC FOR UPDATE") {
      return [state.userSecurityTokens.filter((t) => t.user_id === params[0] && t.token_purpose === 'email_verification' && !t.consumed_at && !t.revoked_at).map((t) => ({ id: t.id }))];
    }

    if (sql === "UPDATE user_security_tokens SET revoked_at = ?, updated_at = ? WHERE user_id = ? AND token_purpose = 'email_verification' AND consumed_at IS NULL AND revoked_at IS NULL") {
      const [revokedAt, updatedAt, userId] = params;
      let count = 0;
      for (const t of state.userSecurityTokens) {
        if (t.user_id === userId && t.token_purpose === 'email_verification' && !t.consumed_at && !t.revoked_at) {
          t.revoked_at = parseSqlDate(revokedAt);
          t.updated_at = parseSqlDate(updatedAt);
          count += 1;
        }
      }
      return [{ affectedRows: count }];
    }

    if (sql === "SELECT id FROM auth_sessions WHERE user_id = ? AND status = 'active' ORDER BY id ASC FOR UPDATE") {
      const [userId] = params;
      return [
        state.authSessions
          .filter((x) => x.user_id === userId && x.status === 'active')
          .sort((a, b) => a.id - b.id)
          .map((x) => ({ id: x.id })),
      ];
    }

    // Reset password queries
    if (sql.startsWith("SELECT id FROM user_security_tokens WHERE user_id = ? AND token_purpose = 'password_reset'")) {
      const [userId] = params;
      return [
        state.userSecurityTokens
          .filter((t) => t.user_id === userId && t.token_purpose === 'password_reset' && t.consumed_at === null && t.revoked_at === null)
          .sort((a, b) => a.id - b.id)
          .map((t) => ({ id: t.id })),
      ];
    }

    if (sql.startsWith("UPDATE user_security_tokens SET revoked_at = ?, updated_at = ? WHERE token_hash = ? AND token_purpose = 'password_reset'")) {
      const [revokedAt, updatedAt, tokenHash] = params;
      let count = 0;
      for (const t of state.userSecurityTokens) {
        if (
          Buffer.compare(t.token_hash, Buffer.from(tokenHash)) === 0 &&
          t.token_purpose === 'password_reset' &&
          t.consumed_at === null &&
          t.revoked_at === null
        ) {
          t.revoked_at = parseSqlDate(revokedAt);
          t.updated_at = parseSqlDate(updatedAt);
          count += 1;
        }
      }
      return [{ affectedRows: count }];
    }

    if (sql.startsWith("UPDATE user_security_tokens SET revoked_at = ?, updated_at = ? WHERE user_id = ? AND token_purpose = 'password_reset'")) {
      const [revokedAt, updatedAt, userId] = params;
      let count = 0;
      for (const t of state.userSecurityTokens) {
        if (t.user_id === userId && t.token_purpose === 'password_reset' && t.consumed_at === null && t.revoked_at === null) {
          t.revoked_at = parseSqlDate(revokedAt);
          t.updated_at = parseSqlDate(updatedAt);
          count += 1;
        }
      }
      return [{ affectedRows: count }];
    }

    if (sql.includes('FROM user_security_tokens ust INNER JOIN users u ON u.id = ust.user_id WHERE ust.token_hash = ?')) {
      const [tokenHash] = params;
      const t = state.userSecurityTokens.find((x) => Buffer.compare(x.token_hash, Buffer.from(tokenHash)) === 0);
      if (!t) return [[]];
      const u = state.users.find((x) => x.id === t.user_id);
      if (!u) return [[]];
      return [[{
        token_id: t.id,
        user_id: t.user_id,
        token_purpose: t.token_purpose,
        expires_at: t.expires_at,
        consumed_at: t.consumed_at,
        revoked_at: t.revoked_at,
        email_normalized: u.email_normalized,
        display_name: u.display_name,
        status: u.status,
      }]];
    }

    if (sql === 'SELECT hash_algorithm FROM credentials WHERE user_id = ? LIMIT 1') {
      const c = state.credentials.find((x) => x.user_id === params[0]);
      return [c ? [{ hash_algorithm: c.hash_algorithm }] : []];
    }

    if (sql === 'UPDATE credentials SET password_hash = ?, hash_algorithm = ?, password_updated_at = ?, updated_at = ? WHERE user_id = ?') {
      const [hash, algorithm, , , userId] = params;
      const c = state.credentials.find((x) => x.user_id === userId);
      if (c) Object.assign(c, { password_hash: hash, hash_algorithm: algorithm });
      return [{ affectedRows: c ? 1 : 0 }];
    }

    if (sql === 'SELECT user_id FROM credentials WHERE user_id = ? LIMIT 1 FOR UPDATE') {
      const [userId] = params;
      const c = state.credentials.find((x) => x.user_id === userId);
      return [c ? [{ user_id: c.user_id }] : []];
    }

    if (sql.startsWith("UPDATE credentials SET password_hash = ?, hash_algorithm = 'argon2id', password_updated_at = ?, updated_at = ? WHERE user_id = ?")) {
      const [hash, passwordUpdatedAt, updatedAt, userId] = params;
      const c = state.credentials.find((x) => x.user_id === userId);
      if (c) {
        c.password_hash = hash;
        c.hash_algorithm = 'argon2id';
        c.password_updated_at = parseSqlDate(passwordUpdatedAt);
        c.updated_at = parseSqlDate(updatedAt);
      }
      return [{ affectedRows: c ? 1 : 0 }];
    }

    throw new Error(`Unhandled SQL in stateful mock DB: ${sql}`);
  }

  return {
    state,
    lockTrace,
    async withConnection(workFn) {
      return workFn({
        execute: (sql, params) => executeSql(sql, params, { inTransaction: false }),
      });
    },
    async withTransaction(workFn) {
      let releaseTransaction = null;
      if (serializeTransactions) {
        const predecessor = transactionTail;
        transactionTail = new Promise((resolve) => { releaseTransaction = resolve; });
        await predecessor;
      }
      txCounter += 1;
      const txId = txCounter;
      const snapshot = cloneState(state);
      try {
        return await workFn({
          execute: (sql, params) => executeSql(sql, params, { inTransaction: true, txId }),
        });
      } catch (err) {
        restoreState(snapshot);
        throw err;
      } finally {
        releaseTransaction?.();
      }
    },
  };
}

async function startTestHttpServer({
  configOverrides = {},
  nowFn = () => new Date(),
  dbOptions = {},
  mailerMode = 'console_mock',
  mailerOverride = null,
  loggerOverride = null,
  rateLimitOverrides = {},
  maxRateLimitEntries = DEFAULT_RATE_LIMIT_MAX_ENTRIES,
  extraMount = null,
} = {}) {
  const config = parseEnv(buildValidConfigEnv(configOverrides), { now: nowFn });
  const logger = loggerOverride || createSpyLogger();
  const mailer = mailerOverride || createSpyMailer(mailerMode, logger);
  const dbGateway = createStatefulAuthMockDb(dbOptions);
  const auditWriter = createAuditWriter();
  const authRepository = createAuthRepository({ dbGateway, auditWriter, logger });
  const jwtService = createJwtService({
    issuer: config.JWT_ISSUER,
    audience: config.JWT_AUDIENCE,
    ttlSeconds: config.ACCESS_JWT_TTL_SECONDS,
    clockToleranceSeconds: config.JWT_CLOCK_TOLERANCE_SECONDS,
    currentKeyId: config.JWT_KEY_ID,
    currentSigningKeyBase64Url: config.JWT_SIGNING_SECRET,
    previousKeyId: config.JWT_PREVIOUS_KEY_ID,
    previousSigningKeyBase64Url: config.JWT_PREVIOUS_SIGNING_SECRET,
    previousKeyValidUntilEpochMs: config.JWT_PREVIOUS_KEY_VALID_UNTIL_MS,
    previousKeyValidUntilUtc: config.JWT_PREVIOUS_KEY_VALID_UNTIL,
    now: nowFn,
  });
  const authService = createAuthService({ config, authRepository, jwtService, mailer, logger, now: nowFn });
  const authenticateMiddleware = createAuthenticateMiddleware({ jwtService, authRepository, now: nowFn });
  const rateLimiters = createAuthRateLimiters({
    limitsOverride: rateLimitOverrides,
    maxEntries: maxRateLimitEntries,
    now: nowFn,
  });

  const app = createFoundationApp({
    config,
    logger,
    registerRoutes(apiApp) {
      apiApp.use(
        '/api/v1/auth',
        createAuthRouter({ config, authService, authenticateMiddleware, rateLimiters, now: nowFn }),
      );
      apiApp.use(
        '/api/v1/me',
        createMeContextsRouter({ authService, authenticateMiddleware, rateLimiters, now: nowFn }),
      );
      if (typeof extraMount === 'function') {
        extraMount(apiApp, { authenticateMiddleware, authService, rateLimiters });
      }
    },
  });

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  return {
    baseUrl,
    config,
    logger,
    mailer,
    dbGateway,
    authRepository,
    jwtService,
    authService,
    rateLimiters,
    async close() {
      await rateLimiters.shutdown();
      await new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    },
  };
}

function extractSetCookieRawValues(response) {
  if (typeof response.headers.getSetCookie === 'function') {
    return response.headers.getSetCookie();
  }
  const single = response.headers.get('set-cookie');
  return single ? [single] : [];
}

function extractNamedCookiePair(setCookieList, cookieName) {
  for (const header of setCookieList) {
    const firstPart = header.split(';')[0];
    const eq = firstPart.indexOf('=');
    if (eq > 0 && firstPart.slice(0, eq).trim() === cookieName) {
      return {
        rawHeader: header,
        name: cookieName,
        value: firstPart.slice(eq + 1).trim(),
      };
    }
  }
  return null;
}

// ============================================================================
// GROUP A: PURE UNIT TESTS
// ============================================================================

test('[PURE UNIT] env.js enforces 32-byte Base64URL JWT keys, paired previous keys, TTL bounds & COOKIE_SECURE policy', () => {
  const valid = parseEnv(buildValidConfigEnv());
  assert.equal(valid.JWT_ISSUER, 'learnloop-api');
  assert.equal(valid.JWT_AUDIENCE, 'learnloop-api-v1');
  assert.equal(valid.ACCESS_JWT_TTL_SECONDS, 900);
  assert.equal(valid.JWT_CLOCK_TOLERANCE_SECONDS, 15);
  assert.equal(valid.JWT_KEY_ID, 'k1');
  assert.equal(valid.COOKIE_SECURE, false);

  // Non-Base64URL or wrong byte length rejected
  assert.throws(
    () => parseEnv(buildValidConfigEnv({ JWT_SIGNING_SECRET: '0123456789abcdef0123456789abcdef' })),
    /JWT_SIGNING_SECRET/i,
  );
  assert.throws(
    () => parseEnv(buildValidConfigEnv({ JWT_SIGNING_SECRET: `${KEY_K1.slice(0, 42)}=` })),
    /JWT_SIGNING_SECRET/i,
  );

  // Unpaired previous key or duplicate kid rejected
  assert.throws(
    () => parseEnv(buildValidConfigEnv({ JWT_PREVIOUS_KEY_ID: 'k0' })),
    /JWT_PREVIOUS_KEY_ID|JWT_PREVIOUS_SIGNING_SECRET/i,
  );
  assert.throws(
    () =>
      parseEnv(
        buildValidConfigEnv({
          JWT_PREVIOUS_KEY_ID: 'k1',
          JWT_PREVIOUS_SIGNING_SECRET: KEY_K2,
        }),
      ),
    /JWT_PREVIOUS_KEY_ID/i,
  );

  // COOKIE_SECURE in staging/production defaults true and rejects false
  const prodConfig = parseEnv(
    buildValidConfigEnv({
      NODE_ENV: 'production',
      APP_ENV: 'production',
      CORS_ALLOWED_ORIGINS: 'https://learnloop.example.com',
      MAIL_TRANSPORT_MODE: 'smtp',
      SMTP_HOST: 'smtp.example.com', MAIL_FROM_ADDRESS: 'no-reply@example.com', PUBLIC_APP_URL: 'https://app.example.com',
      AI_PROVIDER_MODE: 'disabled',
    }),
  );
  assert.equal(prodConfig.COOKIE_SECURE, true);

  assert.throws(
    () =>
      parseEnv(
        buildValidConfigEnv({
          NODE_ENV: 'production',
          APP_ENV: 'staging',
          CORS_ALLOWED_ORIGINS: 'https://staging.example.com',
          COOKIE_SECURE: 'false',
        }),
      ),
    /COOKIE_SECURE/i,
  );

  // TTL > 900 rejected
  assert.throws(
    () => parseEnv(buildValidConfigEnv({ ACCESS_JWT_TTL_SECONDS: '901' })),
    /ACCESS_JWT_TTL_SECONDS/i,
  );
});

test('[PURE UNIT] jwt.service issues & verifies HS256 JWT (no nbf, kid required, bounded rotation, uint64 tv precision)', async () => {
  let currentEpochMs = Date.parse('2026-12-15T12:00:00.000Z');
  const now = () => new Date(currentEpochMs);

  const generated = generateBase64UrlSigningKey32();
  assert.equal(decodeBase64UrlSigningKey32(generated).byteLength, 32);

  const jwtService = createJwtService({
    currentKeyId: 'k2',
    currentSigningKeyBase64Url: KEY_K2,
    previousKeyId: 'k1',
    previousSigningKeyBase64Url: KEY_K1,
    ttlSeconds: 900,
    clockToleranceSeconds: 15,
    previousKeyValidUntilEpochMs: currentEpochMs + 915 * 1000,
    now,
  });

  // BigInt uint64 exceeding Number.MAX_SAFE_INTEGER (9007199254740991)
  const hugeUint64 = '18446744073709551615';
  assert.equal(normalizeTokenVersionDecimal(18446744073709551615n), hugeUint64);

  const issued = await jwtService.issueAccessToken({
    userPublicId: 'usr-pub-1',
    tokenFamilyId: 'fam-1',
    tokenVersion: hugeUint64,
  });

  const [rawHeader, rawPayload] = issued.accessToken.split('.');
  const header = JSON.parse(Buffer.from(rawHeader, 'base64url').toString('utf8'));
  const payload = JSON.parse(Buffer.from(rawPayload, 'base64url').toString('utf8'));

  assert.equal(header.alg, 'HS256');
  assert.equal(header.kid, 'k2');
  assert.equal(payload.iss, 'learnloop-api');
  assert.equal(payload.aud, 'learnloop-api-v1');
  assert.equal(payload.sub, 'usr-pub-1');
  assert.equal(payload.fid, 'fam-1');
  assert.equal(payload.tv, hugeUint64);
  assert.equal(typeof payload.jti, 'string');
  assert.equal(payload.nbf, undefined);
  assert.equal(payload.roles, undefined);
  assert.equal(payload.userId, undefined);
  assert.equal(payload.exp - payload.iat, 900);

  const verified = await jwtService.verifyAccessToken(issued.accessToken);
  assert.equal(verified.tv, hugeUint64);
  assert.equal(verified.kid, 'k2');

  // Clock tolerance: at +914s (within 900s + 15s) accepted; at +916s rejected TOKEN_EXPIRED
  currentEpochMs += 914 * 1000;
  await jwtService.verifyAccessToken(issued.accessToken);

  currentEpochMs += 2 * 1000; // +916s
  await assert.rejects(
    () => jwtService.verifyAccessToken(issued.accessToken),
    (err) => err.statusCode === 401 && err.code === 'TOKEN_EXPIRED',
  );

  // Rejects missing kid, unknown kid, and non-HS256 algorithms
  currentEpochMs = Date.parse('2026-12-15T12:00:00.000Z');
  const k1Bytes = decodeBase64UrlSigningKey32(KEY_K1);
  const missingKidJwt = await new SignJWT({ fid: 'fam-1', tv: '1' })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuer('learnloop-api')
    .setAudience('learnloop-api-v1')
    .setSubject('usr-pub-1')
    .setJti(randomUUID())
    .setIssuedAt(Math.floor(currentEpochMs / 1000))
    .setExpirationTime(Math.floor(currentEpochMs / 1000) + 900)
    .sign(k1Bytes);

  await assert.rejects(
    () => jwtService.verifyAccessToken(missingKidJwt),
    (err) => err.statusCode === 401 && err.code === 'UNAUTHORIZED',
  );

  const unknownKidJwt = await new SignJWT({ fid: 'fam-1', tv: '1' })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT', kid: 'k999' })
    .setIssuer('learnloop-api')
    .setAudience('learnloop-api-v1')
    .setSubject('usr-pub-1')
    .setJti(randomUUID())
    .setIssuedAt(Math.floor(currentEpochMs / 1000))
    .setExpirationTime(Math.floor(currentEpochMs / 1000) + 900)
    .sign(k1Bytes);

  await assert.rejects(
    () => jwtService.verifyAccessToken(unknownKidJwt),
    (err) => err.statusCode === 401 && err.code === 'UNAUTHORIZED',
  );

  // Previous key k1 allowed inside bounded window, expires cleanly with TOKEN_EXPIRED BEFORE validUntilMs,
  // and rejects uniformly with 401 UNAUTHORIZED AFTER k1 validUntilMs deadline
  const prevService = createJwtService({
    currentKeyId: 'k1',
    currentSigningKeyBase64Url: KEY_K1,
    ttlSeconds: 900,
    now,
  });
  const k1Token = (await prevService.issueAccessToken({
    userPublicId: 'usr-pub-1',
    tokenFamilyId: 'fam-1',
    tokenVersion: '1',
  })).accessToken;

  const prevShortService = createJwtService({
    currentKeyId: 'k1',
    currentSigningKeyBase64Url: KEY_K1,
    ttlSeconds: 60,
    now,
  });
  const k1ShortToken = (await prevShortService.issueAccessToken({
    userPublicId: 'usr-pub-1',
    tokenFamilyId: 'fam-1',
    tokenVersion: '1',
  })).accessToken;

  const verifiedK1 = await jwtService.verifyAccessToken(k1Token);
  assert.equal(verifiedK1.kid, 'k1');

  // At +80s: k1ShortToken (ttl=60s + 15s tolerance = 75s) is expired, while k1 is STILL inside +915s validUntilMs
  currentEpochMs += 80 * 1000;
  await assert.rejects(
    () => jwtService.verifyAccessToken(k1ShortToken),
    (err) => err.statusCode === 401 && err.code === 'TOKEN_EXPIRED' && err.message === 'Access token has expired',
  );
  assert.equal((await jwtService.verifyAccessToken(k1Token)).kid, 'k1');

  // At +916s total: k1 is now RETIRED (> +915s deadline), so even validly signed expired k1 tokens return UNAUTHORIZED
  currentEpochMs += 836 * 1000;
  await assert.rejects(
    () => jwtService.verifyAccessToken(k1Token),
    (err) => err.statusCode === 401 && err.code === 'UNAUTHORIZED' && err.message === 'Invalid access token',
  );
  await assert.rejects(
    () => jwtService.verifyAccessToken(k1ShortToken),
    (err) => err.statusCode === 401 && err.code === 'UNAUTHORIZED' && err.message === 'Invalid access token',
  );
});

test('[PURE UNIT] refresh-cookie enforces opaque Base64URL, SHA-256 32-byte digest, host-only flags & Safe uint64 version policy', () => {
  const opaque = generateOpaqueRefreshToken();
  assert.equal(Buffer.from(opaque, 'base64url').length, 32);

  const digest = hashOpaqueTokenSha256(opaque);
  assert.equal(Buffer.isBuffer(digest), true);
  assert.equal(digest.length, 32);
  assert.equal(Buffer.compare(digest, createHash('sha256').update(opaque, 'utf8').digest()), 0);

  assert.equal(REFRESH_COOKIE_NAME, 'learnloop_refresh');
  assert.equal(REFRESH_COOKIE_PATH, '/api/v1/auth');

  const devOpts = buildRefreshCookieOptions({ secure: false, maxAgeMs: 604800000 });
  assert.equal(devOpts.httpOnly, true);
  assert.equal(devOpts.secure, false);
  assert.equal(devOpts.sameSite, 'lax');
  assert.equal(devOpts.path, '/api/v1/auth');
  assert.equal('domain' in devOpts, false);

  const prodOpts = buildRefreshCookieOptions({ secure: true, maxAgeMs: 604800000 });
  assert.equal(prodOpts.secure, true);
  assert.equal('domain' in prodOpts, false);

  // Guard lossy JS float corruption around 2^53 - 1 in both jwt.service & permission-policy
  assert.throws(
    () =>
      evaluateAuthorization({
        user: { id: 1, status: 'active', tokenVersion: '18446744073709551615' },
        expectedTokenVersion: '18446744073709551614',
      }),
    (err) => err.statusCode === 401 && err.code === 'TOKEN_VERSION_STALE',
  );
  assert.doesNotThrow(() =>
    evaluateAuthorization({
      user: { id: 1, status: 'active', tokenVersion: '18446744073709551615' },
      expectedTokenVersion: 18446744073709551615n,
    }),
  );
});

test('[PURE UNIT] security-headers (helmet@9.0.0) sets CSP/XFO/nosniff without HSTS in dev and enables HSTS in prod, with 0 CORS headers', () => {
  const makeMockRes = () => {
    const headers = new Map();
    return {
      headers,
      setHeader(k, v) {
        headers.set(k.toLowerCase(), String(v));
      },
      getHeader(k) {
        return headers.get(k.toLowerCase());
      },
      removeHeader(k) {
        headers.delete(k.toLowerCase());
      },
    };
  };

  const devMiddleware = createSecurityHeadersMiddleware({ appEnv: 'development' });
  const devRes = makeMockRes();
  devMiddleware({ headers: {} }, devRes, () => {});
  assert.match(devRes.getHeader('content-security-policy'), /default-src 'self'/);
  assert.match(devRes.getHeader('content-security-policy'), /object-src 'none'/);
  assert.match(devRes.getHeader('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal(devRes.getHeader('x-content-type-options'), 'nosniff');
  assert.equal(devRes.getHeader('x-frame-options'), 'DENY');
  assert.equal(devRes.getHeader('strict-transport-security'), undefined);
  assert.equal(devRes.getHeader('access-control-allow-origin'), undefined);

  const prodMiddleware = createSecurityHeadersMiddleware({ appEnv: 'production' });
  const prodRes = makeMockRes();
  prodMiddleware({ headers: {} }, prodRes, () => {});
  assert.match(prodRes.getHeader('strict-transport-security'), /max-age=31536000/);
  assert.equal(prodRes.getHeader('access-control-allow-origin'), undefined);
});

// ============================================================================
// GROUP B: IN-MEMORY MOCK AUTHENTICATE MIDDLEWARE TESTS
// ============================================================================

test('[IN-MEMORY MOCK] authenticateAccessRequest checks live DB status, uint64 token_version & family state on every request', async () => {
  const nowMs = Date.parse('2026-12-15T12:00:00.000Z');
  const now = () => new Date(nowMs);
  const jwtService = createJwtService({
    currentKeyId: 'k1',
    currentSigningKeyBase64Url: KEY_K1,
    now,
  });

  const baseLiveState = {
    user: {
      id: 42,
      publicId: 'usr-live-42',
      status: 'active',
      tokenVersion: '18446744073709551614',
    },
    family: {
      tokenFamilyId: 'fam-live-1',
      hasCompromisedOrRevokedRow: false,
      activeSession: {
        id: 7,
        status: 'active',
        tokenVersionSnapshot: '18446744073709551614',
        idleExpiresAt: new Date(nowMs + 3600_000),
        absoluteExpiresAt: new Date(nowMs + 7200_000),
      },
    },
  };

  let mockState = structuredClone(baseLiveState);
  const mockAuthRepository = {
    async findLiveAuthContextByPublicIdAndFamily() {
      return mockState;
    },
  };

  const issued = await jwtService.issueAccessToken({
    userPublicId: 'usr-live-42',
    tokenFamilyId: 'fam-live-1',
    tokenVersion: '18446744073709551614',
  });

  const ok = await authenticateAccessRequest({
    authorizationHeader: `Bearer ${issued.accessToken}`,
    jwtService,
    authRepository: mockAuthRepository,
    now,
  });
  assert.equal(ok.userPublicId, 'usr-live-42');
  assert.equal(ok.tokenVersion, '18446744073709551614');
  assert.equal(extractBearerToken('Token abc'), null);

  // Near-float BIGINT increment caught accurately without Number(...) truncation!
  mockState.user.tokenVersion = '18446744073709551615';
  await assert.rejects(
    () =>
      authenticateAccessRequest({
        authorizationHeader: `Bearer ${issued.accessToken}`,
        jwtService,
        authRepository: mockAuthRepository,
        now,
      }),
    (err) => err.statusCode === 401 && err.code === 'TOKEN_VERSION_STALE',
  );

  // Account suspended
  mockState = structuredClone(baseLiveState);
  mockState.user.status = 'suspended';
  await assert.rejects(
    () =>
      authenticateAccessRequest({
        authorizationHeader: `Bearer ${issued.accessToken}`,
        jwtService,
        authRepository: mockAuthRepository,
        now,
      }),
    (err) => err.statusCode === 403 && err.code === 'ACCOUNT_SUSPENDED',
  );

  // Family revoked
  mockState = structuredClone(baseLiveState);
  mockState.family.activeSession = null;
  mockState.family.hasCompromisedOrRevokedRow = true;
  await assert.rejects(
    () =>
      authenticateAccessRequest({
        authorizationHeader: `Bearer ${issued.accessToken}`,
        jwtService,
        authRepository: mockAuthRepository,
        now,
      }),
    (err) => err.statusCode === 401 && err.code === 'SESSION_REVOKED',
  );

  // Idle expired
  mockState = structuredClone(baseLiveState);
  mockState.family.activeSession.idleExpiresAt = new Date(nowMs - 1);
  await assert.rejects(
    () =>
      authenticateAccessRequest({
        authorizationHeader: `Bearer ${issued.accessToken}`,
        jwtService,
        authRepository: mockAuthRepository,
        now,
      }),
    (err) => err.statusCode === 401 && err.code === 'SESSION_EXPIRED',
  );
});

// ============================================================================
// GROUP C: IN-MEMORY MOCK FULL SESSION LIFECYCLE, LOCK ORDER & HTTP ROUTES
// ============================================================================

async function registerVerifyAndLogin(ctx, { email = 'learner@example.com', displayName = 'Learner One', password = VALID_TEST_PASSWORD } = {}) {
  const regRes = await fetch(`${ctx.baseUrl}/api/v1/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password, displayName }),
  });
  assert.equal(regRes.status, 201);

  const user = ctx.dbGateway.state.users.find((u) => u.email_normalized === email.toLowerCase());
  assert.ok(user);

  // Retrieve real verification token emitted to in-memory Mailer delivery sink (no mock DB hash rewrite!)
  const rawVerifyToken = ctx.mailer.consumeLatestTokenForEmailForTest(email, 'email_verification');
  assert.ok(rawVerifyToken);
  assert.equal(
    Buffer.compare(
      ctx.dbGateway.state.userSecurityTokens.find((t) => t.user_id === user.id && t.token_purpose === 'email_verification').token_hash,
      hashOpaqueTokenSha256(rawVerifyToken),
    ),
    0,
  );

  const verifyRes = await fetch(`${ctx.baseUrl}/api/v1/auth/verify-email`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token: rawVerifyToken }),
  });
  assert.equal(verifyRes.status, 200);

  const loginRes = await fetch(`${ctx.baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: ALLOWED_ORIGIN,
      'x-csrf-protection': '1',
    },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(loginRes.status, 200);
  const loginBody = await loginRes.json();
  const cookiePair = extractNamedCookiePair(extractSetCookieRawValues(loginRes), REFRESH_COOKIE_NAME);
  assert.ok(cookiePair?.value);
  return {
    userId: user.id,
    userPublicId: user.public_id,
    accessToken: loginBody.data.accessToken,
    refreshCookie: cookiePair,
    loginBody,
  };
}

test('[IN-MEMORY MOCK] REF-01 & REF-02: Login -> Protected /me/contexts -> Atomic T0->T1 Rotation (INSERT before UPDATE, users locked first) & Grace Window <=2s (<2 hits -> 409 Retry-After: 1, zero Set-Cookie)', async (t) => {
  let currentEpochMs = Date.parse('2026-12-15T12:00:00.000Z');
  const ctx = await startTestHttpServer({ nowFn: () => new Date(currentEpochMs) });
  t.after(() => ctx.close());

  const session = await registerVerifyAndLogin(ctx);

  // Confirm DB stored SHA-256 BINARY(32) digest and NOT raw opaque cookie value
  const dbSession0 = ctx.dbGateway.state.authSessions[0];
  assert.equal(Buffer.compare(dbSession0.refresh_token_hash, hashOpaqueTokenSha256(session.refreshCookie.value)), 0);
  assert.match(session.refreshCookie.rawHeader, /HttpOnly/i);
  assert.match(session.refreshCookie.rawHeader, /Path=\/api\/v1\/auth/i);
  assert.match(session.refreshCookie.rawHeader, /SameSite=Lax/i);
  assert.doesNotMatch(session.refreshCookie.rawHeader, /Domain=/i);

  // Auth-Bearer-01: GET /api/v1/me/contexts without Origin header succeeds for Bearer RAM clients
  const meRes = await fetch(`${ctx.baseUrl}/api/v1/me/contexts`, {
    headers: { authorization: `Bearer ${session.accessToken}` },
  });
  assert.equal(meRes.status, 200);
  const meBody = await meRes.json();
  // The legacy 'learner' grant is not a role and is no longer reported.
  assert.deepEqual(meBody.data.platformRoles, []);

  // Normal refresh T0 -> T1
  ctx.dbGateway.lockTrace.length = 0;
  currentEpochMs += 5_000;
  const ref1Res = await fetch(`${ctx.baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: {
      origin: ALLOWED_ORIGIN,
      'x-csrf-protection': '1',
      cookie: `${REFRESH_COOKIE_NAME}=${session.refreshCookie.value}`,
    },
  });
  assert.equal(ref1Res.status, 200);
  const ref1Body = await ref1Res.json();
  const cookieT1 = extractNamedCookiePair(extractSetCookieRawValues(ref1Res), REFRESH_COOKIE_NAME);
  assert.ok(cookieT1?.value);
  assert.notEqual(cookieT1.value, session.refreshCookie.value);
  assert.ok(ref1Body.data.accessToken);

  // Verify TX lock order: non-locking pre-read -> users FOR SHARE -> single family ORDER BY id ASC FOR UPDATE
  const lockEvents = ctx.dbGateway.lockTrace.filter((e) => e.lockMode !== 'NONE');
  const firstUsersIdx = lockEvents.findIndex((e) => e.table === 'users' && e.lockMode === 'FOR_SHARE');
  const firstSessionLockIdx = lockEvents.findIndex((e) => e.table === 'auth_sessions' && e.lockMode === 'FOR_UPDATE');
  const sessionLockCount = lockEvents.filter((e) => e.table === 'auth_sessions' && e.lockMode === 'FOR_UPDATE').length;
  assert.ok(firstUsersIdx >= 0 && firstSessionLockIdx > firstUsersIdx);
  assert.equal(sessionLockCount, 1);
  assert.match(lockEvents[firstSessionLockIdx].sql, /WHERE token_family_id = \? ORDER BY id ASC FOR UPDATE/);

  // Verify T1 INSERT occurred BEFORE T0 UPDATE rotated
  const insertT1Idx = ctx.dbGateway.lockTrace.findIndex((e) => e.sql.startsWith('INSERT INTO auth_sessions'));
  const updateT0Idx = ctx.dbGateway.lockTrace.findIndex((e) => e.sql.startsWith("UPDATE auth_sessions SET status = 'rotated'"));
  assert.ok(insertT1Idx >= 0 && updateT0Idx > insertT1Idx);

  // Concurrent T0 hits within <= 2s and grace_hit_count < 2
  currentEpochMs += 500;
  const graceHit1 = await fetch(`${ctx.baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: {
      origin: ALLOWED_ORIGIN,
      'x-csrf-protection': '1',
      cookie: `${REFRESH_COOKIE_NAME}=${session.refreshCookie.value}`,
    },
  });
  assert.equal(graceHit1.status, 409);
  assert.equal(graceHit1.headers.get('retry-after'), '1');
  assert.equal(extractSetCookieRawValues(graceHit1).length, 0);
  const graceBody1 = await graceHit1.json();
  assert.equal(graceBody1.error.code, 'CONCURRENT_REFRESH_RETRY');

  currentEpochMs += 500; // total +1000ms <= 2000ms, grace_hit_count = 1 < 2
  const graceHit2 = await fetch(`${ctx.baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: {
      origin: ALLOWED_ORIGIN,
      'x-csrf-protection': '1',
      cookie: `${REFRESH_COOKIE_NAME}=${session.refreshCookie.value}`,
    },
  });
  assert.equal(graceHit2.status, 409);
  assert.equal(graceHit2.headers.get('retry-after'), '1');
  assert.equal(extractSetCookieRawValues(graceHit2).length, 0);

  // Family still healthy -> Tab 1 holding T1 continues rotating T1 -> T2
  currentEpochMs += 500;
  const refT1Res = await fetch(`${ctx.baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: {
      origin: ALLOWED_ORIGIN,
      'x-csrf-protection': '1',
      cookie: `${REFRESH_COOKIE_NAME}=${cookieT1.value}`,
    },
  });
  assert.equal(refT1Res.status, 200);
});

test('[IN-MEMORY MOCK] a refresh already on its way when another one rotates the cookie is asked to retry, not treated as theft', async (t) => {
  let currentEpochMs = Date.parse('2026-12-15T12:00:00.000Z');
  const ctx = await startTestHttpServer({ nowFn: () => new Date(currentEpochMs) });
  t.after(() => ctx.close());
  const session = await registerVerifyAndLogin(ctx);
  const refresh = (value) => fetch(`${ctx.baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1', cookie: `${REFRESH_COOKIE_NAME}=${value}` },
  });
  currentEpochMs += 5_000;
  const winner = await refresh(session.refreshCookie.value);
  assert.equal(winner.status, 200);
  const next = extractNamedCookiePair(extractSetCookieRawValues(winner), REFRESH_COOKIE_NAME).value;

  // The loser read its clock before it waited for the lock: earlier than the rotation it now sees.
  currentEpochMs -= 40;
  const loser = await refresh(session.refreshCookie.value);
  assert.equal(loser.status, 409);
  assert.equal((await loser.json()).error.code, 'CONCURRENT_REFRESH_RETRY');
  currentEpochMs += 100;
  assert.equal((await refresh(next)).status, 200);

  // A difference far larger than the window is not two tabs racing: still refused.
  currentEpochMs -= 60_000;
  const stale = await refresh(session.refreshCookie.value);
  assert.equal(stale.status, 401);
  assert.equal((await stale.json()).error.code, 'TOKEN_REUSE_DETECTED');
});

test('[IN-MEMORY MOCK] REF-03 & REF-04: Ancestor replay within <=2s, 3rd+ grace hit & >2s expired grace revoke entire family (401 TOKEN_REUSE_DETECTED + audit)', async (t) => {
  let currentEpochMs = Date.parse('2026-12-15T12:00:00.000Z');
  const ctx = await startTestHttpServer({ nowFn: () => new Date(currentEpochMs) });
  t.after(() => ctx.close());

  const s = await registerVerifyAndLogin(ctx);

  // Rotate T0 -> T1
  currentEpochMs += 1000;
  const r1 = await fetch(`${ctx.baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1', cookie: `${REFRESH_COOKIE_NAME}=${s.refreshCookie.value}` },
  });
  assert.equal(r1.status, 200);
  const t1 = extractNamedCookiePair(extractSetCookieRawValues(r1), REFRESH_COOKIE_NAME).value;

  // Immediately rotate T1 -> T2 (+100ms), then replay ancestor T0 within 200ms -> REF-03 immediate kill!
  currentEpochMs += 100;
  const r2 = await fetch(`${ctx.baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1', cookie: `${REFRESH_COOKIE_NAME}=${t1}` },
  });
  assert.equal(r2.status, 200);
  const t2 = extractNamedCookiePair(extractSetCookieRawValues(r2), REFRESH_COOKIE_NAME).value;

  currentEpochMs += 100;
  const ancestorReplay = await fetch(`${ctx.baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1', cookie: `${REFRESH_COOKIE_NAME}=${s.refreshCookie.value}` },
  });
  assert.equal(ancestorReplay.status, 401);
  assert.equal((await ancestorReplay.json()).error.code, 'TOKEN_REUSE_DETECTED');
  assert.match(extractSetCookieRawValues(ancestorReplay).join(';'), /learnloop_refresh=;/i);

  // T2 revoked and audit recorded; Bearer JWT for killed family also blocked on /me/contexts
  const t2AfterKill = await fetch(`${ctx.baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1', cookie: `${REFRESH_COOKIE_NAME}=${t2}` },
  });
  assert.equal(t2AfterKill.status, 401);

  const meAfterKill = await fetch(`${ctx.baseUrl}/api/v1/me/contexts`, {
    headers: { authorization: `Bearer ${s.accessToken}` },
  });
  assert.equal(meAfterKill.status, 401);
  assert.equal((await meAfterKill.json()).error.code, 'SESSION_REVOKED');

  // Login fresh family for REF-04: 3rd grace hit kills family
  const s2 = await registerVerifyAndLogin(ctx, { email: 'grace3@example.com' });
  const gRot = await fetch(`${ctx.baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1', cookie: `${REFRESH_COOKIE_NAME}=${s2.refreshCookie.value}` },
  });
  assert.equal(gRot.status, 200);

  for (let i = 0; i < 2; i += 1) {
    currentEpochMs += 200;
    const hit = await fetch(`${ctx.baseUrl}/api/v1/auth/refresh`, {
      method: 'POST',
      headers: { origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1', cookie: `${REFRESH_COOKIE_NAME}=${s2.refreshCookie.value}` },
    });
    assert.equal(hit.status, 409);
  }
  currentEpochMs += 200; // 3rd hit (grace_hit_count === 2) -> kill
  const hit3 = await fetch(`${ctx.baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1', cookie: `${REFRESH_COOKIE_NAME}=${s2.refreshCookie.value}` },
  });
  assert.equal(hit3.status, 401);
  assert.equal((await hit3.json()).error.code, 'TOKEN_REUSE_DETECTED');

  // Lost response: > 2000ms replay kills family fail-closed
  const s3 = await registerVerifyAndLogin(ctx, { email: 'lostresp@example.com' });
  const lRot = await fetch(`${ctx.baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1', cookie: `${REFRESH_COOKIE_NAME}=${s3.refreshCookie.value}` },
  });
  assert.equal(lRot.status, 200);
  currentEpochMs += 2001;
  const lostReplay = await fetch(`${ctx.baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1', cookie: `${REFRESH_COOKIE_NAME}=${s3.refreshCookie.value}` },
  });
  assert.equal(lostReplay.status, 401);
  assert.equal((await lostReplay.json()).error.code, 'TOKEN_REUSE_DETECTED');
});

test('[IN-MEMORY MOCK] REF-07, REF-08, REF-05 Logout (Opt A) & Dual-Credential Logout-All (403 mismatch + absent cookie ok)', async (t) => {
  let currentEpochMs = Date.parse('2026-12-15T12:00:00.000Z');
  const ctx = await startTestHttpServer({ nowFn: () => new Date(currentEpochMs) });
  t.after(() => ctx.close());

  const userA = await registerVerifyAndLogin(ctx, { email: 'multi@example.com' });
  const userALogin2 = await fetch(`${ctx.baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1' },
    body: JSON.stringify({ email: 'multi@example.com', password: VALID_TEST_PASSWORD }),
  });
  assert.equal(userALogin2.status, 200);
  const jwtB = (await userALogin2.json()).data.accessToken;
  const cookieB = extractNamedCookiePair(extractSetCookieRawValues(userALogin2), REFRESH_COOKIE_NAME).value;

  const userOther = await registerVerifyAndLogin(ctx, { email: 'other@example.com' });

  // Logout Opt A on Family A revokes Family A only and is idempotent 200 OK even on unknown cookie
  const outA = await fetch(`${ctx.baseUrl}/api/v1/auth/logout`, {
    method: 'POST',
    headers: { origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1', cookie: `${REFRESH_COOKIE_NAME}=${userA.refreshCookie.value}` },
  });
  assert.equal(outA.status, 200);
  assert.match(extractSetCookieRawValues(outA).join(';'), /learnloop_refresh=;/i);

  const outUnknown = await fetch(`${ctx.baseUrl}/api/v1/auth/logout`, {
    method: 'POST',
    headers: { origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1', cookie: `${REFRESH_COOKIE_NAME}=${generateOpaqueRefreshToken()}` },
  });
  assert.equal(outUnknown.status, 200);

  // Family A Access JWT blocked; Family B still works (REF-08)
  const checkA = await fetch(`${ctx.baseUrl}/api/v1/me/contexts`, {
    headers: { authorization: `Bearer ${userA.accessToken}` },
  });
  assert.equal(checkA.status, 401);

  const checkB = await fetch(`${ctx.baseUrl}/api/v1/me/contexts`, {
    headers: { authorization: `Bearer ${jwtB}` },
  });
  assert.equal(checkB.status, 200);

  // Dual-Credential /logout-all: cookie belonging to DIFFERENT user returns 403 FORBIDDEN with zero mutation
  const userRowBefore = { ...ctx.dbGateway.state.users.find((u) => u.id === userA.userId) };
  const mismatchRes = await fetch(`${ctx.baseUrl}/api/v1/auth/logout-all`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${jwtB}`,
      origin: ALLOWED_ORIGIN,
      'x-csrf-protection': '1',
      cookie: `${REFRESH_COOKIE_NAME}=${userOther.refreshCookie.value}`,
    },
  });
  assert.equal(mismatchRes.status, 403);
  assert.equal((await mismatchRes.json()).error.code, 'FORBIDDEN');
  assert.equal(ctx.dbGateway.state.users.find((u) => u.id === userA.userId).token_version, userRowBefore.token_version);

  // Dual-Credential /logout-all with ABSENT refresh cookie proceeds for Bearer user, bumps token_version, revokes B
  const logoutAllOk = await fetch(`${ctx.baseUrl}/api/v1/auth/logout-all`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${jwtB}`,
      origin: ALLOWED_ORIGIN,
      'x-csrf-protection': '1',
    },
  });
  assert.equal(logoutAllOk.status, 200);
  assert.equal(ctx.dbGateway.state.users.find((u) => u.id === userA.userId).token_version, '2');

  const refBAfterLogoutAll = await fetch(`${ctx.baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1', cookie: `${REFRESH_COOKIE_NAME}=${cookieB}` },
  });
  assert.equal(refBAfterLogoutAll.status, 401);

  // Idle (> 7d) & Absolute (> 30d ceiling)
  const expUser = await registerVerifyAndLogin(ctx, { email: 'expiry@example.com' });
  currentEpochMs += 7 * 24 * 60 * 60 * 1000 + 1000; // > 7d idle
  const idleExp = await fetch(`${ctx.baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1', cookie: `${REFRESH_COOKIE_NAME}=${expUser.refreshCookie.value}` },
  });
  assert.equal(idleExp.status, 401);
  assert.equal((await idleExp.json()).error.code, 'SESSION_EXPIRED');
});

test('[IN-MEMORY MOCK] Refresh TX rollback on mid-flight error, Password Reset Request 503/202 & Confirm lock order + revocations', async (t) => {
  let injectRotateUpdateFailure = false;
  const ctx = await startTestHttpServer({
    dbOptions: {
      onExecuteFault({ sql }) {
        if (injectRotateUpdateFailure && sql.startsWith("UPDATE auth_sessions SET status = 'rotated'")) {
          return Object.assign(new Error('Simulated DB failure mid rotation'), { code: 'ECONNRESET' });
        }
        return null;
      },
    },
  });
  t.after(() => ctx.close());

  const s = await registerVerifyAndLogin(ctx, { email: 'rollback@example.com' });
  const initialSessionCount = ctx.dbGateway.state.authSessions.length;

  injectRotateUpdateFailure = true;
  const failedRot = await fetch(`${ctx.baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1', cookie: `${REFRESH_COOKIE_NAME}=${s.refreshCookie.value}` },
  });
  // A lost database connection is unavailability (503), not an internal error.
  assert.equal(failedRot.status, 503);
  // T1 insert was rolled back atomically and T0 remains active!
  assert.equal(ctx.dbGateway.state.authSessions.length, initialSessionCount);
  assert.equal(ctx.dbGateway.state.authSessions[0].status, 'active');

  injectRotateUpdateFailure = false;

  // Password Reset Request neutral 202 for existing & missing emails
  const reqMissing = await fetch(`${ctx.baseUrl}/api/v1/auth/password-reset/request`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'does-not-exist@example.com' }),
  });
  assert.equal(reqMissing.status, 202);

  const reqExist = await fetch(`${ctx.baseUrl}/api/v1/auth/password-reset/request`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'rollback@example.com' }),
  });
  assert.equal(reqExist.status, 202);

  // Confirm password reset enforces exact lock order: users -> user_security_tokens -> credentials -> auth_sessions
  const rawResetToken = ctx.mailer.consumeLatestTokenForEmailForTest('rollback@example.com', 'password_reset');
  assert.ok(rawResetToken);

  ctx.dbGateway.lockTrace.length = 0;
  const confirmRes = await fetch(`${ctx.baseUrl}/api/v1/auth/password-reset/confirm`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token: rawResetToken, newPassword: NEW_TEST_PASSWORD }),
  });
  assert.equal(confirmRes.status, 200);

  const locks = ctx.dbGateway.lockTrace.filter((e) => e.lockMode === 'FOR_UPDATE').map((e) => e.table);
  assert.deepEqual(locks, ['users', 'user_security_tokens', 'credentials', 'auth_sessions']);
  assert.equal(ctx.dbGateway.state.authSessions[0].status, 'revoked');
  assert.equal(ctx.dbGateway.state.users[0].token_version, '2');

  // Mailer disabled on password-reset/request returns neutral 202 with ZERO DB token creation/audit
  const disabledCtx = await startTestHttpServer({ mailerMode: 'disabled' });
  t.after(() => disabledCtx.close());
  const disabledRes = await fetch(`${disabledCtx.baseUrl}/api/v1/auth/password-reset/request`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'anyone@example.com' }),
  });
  assert.equal(disabledRes.status, 202);
  assert.deepEqual((await disabledRes.json()).data, { accepted: true });
  assert.equal(disabledCtx.dbGateway.state.userSecurityTokens.length, 0);
  assert.equal(disabledCtx.dbGateway.state.auditLogs.length, 0);
});

test('[IN-MEMORY MOCK] MySQL 1213 deadlock bounded retry (<=2 full TX retries) vs 1205 lock timeout (0 retries -> 503 DB_LOCK_TIMEOUT)', async (t) => {
  let deadlocksRemaining = 2;
  let forceTimeout = false;
  let attemptCount = 0;

  const ctx = await startTestHttpServer({
    dbOptions: {
      onExecuteFault({ sql }) {
        if (sql === 'SELECT id, public_id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ? LIMIT 1 FOR SHARE') {
          attemptCount += 1;
          if (forceTimeout) {
            return Object.assign(new Error('Lock wait timeout exceeded'), { errno: 1205 });
          }
          if (deadlocksRemaining > 0) {
            deadlocksRemaining -= 1;
            return Object.assign(new Error('Deadlock found when trying to get lock'), { errno: 1213 });
          }
        }
        return null;
      },
    },
  });
  t.after(() => ctx.close());

  const s = await registerVerifyAndLogin(ctx, { email: 'deadlock@example.com' });
  attemptCount = 0;
  deadlocksRemaining = 2;

  // 2 deadlocks -> succeeds on 3rd attempt (full retry)
  const retryOk = await fetch(`${ctx.baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1', cookie: `${REFRESH_COOKIE_NAME}=${s.refreshCookie.value}` },
  });
  assert.equal(retryOk.status, 200);
  assert.equal(attemptCount, 3);
  const t1 = extractNamedCookiePair(extractSetCookieRawValues(retryOk), REFRESH_COOKIE_NAME).value;

  // 3 deadlocks -> exhausted after max 2 retries -> 503 TRANSIENT_DB_DEADLOCK
  attemptCount = 0;
  deadlocksRemaining = 3;
  const deadlockFail = await fetch(`${ctx.baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1', cookie: `${REFRESH_COOKIE_NAME}=${t1}` },
  });
  assert.equal(deadlockFail.status, 503);
  assert.equal((await deadlockFail.json()).error.code, 'TRANSIENT_DB_DEADLOCK');
  assert.equal(attemptCount, 3);

  // 1205 lock timeout -> 0 retries -> 503 DB_LOCK_TIMEOUT
  attemptCount = 0;
  deadlocksRemaining = 0;
  forceTimeout = true;
  const timeoutFail = await fetch(`${ctx.baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1', cookie: `${REFRESH_COOKIE_NAME}=${t1}` },
  });
  assert.equal(timeoutFail.status, 503);
  assert.equal((await timeoutFail.json()).error.code, 'DB_LOCK_TIMEOUT');
  assert.equal(attemptCount, 1);
});

test('[PURE UNIT] runAuthTransaction preserves rollback, mapping, and 1213 retry when logger.warn throws', async () => {
  function makeGateway({ failAttempt }) {
    const counts = { attempts: 0, rollbacks: 0, commits: 0, releases: 0 };
    return {
      counts,
      async withTransaction(work) {
        counts.attempts += 1;
        const attempt = counts.attempts;
        try {
          const result = await work({
            async execute() {
              const dbError = failAttempt(attempt);
              if (dbError) throw dbError;
              return [{ affectedRows: 1 }];
            },
          });
          counts.commits += 1;
          return result;
        } catch (error) {
          counts.rollbacks += 1;
          throw error;
        } finally {
          counts.releases += 1;
        }
      },
    };
  }

  function mysqlError(errno) {
    return Object.assign(new Error(`synthetic mysql ${errno}`), { errno });
  }

  let warningCount = 0;
  const throwingLogger = {
    warn() {
      warningCount += 1;
      throw new Error('synthetic logger sink failure');
    },
  };

  const timeoutGateway = makeGateway({ failAttempt: () => mysqlError(1205) });
  await assert.rejects(
    () => runAuthTransaction(
      { dbGateway: timeoutGateway, logger: throwingLogger },
      (tx) => tx.execute('synthetic timeout query'),
    ),
    (error) => error.statusCode === 503 && error.code === 'DB_LOCK_TIMEOUT',
  );
  assert.deepEqual(timeoutGateway.counts, { attempts: 1, rollbacks: 1, commits: 0, releases: 1 });

  const deadlockGateway = makeGateway({
    failAttempt: (attempt) => (attempt === 1 ? mysqlError(1213) : null),
  });
  warningCount = 0;
  const retried = await runAuthTransaction(
    { dbGateway: deadlockGateway, logger: throwingLogger },
    async (tx) => {
      await tx.execute('synthetic retry query');
      return { result: 'retry succeeded' };
    },
  );
  assert.equal(retried, 'retry succeeded');
  assert.equal(warningCount, 1);
  assert.deepEqual(deadlockGateway.counts, { attempts: 2, rollbacks: 1, commits: 1, releases: 2 });

  const exhaustedGateway = makeGateway({ failAttempt: () => mysqlError(1213) });
  warningCount = 0;
  await assert.rejects(
    () => runAuthTransaction(
      { dbGateway: exhaustedGateway, logger: throwingLogger },
      (tx) => tx.execute('synthetic exhausted retry query'),
    ),
    (error) => error.statusCode === 503 && error.code === 'TRANSIENT_DB_DEADLOCK',
  );
  assert.equal(warningCount, 2);
  assert.deepEqual(exhaustedGateway.counts, { attempts: 3, rollbacks: 3, commits: 0, releases: 3 });
});

test('[IN-MEMORY MOCK] Cookie Origin/header guards, Login Origin exemption vs cookie presence, Rate Limit + TRUST_PROXY=false & zero secret leakage', async (t) => {
  const ctx = await startTestHttpServer({
    rateLimitOverrides: {
      loginIpEmailLimit: 3,
      loginIpLimit: 100,
    },
  });
  t.after(() => ctx.close());

  const s = await registerVerifyAndLogin(ctx, { email: 'csrf@example.com' });

  // Cookie routes reject missing Origin, null Origin, mismatch Origin, missing X-CSRF-Protection
  for (const headers of [
    { 'x-csrf-protection': '1', cookie: `${REFRESH_COOKIE_NAME}=${s.refreshCookie.value}` },
    { origin: 'null', 'x-csrf-protection': '1', cookie: `${REFRESH_COOKIE_NAME}=${s.refreshCookie.value}` },
    { origin: 'https://evil.example.com', 'x-csrf-protection': '1', cookie: `${REFRESH_COOKIE_NAME}=${s.refreshCookie.value}` },
    { origin: ALLOWED_ORIGIN, cookie: `${REFRESH_COOKIE_NAME}=${s.refreshCookie.value}` },
  ]) {
    const res = await fetch(`${ctx.baseUrl}/api/v1/auth/refresh`, { method: 'POST', headers });
    assert.equal(res.status, 403);
  }

  // Non-browser cookie-free client login works without Origin, whereas ambient cookie without Origin is rejected 403
  const cookieFreeApiLogin = await fetch(`${ctx.baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-csrf-protection': '1' },
    body: JSON.stringify({ email: 'csrf@example.com', password: 'WrongPasswordButValidLength15!' }),
  });
  assert.equal(cookieFreeApiLogin.status, 401);

  const ambientCookieNoOriginLogin = await fetch(`${ctx.baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-csrf-protection': '1',
      cookie: `${REFRESH_COOKIE_NAME}=${s.refreshCookie.value}`,
    },
    body: JSON.stringify({ email: 'csrf@example.com', password: 'WrongPasswordButValidLength15!' }),
  });
  assert.equal(ambientCookieNoOriginLogin.status, 403);
  assert.equal((await ambientCookieNoOriginLogin.json()).error.code, 'CSRF_ORIGIN_MISSING');

  // Non-POST mutating method rejected 403 FORBIDDEN on /login
  const putLogin = await fetch(`${ctx.baseUrl}/api/v1/auth/login`, { method: 'PUT' });
  assert.equal(putLogin.status, 403);

  // Unknown email returns neutral 401 INVALID_CREDENTIALS and spoofed X-Forwarded-For does NOT bypass rate limit
  for (let i = 0; i < 3; i += 1) {
    const res = await fetch(`${ctx.baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: ALLOWED_ORIGIN,
        'x-csrf-protection': '1',
        'x-forwarded-for': `203.0.113.${i + 1}`,
      },
      body: JSON.stringify({ email: 'nobody@example.com', password: 'WrongPasswordButValidLength15!' }),
    });
    assert.equal(res.status, 401);
    assert.equal((await res.json()).error.code, 'INVALID_CREDENTIALS');
  }

  const rateLimited = await fetch(`${ctx.baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: ALLOWED_ORIGIN,
      'x-csrf-protection': '1',
      'x-forwarded-for': '198.51.100.77',
    },
    body: JSON.stringify({ email: 'nobody@example.com', password: 'WrongPasswordButValidLength15!' }),
  });
  assert.equal(rateLimited.status, 429);
  assert.ok(rateLimited.headers.get('retry-after'));
  assert.equal((await rateLimited.json()).error.code, 'RATE_LIMIT_EXCEEDED');

  // Zero secret/token/hash leakage scan across captured logs and mailer dispatches
  const serializedLogs = JSON.stringify(ctx.logger.entries);
  const serializedMails = JSON.stringify(ctx.mailer.sent);
  assert.doesNotMatch(serializedLogs, new RegExp(KEY_K1));
  assert.doesNotMatch(serializedLogs, new RegExp(s.refreshCookie.value));
  assert.doesNotMatch(serializedLogs, new RegExp(VALID_TEST_PASSWORD));
  assert.doesNotMatch(serializedMails, new RegExp(KEY_K1));
  assert.doesNotMatch(serializedMails, new RegExp(s.refreshCookie.value));
});

test('[IN-MEMORY MOCK] REF-06, 30d absolute ceiling across rotations & /me/contexts live Org filtering (approved vs suspended)', async (t) => {
  let currentEpochMs = Date.parse('2026-12-01T00:00:00.000Z');
  const ctx = await startTestHttpServer({ nowFn: () => new Date(currentEpochMs) });
  t.after(() => ctx.close());

  const s = await registerVerifyAndLogin(ctx, { email: 'ceiling@example.com' });

  // Seed one approved Org + one suspended Org for user
  ctx.dbGateway.state.organizations.push(
    { id: 10, public_id: 'org-app-10', slug: 'app-org', name: 'Approved Org', status: 'approved' },
    { id: 11, public_id: 'org-susp-11', slug: 'susp-org', name: 'Suspended Org', status: 'suspended' },
  );
  ctx.dbGateway.state.orgMemberships.push(
    { id: 100, user_id: s.userId, organization_id: 10, status: 'active', permission_version: '9007199254740995' },
    { id: 101, user_id: s.userId, organization_id: 11, status: 'active', permission_version: '3' },
  );
  ctx.dbGateway.state.membershipRoles.push(
    { org_membership_id: 100, role_code: 'instructor', status: 'active' },
    { org_membership_id: 101, role_code: 'org_admin', status: 'active' },
  );

  // /me/contexts returns ONLY approved Org and preserves uint64 permissionVersion decimal string
  const ctxRes = await fetch(`${ctx.baseUrl}/api/v1/me/contexts`, {
    headers: { authorization: `Bearer ${s.accessToken}` },
  });
  assert.equal(ctxRes.status, 200);
  const ctxBody = await ctxRes.json();
  assert.equal(ctxBody.data.orgContexts.length, 1);
  assert.equal(ctxBody.data.orgContexts[0].organizationPublicId, 'org-app-10');
  assert.equal(ctxBody.data.orgContexts[0].permissionVersion, '9007199254740995');

  // Rotate at +6d, +12d, +18d, +24d, +28d -> idle capped at 30d absolute ceiling!
  let curCookie = s.refreshCookie.value;
  for (const stepDays of [6, 6, 6, 6, 4]) {
    currentEpochMs += stepDays * 24 * 60 * 60 * 1000;
    const rot = await fetch(`${ctx.baseUrl}/api/v1/auth/refresh`, {
      method: 'POST',
      headers: { origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1', cookie: `${REFRESH_COOKIE_NAME}=${curCookie}` },
    });
    assert.equal(rot.status, 200);
    curCookie = extractNamedCookiePair(extractSetCookieRawValues(rot), REFRESH_COOKIE_NAME).value;
  }

  // At +28d, idleExpiresAt is strictly <= absoluteExpiresAt (+30d), NOT +35d!
  const latestActive = ctx.dbGateway.state.authSessions.find((x) => x.status === 'active');
  assert.ok(latestActive.idle_expires_at.getTime() <= latestActive.absolute_expires_at.getTime());

  // Cross +30d ceiling -> SESSION_EXPIRED even though last rotation was only 2d ago!
  currentEpochMs += 2 * 24 * 60 * 60 * 1000 + 1000;
  const expiredAtAbs = await fetch(`${ctx.baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1', cookie: `${REFRESH_COOKIE_NAME}=${curCookie}` },
  });
  assert.equal(expiredAtAbs.status, 401);
  assert.equal((await expiredAtAbs.json()).error.code, 'SESSION_EXPIRED');

  // Suspended user OR stale token_version during refresh rejected + cookie cleared
  currentEpochMs = Date.parse('2026-12-01T00:00:00.000Z');
  const s2 = await registerVerifyAndLogin(ctx, { email: 'ref06@example.com' });
  const u2 = ctx.dbGateway.state.users.find((u) => u.id === s2.userId);
  u2.status = 'suspended';
  const suspRef = await fetch(`${ctx.baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1', cookie: `${REFRESH_COOKIE_NAME}=${s2.refreshCookie.value}` },
  });
  assert.equal(suspRef.status, 403);
  assert.equal((await suspRef.json()).error.code, 'ACCOUNT_SUSPENDED');
  assert.match(extractSetCookieRawValues(suspRef).join(';'), /learnloop_refresh=;/i);

  const s3 = await registerVerifyAndLogin(ctx, { email: 'ref06tv@example.com' });
  const u3 = ctx.dbGateway.state.users.find((u) => u.id === s3.userId);
  u3.token_version = '99';
  const staleRef = await fetch(`${ctx.baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1', cookie: `${REFRESH_COOKIE_NAME}=${s3.refreshCookie.value}` },
  });
  assert.equal(staleRef.status, 401);
  assert.equal((await staleRef.json()).error.code, 'TOKEN_VERSION_STALE');
});

test('[IN-MEMORY MOCK] Staging Secure cookie flag (parseEnv smtp config only; spy mailer) & remaining auth rate limiters (Register, Verify, ResetReq, ResetConfirm, Refresh)', async (t) => {
  const stagingOrigin = 'https://staging.learnloop.example.com';
  // Note: MAIL_TRANSPORT_MODE='smtp' exercises parseEnv staging validation only; startTestHttpServer uses injected spy mailer (Real SMTP remains NOT VERIFIED).
  const ctx = await startTestHttpServer({
    configOverrides: {
      NODE_ENV: 'production',
      APP_ENV: 'staging',
      CORS_ALLOWED_ORIGINS: stagingOrigin,
      COOKIE_SECURE: 'true',
      MAIL_TRANSPORT_MODE: 'smtp',
      SMTP_HOST: 'smtp.example.com', MAIL_FROM_ADDRESS: 'no-reply@example.com', PUBLIC_APP_URL: 'https://app.example.com',
      AI_PROVIDER_MODE: 'disabled',
    },
    rateLimitOverrides: {
      registerLimit: 1,
      verifyLimit: 1,
      verifyResendIpLimit: 2,
      verifyResendIpEmailLimit: 1,
      resetReqIpLimit: 10,
      resetReqIpEmailLimit: 1,
      resetConfirmLimit: 1,
      refreshIpLimit: 10,
      refreshIpTokenLimit: 1,
    },
  });
  t.after(() => ctx.close());

  // Pre-seed active user directly to verify Staging Secure cookie without hitting Register limit=1 first
  const hash = await hashNewPassword(VALID_TEST_PASSWORD, { email: 'sec@example.com', displayName: 'Sec User' });
  ctx.dbGateway.state.users.push({
    id: 500,
    public_id: 'usr-sec-500',
    email_normalized: 'sec@example.com',
    email_display: 'sec@example.com',
    display_name: 'Sec User',
    status: 'active',
    token_version: '1',
    deletion_source: 'none',
    email_verified_at: new Date(),
    created_at: new Date(),
    updated_at: new Date(),
  });
  ctx.dbGateway.state.credentials.push({ user_id: 500, password_hash: hash, hash_algorithm: 'argon2id', password_updated_at: new Date() });

  const loginRes = await fetch(`${ctx.baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: stagingOrigin, 'x-csrf-protection': '1' },
    body: JSON.stringify({ email: 'sec@example.com', password: VALID_TEST_PASSWORD }),
  });
  assert.equal(loginRes.status, 200);
  const rawSetCookie = extractSetCookieRawValues(loginRes).join(';');
  assert.match(rawSetCookie, /\bSecure\b/i);
  assert.match(rawSetCookie, /\bHttpOnly\b/i);
  assert.doesNotMatch(rawSetCookie, /\bDomain=/i);

  const cookieVal = extractNamedCookiePair(extractSetCookieRawValues(loginRes), REFRESH_COOKIE_NAME).value;

  // Refresh ip+tokenHashPrefix limit = 1
  const r1 = await fetch(`${ctx.baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { origin: stagingOrigin, 'x-csrf-protection': '1', cookie: `${REFRESH_COOKIE_NAME}=${cookieVal}` },
  });
  assert.equal(r1.status, 200);
  const r2 = await fetch(`${ctx.baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { origin: stagingOrigin, 'x-csrf-protection': '1', cookie: `${REFRESH_COOKIE_NAME}=${cookieVal}` },
  });
  assert.equal(r2.status, 429);

  // Register limit = 1
  const reg1 = await fetch(`${ctx.baseUrl}/api/v1/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'rlreg1@example.com', password: VALID_TEST_PASSWORD, displayName: 'RL Reg1' }),
  });
  assert.equal(reg1.status, 201);
  const reg2 = await fetch(`${ctx.baseUrl}/api/v1/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'rlreg2@example.com', password: VALID_TEST_PASSWORD, displayName: 'RL Reg2' }),
  });
  assert.equal(reg2.status, 429);

  // Verify limit = 1
  const ver1 = await fetch(`${ctx.baseUrl}/api/v1/auth/verify-email`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token: generateOpaqueRefreshToken() }),
  });
  assert.equal(ver1.status, 401);
  const ver2 = await fetch(`${ctx.baseUrl}/api/v1/auth/verify-email`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token: generateOpaqueRefreshToken() }),
  });
  assert.equal(ver2.status, 429);

  const resend1 = await fetch(`${ctx.baseUrl}/api/v1/auth/verify-email/resend`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'rlresend@example.com' }),
  });
  assert.equal(resend1.status, 202);
  const resend2 = await fetch(`${ctx.baseUrl}/api/v1/auth/verify-email/resend`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: ' RLRESEND@EXAMPLE.COM ' }),
  });
  assert.equal(resend2.status, 429);
  assert.doesNotMatch(JSON.stringify([...resend2.headers]), /rlresend@example\.com/i);
  const resendIpLimiterStore = ctx.rateLimiters.trackedStores.find((store) =>
    [...store.entries.keys()].some((key) => key.startsWith('verify-resend:ip:')),
  );
  const resendEmailLimiterStore = ctx.rateLimiters.trackedStores.find((store) =>
    [...store.entries.keys()].some((key) => key.startsWith('verify-resend:ip-email:')),
  );
  assert.ok(resendIpLimiterStore);
  assert.ok(resendEmailLimiterStore);
  assert.equal(resendIpLimiterStore === resendEmailLimiterStore, false);
  assert.doesNotMatch([...resendEmailLimiterStore.entries.keys()].join('|'), /rlresend@example\.com/i);
  const resend3 = await fetch(`${ctx.baseUrl}/api/v1/auth/verify-email/resend`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'another-resend@example.com' }),
  });
  assert.equal(resend3.status, 429);

  // Reset Request ip+email limit = 1
  const rr1 = await fetch(`${ctx.baseUrl}/api/v1/auth/password-reset/request`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'rlreset@example.com' }),
  });
  assert.equal(rr1.status, 202);
  const rr2 = await fetch(`${ctx.baseUrl}/api/v1/auth/password-reset/request`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'rlreset@example.com' }),
  });
  assert.equal(rr2.status, 429);

  // Reset Confirm limit = 1
  const rc1 = await fetch(`${ctx.baseUrl}/api/v1/auth/password-reset/confirm`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token: generateOpaqueRefreshToken(), newPassword: NEW_TEST_PASSWORD }),
  });
  assert.equal(rc1.status, 401);
  const rc2 = await fetch(`${ctx.baseUrl}/api/v1/auth/password-reset/confirm`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token: generateOpaqueRefreshToken(), newPassword: NEW_TEST_PASSWORD }),
  });
  assert.equal(rc2.status, 429);
});

// ============================================================================
// GROUP D: REGRESSION TESTS
// ============================================================================

test('[PURE UNIT] JWT_PREVIOUS_KEY_VALID_UNTIL absolute deadline, restart immutability, <=15s tolerance & uniform 401 parity', async () => {
  let bootClockMs = Date.parse('2026-12-15T12:00:00.000Z');
  const absoluteValidUntilIso = new Date(bootClockMs + 900 * 1000).toISOString();

  // Missing JWT_PREVIOUS_KEY_VALID_UNTIL rejected
  assert.throws(
    () =>
      parseEnv(
        buildValidConfigEnv({
          JWT_PREVIOUS_KEY_ID: 'k0',
          JWT_PREVIOUS_SIGNING_SECRET: KEY_K2,
        }),
        { now: () => new Date(bootClockMs) },
      ),
    /JWT_PREVIOUS_KEY_VALID_UNTIL/i,
  );

  // Non-UTC timestamp rejected
  assert.throws(
    () =>
      parseEnv(
        buildValidConfigEnv({
          JWT_PREVIOUS_KEY_ID: 'k0',
          JWT_PREVIOUS_SIGNING_SECRET: KEY_K2,
          JWT_PREVIOUS_KEY_VALID_UNTIL: '2026-12-15T12:10:00',
        }),
        { now: () => new Date(bootClockMs) },
      ),
    /JWT_PREVIOUS_KEY_VALID_UNTIL/i,
  );

  // Future deadline > TTL(900) + tolerance(15) rejected
  assert.throws(
    () =>
      parseEnv(
        buildValidConfigEnv({
          JWT_PREVIOUS_KEY_ID: 'k0',
          JWT_PREVIOUS_SIGNING_SECRET: KEY_K2,
          JWT_PREVIOUS_KEY_VALID_UNTIL: new Date(bootClockMs + 916 * 1000).toISOString(),
        }),
        { now: () => new Date(bootClockMs) },
      ),
    /JWT_PREVIOUS_KEY_VALID_UNTIL/i,
  );

  // Clock tolerance > 15s rejected in both parseEnv & createJwtService
  assert.throws(
    () => parseEnv(buildValidConfigEnv({ JWT_CLOCK_TOLERANCE_SECONDS: '16' })),
    /JWT_CLOCK_TOLERANCE_SECONDS/i,
  );
  assert.throws(
    () =>
      createJwtService({
        currentKeyId: 'k2',
        currentSigningKeyBase64Url: KEY_K2,
        clockToleranceSeconds: 16,
      }),
    /JWT_CLOCK_TOLERANCE_SECONDS/i,
  );

  // Missing deadline on createJwtService previous key rejected fail-closed (no implicit restart window)
  assert.throws(
    () =>
      createJwtService({
        currentKeyId: 'k2',
        currentSigningKeyBase64Url: KEY_K2,
        previousKeyId: 'k1',
        previousSigningKeyBase64Url: KEY_K1,
      }),
    /JWT_PREVIOUS_KEY_VALID_UNTIL/i,
  );

  // Simulated server restart does NOT extend previous key deadline!
  const k1Emitter = createJwtService({
    currentKeyId: 'k1',
    currentSigningKeyBase64Url: KEY_K1,
    now: () => new Date(bootClockMs),
  });
  const k1Token = (
    await k1Emitter.issueAccessToken({
      userPublicId: 'usr-rot-1',
      tokenFamilyId: 'fam-rot-1',
      tokenVersion: '1',
    })
  ).accessToken;

  const envCfgBoot1 = parseEnv(
    buildValidConfigEnv({
      JWT_KEY_ID: 'k2',
      JWT_SIGNING_SECRET: KEY_K2,
      JWT_PREVIOUS_KEY_ID: 'k1',
      JWT_PREVIOUS_SIGNING_SECRET: KEY_K1,
      JWT_PREVIOUS_KEY_VALID_UNTIL: absoluteValidUntilIso,
    }),
    { now: () => new Date(bootClockMs) },
  );
  const serviceBoot1 = createJwtServiceFromEnv(envCfgBoot1, { now: () => new Date(bootClockMs) });
  assert.equal((await serviceBoot1.verifyAccessToken(k1Token)).kid, 'k1');

  // Advance clock +600s and simulate full process restart using SAME env config:
  // deadline MUST remain boot0 + 900s (only 300s left, NOT reboot + 915s!)
  bootClockMs += 600 * 1000;
  const envCfgBoot2 = parseEnv(
    buildValidConfigEnv({
      JWT_KEY_ID: 'k2',
      JWT_SIGNING_SECRET: KEY_K2,
      JWT_PREVIOUS_KEY_ID: 'k1',
      JWT_PREVIOUS_SIGNING_SECRET: KEY_K1,
      JWT_PREVIOUS_KEY_VALID_UNTIL: absoluteValidUntilIso,
    }),
    { now: () => new Date(bootClockMs) },
  );
  let verifyClockMs = bootClockMs;
  const serviceBoot2 = createJwtServiceFromEnv(envCfgBoot2, { now: () => new Date(verifyClockMs) });

  // At t0 + 899s: still within absolute deadline
  verifyClockMs = Date.parse(absoluteValidUntilIso) - 1000;
  assert.equal((await serviceBoot2.verifyAccessToken(k1Token)).kid, 'k1');

  // Uniform 401 UNAUTHORIZED parity across forged signature, retired previous key, and unknown kid
  const k1RetiredBeforeExpService = createJwtService({
    currentKeyId: 'k2',
    currentSigningKeyBase64Url: KEY_K2,
    previousKeyId: 'k1',
    previousSigningKeyBase64Url: KEY_K1,
    previousKeyValidUntilEpochMs: Date.parse('2026-12-15T12:05:00.000Z'), // retired at +300s while token exp is +900s
    now: () => new Date(Date.parse('2026-12-15T12:05:01.000Z')),
  });

  const parts = k1Token.split('.');
  const forgedExpiredK1Jwt = `${parts[0]}.${parts[1]}.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA`;
  const unknownKidJwt = await new SignJWT({ fid: 'fam-rot-1', tv: '1' })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT', kid: 'k-unknown' })
    .setIssuer('learnloop-api')
    .setAudience('learnloop-api-v1')
    .setSubject('usr-rot-1')
    .setJti(randomUUID())
    .setIssuedAt(Math.floor(Date.parse('2026-12-15T12:05:01.000Z') / 1000))
    .setExpirationTime(Math.floor(Date.parse('2026-12-15T12:05:01.000Z') / 1000) + 900)
    .sign(decodeBase64UrlSigningKey32(KEY_K1));

  const errSnapshots = [];
  for (const probe of [forgedExpiredK1Jwt, unknownKidJwt, k1Token]) {
    try {
      await k1RetiredBeforeExpService.verifyAccessToken(probe);
      assert.fail('Expected 401 UNAUTHORIZED rejection');
    } catch (err) {
      errSnapshots.push({ statusCode: err.statusCode, code: err.code, message: err.message });
    }
  }
  assert.deepEqual(errSnapshots[0], { statusCode: 401, code: 'UNAUTHORIZED', message: 'Invalid access token' });
  assert.deepEqual(errSnapshots[1], errSnapshots[0]);
  assert.deepEqual(errSnapshots[2], errSnapshots[0]);

  // Even on restart after deadline elapsed, expired previous key refuses k1 signature uniformly
  const postDeadlineService = createJwtService({
    currentKeyId: 'k2',
    currentSigningKeyBase64Url: KEY_K2,
    previousKeyId: 'k1',
    previousSigningKeyBase64Url: KEY_K1,
    previousKeyValidUntilEpochMs: Date.parse('2026-12-15T12:01:00.000Z'),
    now: () => new Date(Date.parse('2026-12-15T12:02:00.000Z')),
  });
  await assert.rejects(
    () => postDeadlineService.verifyAccessToken(k1Token),
    (err) => err.statusCode === 401 && err.code === 'UNAUTHORIZED',
  );
});

test('[PURE UNIT] BoundedMemoryStore enforces 10,000 maxEntries default, fail-closed capacity, zero active eviction & expired reclamation', async () => {
  assert.equal(DEFAULT_RATE_LIMIT_MAX_ENTRIES, 10_000);

  // Verify default 10,000 hard capacity
  let nowMs = Date.parse('2026-12-15T12:00:00.000Z');
  const fullStore = new BoundedMemoryStore({ now: () => new Date(nowMs) });
  fullStore.init({ windowMs: 60_000, limit: 5 });
  try {
    for (let i = 0; i < 10_000; i += 1) {
      const res = await fullStore.increment(`ip:${i}`);
      assert.equal(res.totalHits, 1);
    }
    assert.equal(fullStore.getActiveEntryCount(), 10_000);

    // 10,001st new key fails closed (> limit) WITHOUT growing map or evicting active ip:0!
    const overflow = await fullStore.increment('ip:10000');
    assert.ok(overflow.totalHits > 5);
    assert.equal(fullStore.getActiveEntryCount(), 10_000);
    assert.equal((await fullStore.get('ip:0'))?.totalHits, 1);
  } finally {
    fullStore.shutdown();
  }

  // Verify TTL reclamation vs active bucket protection
  nowMs = Date.parse('2026-12-15T12:00:00.000Z');
  const smallStore = new BoundedMemoryStore({ maxEntries: 3, now: () => new Date(nowMs) });
  smallStore.init({ windowMs: 10_000, limit: 3 });
  try {
    await smallStore.increment('k-old-1');
    nowMs += 2000;
    await smallStore.increment('k-old-2');
    nowMs += 3000; // now = +5000ms
    await smallStore.increment('k-active-3');
    assert.equal(smallStore.getActiveEntryCount(), 3);

    // Store full with 3 active keys -> new key k-new-4 fails closed, decrement missing is no-op
    const saturated = await smallStore.increment('k-new-4');
    assert.ok(saturated.totalHits > 3);
    assert.equal(await smallStore.get('k-new-4'), undefined);
    await smallStore.decrement('k-new-4');
    assert.equal(smallStore.getActiveEntryCount(), 3);

    // Existing key still tracks accurately
    const activeHit = await smallStore.increment('k-active-3');
    assert.equal(activeHit.totalHits, 2);

    // Advance past +10,000ms from k-old-1 (+5,500ms from now -> +10,500ms): k-old-1 expired, k-old-2 & k-active-3 still alive!
    nowMs += 5500;
    const pruned = smallStore.pruneExpired();
    assert.equal(pruned.evictedExpiredCount, 1);
    assert.equal(smallStore.getActiveEntryCount(), 2);
    assert.equal((await smallStore.get('k-active-3'))?.totalHits, 2);

    // Reclaimed capacity accepts k-new-4 cleanly!
    const admitted = await smallStore.increment('k-new-4');
    assert.equal(admitted.totalHits, 1);
    assert.equal(smallStore.getActiveEntryCount(), 3);

    // resetKey & resetAll keep contract clean
    await smallStore.resetKey('k-old-2');
    assert.equal(smallStore.getActiveEntryCount(), 2);
    await smallStore.resetAll();
    assert.equal(smallStore.getActiveEntryCount(), 0);
  } finally {
    smallStore.shutdown();
  }
});

test('[IN-MEMORY MOCK HTTP] Mailer disabled behavior (Register 503 zero-mutation & Reset 202 zero-mutation), compensation & zero token leak', async (t) => {
  // 1. MAIL_TRANSPORT_MODE=disabled
  const disabledCtx = await startTestHttpServer({ mailerMode: 'disabled' });
  t.after(() => disabledCtx.close());

  const regDisabled = await fetch(`${disabledCtx.baseUrl}/api/v1/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      email: 'disabled-reg@example.com',
      password: VALID_TEST_PASSWORD,
      displayName: 'Disabled Reg',
    }),
  });
  assert.equal(regDisabled.status, 503);
  assert.equal((await regDisabled.json()).error.code, 'SERVICE_UNAVAILABLE');
  assert.equal(disabledCtx.dbGateway.state.users.length, 0);
  assert.equal(disabledCtx.dbGateway.state.credentials.length, 0);
  assert.equal(disabledCtx.dbGateway.state.platformRoleGrants.length, 0);
  assert.equal(disabledCtx.dbGateway.state.userSecurityTokens.length, 0);
  assert.equal(disabledCtx.dbGateway.state.accountStatusHistory.length, 0);
  assert.equal(disabledCtx.dbGateway.state.auditLogs.length, 0);

  const resetDisabled = await fetch(`${disabledCtx.baseUrl}/api/v1/auth/password-reset/request`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'disabled-reg@example.com' }),
  });
  assert.equal(resetDisabled.status, 202);
  assert.deepEqual((await resetDisabled.json()).data, { accepted: true });
  assert.equal(disabledCtx.dbGateway.state.userSecurityTokens.length, 0);
  assert.equal(disabledCtx.dbGateway.state.auditLogs.length, 0);

  // 2. console_mock token delivery, SHA-256-only DB storage, and reset adapter failure compensation
  let failNextPasswordResetMail = false;
  const ctx = await startTestHttpServer({ mailerMode: 'console_mock' });
  t.after(() => ctx.close());

  const regRes = await fetch(`${ctx.baseUrl}/api/v1/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      email: 'delivery@example.com',
      password: VALID_TEST_PASSWORD,
      displayName: 'Delivery User',
    }),
  });
  assert.equal(regRes.status, 201);
  const verifyToken = ctx.mailer.consumeLatestTokenForEmailForTest('delivery@example.com', 'email_verification');
  assert.ok(verifyToken);

  // Verify raw token NEVER leaks in logger, outbox metadata, audit logs, or DB text fields
  assert.equal(JSON.stringify(ctx.logger.entries).includes(verifyToken), false);
  assert.equal(JSON.stringify(ctx.mailer.getOutbox()).includes(verifyToken), false);
  assert.equal(JSON.stringify(ctx.dbGateway.state.auditLogs).includes(verifyToken), false);
  assert.equal(ctx.dbGateway.state.userSecurityTokens[0].token_hash.length, 32);

  const verRes = await fetch(`${ctx.baseUrl}/api/v1/auth/verify-email`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token: verifyToken }),
  });
  assert.equal(verRes.status, 200);

  // Simulate a post-commit password reset transport failure; preserve the token through its TTL.
  const failingCtx = await startTestHttpServer({
    mailerOverride: {
      mode: 'console_mock',
      async sendVerificationEmail() {},
      async sendPasswordResetEmail() {
        if (failNextPasswordResetMail) {
          throw new Error('Simulated SMTP adapter failure');
        }
      },
    },
  });
  t.after(() => failingCtx.close());

  const uHash = await hashNewPassword(VALID_TEST_PASSWORD, { email: 'f@example.com', displayName: 'F User' });
  failingCtx.dbGateway.state.users.push({
    id: 10,
    public_id: 'usr-fail-10',
    email_normalized: 'f@example.com',
    email_display: 'f@example.com',
    display_name: 'F User',
    status: 'active',
    token_version: '1',
    deletion_source: 'none',
    email_verified_at: new Date(),
    created_at: new Date(),
    updated_at: new Date(),
  });
  failingCtx.dbGateway.state.credentials.push({ user_id: 10, password_hash: uHash, hash_algorithm: 'argon2id', password_updated_at: new Date() });

  failNextPasswordResetMail = true;
  const failedResetReq = await fetch(`${failingCtx.baseUrl}/api/v1/auth/password-reset/request`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'f@example.com' }),
  });
  assert.equal(failedResetReq.status, 202);
  assert.equal(failingCtx.dbGateway.state.userSecurityTokens.length, 1);
  assert.equal(failingCtx.dbGateway.state.userSecurityTokens[0].revoked_at, null);
});

test('[IN-MEMORY MOCK HTTP] Concurrent Promise.all refresh (T0 vs T1), grace past T0.idle_expires_at & suspended family revocation', async (t) => {
  // 1. Concurrent Promise.all refresh with overlap barrier
  let releaseBarrier;
  let barrierPending = false;
  const barrierPromise = new Promise((resolve) => {
    releaseBarrier = resolve;
  });

  const concCtx = await startTestHttpServer({
    dbOptions: {
      async onExecuteFault({ sql, params }) {
        if (
          barrierPending &&
          sql.startsWith('SELECT id, user_id, token_family_id,') &&
          sql.includes('ORDER BY id ASC FOR UPDATE') &&
          params[0]
        ) {
          barrierPending = false;
          releaseBarrier();
          await Promise.resolve();
        }
        return null;
      },
    },
  });
  t.after(() => concCtx.close());

  const sConc = await registerVerifyAndLogin(concCtx, { email: 'conc@example.com' });
  const rot1 = await fetch(`${concCtx.baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1', cookie: `${REFRESH_COOKIE_NAME}=${sConc.refreshCookie.value}` },
  });
  assert.equal(rot1.status, 200);
  const t1Conc = extractNamedCookiePair(extractSetCookieRawValues(rot1), REFRESH_COOKIE_NAME).value;

  concCtx.dbGateway.lockTrace.length = 0;
  barrierPending = true;
  const [resT0, resT1] = await Promise.all([
    fetch(`${concCtx.baseUrl}/api/v1/auth/refresh`, {
      method: 'POST',
      headers: { origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1', cookie: `${REFRESH_COOKIE_NAME}=${sConc.refreshCookie.value}` },
    }),
    (async () => {
      await barrierPromise;
      return fetch(`${concCtx.baseUrl}/api/v1/auth/refresh`, {
        method: 'POST',
        headers: { origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1', cookie: `${REFRESH_COOKIE_NAME}=${t1Conc}` },
      });
    })(),
  ]);

  assert.notEqual(resT0.status, 500);
  assert.equal(resT1.status, 200);
  assert.ok([401, 409].includes(resT0.status));
  // Confirm zero single-row auth_sessions pre-locks (`WHERE id = ? FOR UPDATE`) occurred across both TXs
  const singleRowSessionLocks = concCtx.dbGateway.lockTrace.filter(
    (e) => e.table === 'auth_sessions' && e.lockMode === 'FOR_UPDATE' && e.sql.includes('WHERE id = ?'),
  );
  assert.equal(singleRowSessionLocks.length, 0);

  // 2.: T0 just past its own idle_expires_at during <=2s grace MUST get 409 (NOT wipe T1 cookie!)
  let currentEpochMs = Date.parse('2026-12-01T00:00:00.000Z');
  const ctx = await startTestHttpServer({ nowFn: () => new Date(currentEpochMs) });
  t.after(() => ctx.close());

  const sGrace = await registerVerifyAndLogin(ctx, { email: 'graceidle@example.com' });
  // Advance to 500ms before T0's 7d idle expiry and rotate T0 -> T1
  currentEpochMs += 7 * 24 * 60 * 60 * 1000 - 500;
  const rotRes = await fetch(`${ctx.baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1', cookie: `${REFRESH_COOKIE_NAME}=${sGrace.refreshCookie.value}` },
  });
  assert.equal(rotRes.status, 200);
  const t1Cookie = extractNamedCookiePair(extractSetCookieRawValues(rotRes), REFRESH_COOKIE_NAME).value;

  // Advance +700ms: T0.idle_expires_at is NOW in the past (-200ms), yet elapsed since T0 rotation is 700ms (<=2000ms) & T1.idle is +7d!
  currentEpochMs += 700;
  const dupT0Res = await fetch(`${ctx.baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1', cookie: `${REFRESH_COOKIE_NAME}=${sGrace.refreshCookie.value}` },
  });
  assert.equal(dupT0Res.status, 409);
  assert.equal(dupT0Res.headers.get('retry-after'), '1');
  assert.equal(extractSetCookieRawValues(dupT0Res).length, 0);
  assert.equal((await dupT0Res.json()).error.code, 'CONCURRENT_REFRESH_RETRY');

  // T1 remains alive and rotates cleanly
  const rotT1Res = await fetch(`${ctx.baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1', cookie: `${REFRESH_COOKIE_NAME}=${t1Cookie}` },
  });
  assert.equal(rotT1Res.status, 200);

  // 3.: Suspended user presenting already-rotated T0 MUST revoke active T1 in DB & reject subsequent JWT/T1
  const sSusp = await registerVerifyAndLogin(ctx, { email: 'susp-rot@example.com' });
  const sRot = await fetch(`${ctx.baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1', cookie: `${REFRESH_COOKIE_NAME}=${sSusp.refreshCookie.value}` },
  });
  assert.equal(sRot.status, 200);
  const t1SuspCookie = extractNamedCookiePair(extractSetCookieRawValues(sRot), REFRESH_COOKIE_NAME).value;
  const t1SuspJwt = (await sRot.json()).data.accessToken;

  ctx.dbGateway.state.users.find((u) => u.id === sSusp.userId).status = 'suspended';
  const suspAttempt = await fetch(`${ctx.baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1', cookie: `${REFRESH_COOKIE_NAME}=${sSusp.refreshCookie.value}` },
  });
  assert.equal(suspAttempt.status, 403);
  assert.equal((await suspAttempt.json()).error.code, 'ACCOUNT_SUSPENDED');
  assert.match(extractSetCookieRawValues(suspAttempt).join(';'), /learnloop_refresh=;/i);

  // Verify T1 row in DB is revoked (not left active!) and both T1 refresh & Bearer JWT are denied
  const t1DbRow = ctx.dbGateway.state.authSessions.find(
    (x) => Buffer.compare(x.refresh_token_hash, hashOpaqueTokenSha256(t1SuspCookie)) === 0,
  );
  assert.equal(t1DbRow.status, 'revoked');
  assert.equal(t1DbRow.revoke_reason, 'ACCOUNT_INACTIVE');

  const t1AfterSusp = await fetch(`${ctx.baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1', cookie: `${REFRESH_COOKIE_NAME}=${t1SuspCookie}` },
  });
  assert.notEqual(t1AfterSusp.status, 200);

  const jwtAfterSusp = await fetch(`${ctx.baseUrl}/api/v1/me/contexts`, {
    headers: { authorization: `Bearer ${t1SuspJwt}` },
  });
  assert.equal(jwtAfterSusp.status, 403);
  assert.equal((await jwtAfterSusp.json()).error.code, 'ACCOUNT_SUSPENDED');
});

test('[IN-MEMORY MOCK HTTP] HTTP: logout limit on /logout & /logout-all, standard authenticated rate limit on /me/contexts (IP & user isolation), and store saturation fail-closed', async (t) => {
  // 1. logout limit /logout & /logout-all + standard authenticated rate limit /me/contexts per-user & per-IP limits
  const ctx = await startTestHttpServer({
    rateLimitOverrides: {
      logoutIpLimit: 2,
      logoutAllIpLimit: 2,
      meContextsUserLimit: 2,
      meContextsIpLimit: 4,
    },
  });
  t.after(() => ctx.close());

  const uA = await registerVerifyAndLogin(ctx, { email: 'rl-a@example.com' });
  const uB = await registerVerifyAndLogin(ctx, { email: 'rl-b@example.com' });

  // GET /me/contexts standard authenticated rate limit: User A hits user limit=2 -> 3rd hit 429 even with spoofed query/header!
  for (let i = 0; i < 2; i += 1) {
    const okA = await fetch(`${ctx.baseUrl}/api/v1/me/contexts?userId=9999`, {
      headers: {
        authorization: `Bearer ${uA.accessToken}`,
        'x-user-id': String(uB.userId),
      },
    });
    assert.equal(okA.status, 200);
  }
  const overA = await fetch(`${ctx.baseUrl}/api/v1/me/contexts?userId=9999`, {
    headers: {
      authorization: `Bearer ${uA.accessToken}`,
      'x-user-id': String(uB.userId),
      'x-forwarded-for': '203.0.113.88',
    },
  });
  assert.equal(overA.status, 429);
  assert.ok(overA.headers.get('retry-after'));
  assert.equal((await overA.json()).error.code, 'RATE_LIMIT_EXCEEDED');

  // User B on SAME IP is NOT affected by User A's user-scoped limit (consumes 4th IP slot)!
  const okB = await fetch(`${ctx.baseUrl}/api/v1/me/contexts`, {
    headers: { authorization: `Bearer ${uB.accessToken}` },
  });
  assert.equal(okB.status, 200);

  // 5th request from same IP hits meContextsIpLimit=4 even for User B
  const ipOverB = await fetch(`${ctx.baseUrl}/api/v1/me/contexts`, {
    headers: { authorization: `Bearer ${uB.accessToken}` },
  });
  assert.equal(ipOverB.status, 429);
  assert.equal((await ipOverB.json()).error.code, 'RATE_LIMIT_EXCEEDED');

  // POST /logout logout limit: under=200, at=200, over=429
  const lo1 = await fetch(`${ctx.baseUrl}/api/v1/auth/logout`, {
    method: 'POST',
    headers: { origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1' },
  });
  assert.equal(lo1.status, 200);
  const lo2 = await fetch(`${ctx.baseUrl}/api/v1/auth/logout`, {
    method: 'POST',
    headers: { origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1' },
  });
  assert.equal(lo2.status, 200);
  const lo3 = await fetch(`${ctx.baseUrl}/api/v1/auth/logout`, {
    method: 'POST',
    headers: { origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1' },
  });
  assert.equal(lo3.status, 429);
  assert.ok(lo3.headers.get('retry-after'));
  assert.equal((await lo3.json()).error.code, 'RATE_LIMIT_EXCEEDED');

  // POST /logout-all logout limit: under=200, at=200 (after re-login), over=429
  const uC = await registerVerifyAndLogin(ctx, { email: 'rl-c@example.com' });
  const la1 = await fetch(`${ctx.baseUrl}/api/v1/auth/logout-all`, {
    method: 'POST',
    headers: { authorization: `Bearer ${uC.accessToken}`, origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1' },
  });
  assert.equal(la1.status, 200);
  const uC2 = await registerVerifyAndLogin(ctx, { email: 'rl-c2@example.com' });
  const la2 = await fetch(`${ctx.baseUrl}/api/v1/auth/logout-all`, {
    method: 'POST',
    headers: { authorization: `Bearer ${uC2.accessToken}`, origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1' },
  });
  assert.equal(la2.status, 200);
  const la3 = await fetch(`${ctx.baseUrl}/api/v1/auth/logout-all`, {
    method: 'POST',
    headers: { authorization: `Bearer ${uC2.accessToken}`, origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1' },
  });
  assert.equal(la3.status, 429);
  assert.ok(la3.headers.get('retry-after'));
  assert.equal((await la3.json()).error.code, 'RATE_LIMIT_EXCEEDED');

  // 2. HTTP Saturated Store (maxEntries = 2): key #3 fails closed 429 without evicting active keys!
  const satCtx = await startTestHttpServer({
    maxRateLimitEntries: 2,
    rateLimitOverrides: { loginIpLimit: 100, loginIpEmailLimit: 10 },
  });
  t.after(() => satCtx.close());

  for (const email of ['cap1@example.com', 'cap2@example.com']) {
    const r = await fetch(`${satCtx.baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1' },
      body: JSON.stringify({ email, password: 'WrongPasswordButValidLength15!' }),
    });
    assert.equal(r.status, 401);
  }
  const cap3 = await fetch(`${satCtx.baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1' },
    body: JSON.stringify({ email: 'cap3@example.com', password: 'WrongPasswordButValidLength15!' }),
  });
  assert.equal(cap3.status, 429);
  assert.equal((await cap3.json()).error.code, 'RATE_LIMIT_EXCEEDED');

  // Active key cap1 still preserved & accepted (not evicted)
  const cap1Retry = await fetch(`${satCtx.baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1' },
    body: JSON.stringify({ email: 'cap1@example.com', password: 'WrongPasswordButValidLength15!' }),
  });
  assert.equal(cap1Retry.status, 401);
});

test('[IN-MEMORY MOCK HTTP & PURE UNIT] Zero foreign lock on /logout-all mismatch, concurrent reset serialization, confirmPasswordReset precedence & audit timestamp fail-closed', async (t) => {
  const ctx = await startTestHttpServer();
  t.after(() => ctx.close());

  const userA = await registerVerifyAndLogin(ctx, { email: 'f7-a@example.com' });
  const userB = await registerVerifyAndLogin(ctx, { email: 'f7-b@example.com' });

  // : Foreign cookie mismatch on /logout-all takes ZERO DB locks and ZERO DB writes!
  ctx.dbGateway.lockTrace.length = 0;
  const mismatch = await fetch(`${ctx.baseUrl}/api/v1/auth/logout-all`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${userA.accessToken}`,
      origin: ALLOWED_ORIGIN,
      'x-csrf-protection': '1',
      cookie: `${REFRESH_COOKIE_NAME}=${userB.refreshCookie.value}`,
    },
  });
  assert.equal(mismatch.status, 403);
  assert.equal((await mismatch.json()).error.code, 'FORBIDDEN');
  assert.equal(ctx.dbGateway.lockTrace.filter((e) => e.lockMode !== 'NONE').length, 0);

  // Expired/revoked same-user cookie on /logout-all still revokes all and locks users FOR UPDATE -> auth_sessions FOR UPDATE
  ctx.dbGateway.lockTrace.length = 0;
  await fetch(`${ctx.baseUrl}/api/v1/auth/logout`, {
    method: 'POST',
    headers: { origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1', cookie: `${REFRESH_COOKIE_NAME}=${userA.refreshCookie.value}` },
  });
  const uA2 = await fetch(`${ctx.baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1' },
    body: JSON.stringify({ email: 'f7-a@example.com', password: VALID_TEST_PASSWORD }),
  });
  const jwtA2 = (await uA2.json()).data.accessToken;

  ctx.dbGateway.lockTrace.length = 0;
  const logoutAllWithRevokedOwnCookie = await fetch(`${ctx.baseUrl}/api/v1/auth/logout-all`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${jwtA2}`,
      origin: ALLOWED_ORIGIN,
      'x-csrf-protection': '1',
      cookie: `${REFRESH_COOKIE_NAME}=${userA.refreshCookie.value}`,
    },
  });
  assert.equal(logoutAllWithRevokedOwnCookie.status, 200);
  const logoutAllLocks = ctx.dbGateway.lockTrace.filter((e) => e.lockMode === 'FOR_UPDATE').map((e) => e.table);
  assert.deepEqual(logoutAllLocks, ['users', 'auth_sessions']);

  // : Concurrent password-reset/request locks users FOR UPDATE -> user_security_tokens ORDER BY id ASC FOR UPDATE
  ctx.dbGateway.lockTrace.length = 0;
  const [rrA, rrB] = await Promise.all([
    fetch(`${ctx.baseUrl}/api/v1/auth/password-reset/request`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'f7-b@example.com' }),
    }),
    fetch(`${ctx.baseUrl}/api/v1/auth/password-reset/request`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'f7-b@example.com' }),
    }),
  ]);
  assert.equal(rrA.status, 202);
  assert.equal(rrB.status, 202);
  assert.equal(ctx.dbGateway.lockTrace.some((e) => e.table === 'users' && e.lockMode === 'FOR_SHARE'), false);
  const resetReqForUpdates = ctx.dbGateway.lockTrace.filter((e) => e.lockMode === 'FOR_UPDATE').map((e) => e.table);
  assert.deepEqual(resetReqForUpdates, ['users', 'user_security_tokens', 'users', 'user_security_tokens']);

  // : confirmPasswordReset error precedence (401 INVALID_RESET_TOKEN BEFORE 422 WEAK_OR_BLOCKED_PASSWORD)
  // 1) Invalid bogus token + weak password -> 401 INVALID_RESET_TOKEN
  const bogusWeak = await fetch(`${ctx.baseUrl}/api/v1/auth/password-reset/confirm`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token: generateOpaqueRefreshToken(), newPassword: 'short' }),
  });
  assert.equal(bogusWeak.status, 401);
  assert.equal((await bogusWeak.json()).error.code, 'INVALID_RESET_TOKEN');

  // 2) Valid token + weak password -> 422 WEAK_OR_BLOCKED_PASSWORD (and token stays unconsumed!)
  const latestResetToken = ctx.mailer.consumeLatestTokenForEmailForTest('f7-b@example.com', 'password_reset');
  assert.ok(latestResetToken);
  const validWeak = await fetch(`${ctx.baseUrl}/api/v1/auth/password-reset/confirm`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token: latestResetToken, newPassword: 'short' }),
  });
  assert.equal(validWeak.status, 422);
  assert.equal((await validWeak.json()).error.code, 'WEAK_OR_BLOCKED_PASSWORD');

  // 3) Valid token + valid strong password -> 200 OK
  const validStrong = await fetch(`${ctx.baseUrl}/api/v1/auth/password-reset/confirm`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token: latestResetToken, newPassword: NEW_TEST_PASSWORD }),
  });
  assert.equal(validStrong.status, 200);

  // 4) Used token + weak password -> 401 INVALID_RESET_TOKEN
  const usedWeak = await fetch(`${ctx.baseUrl}/api/v1/auth/password-reset/confirm`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token: latestResetToken, newPassword: 'short' }),
  });
  assert.equal(usedWeak.status, 401);
  assert.equal((await usedWeak.json()).error.code, 'INVALID_RESET_TOKEN');

  // 5) Expired token + weak password -> 401 INVALID_RESET_TOKEN
  const expiredCtx = await startTestHttpServer();
  t.after(() => expiredCtx.close());
  const expiredRawTok = generateOpaqueRefreshToken();
  expiredCtx.dbGateway.state.users.push({
    id: 1,
    public_id: 'usr-exp-1',
    email_normalized: 'exp@example.com',
    email_display: 'exp@example.com',
    display_name: 'Exp User',
    status: 'active',
    token_version: '1',
    deletion_source: 'none',
    created_at: new Date(),
    updated_at: new Date(),
  });
  expiredCtx.dbGateway.state.userSecurityTokens.push({
    id: 1,
    user_id: 1,
    token_purpose: 'password_reset',
    token_hash: hashOpaqueTokenSha256(expiredRawTok),
    expires_at: new Date(Date.now() - 60_000),
    consumed_at: null,
    revoked_at: null,
    created_at: new Date(Date.now() - 120_000),
  });
  const expiredWeak = await fetch(`${expiredCtx.baseUrl}/api/v1/auth/password-reset/confirm`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token: expiredRawTok, newPassword: 'short' }),
  });
  assert.equal(expiredWeak.status, 401);
  assert.equal((await expiredWeak.json()).error.code, 'INVALID_RESET_TOKEN');

  // : AuditWriter fail-closed against caller-supplied createdAt; SQL relies solely on UTC_TIMESTAMP(3)
  const auditWriter = createAuditWriter();
  let capturedAuditSql = null;
  const captureTx = {
    async execute(sql) {
      capturedAuditSql = sql;
      return [{ insertId: 1, affectedRows: 1 }];
    },
  };
  await assert.rejects(
    () =>
      auditWriter.record({
        tx: captureTx,
        actionCode: 'TEST_EVENT',
        targetType: 'user',
        targetRef: 'usr-1',
        createdAt: new Date(),
      }),
    (err) => err.statusCode === 500 && err.code === 'INTERNAL_ERROR',
  );
  await auditWriter.record({
    tx: captureTx,
    actionCode: 'TEST_EVENT',
    targetType: 'user',
    targetRef: 'usr-1',
  });
  assert.equal(capturedAuditSql.includes('created_at'), false);
});

// ============================================================================
// GROUP E: SELF-REVIEW EDGE CASES, CONCURRENCY & CONTRACT VERIFICATION
// ============================================================================

test('[IN-MEMORY MOCK HTTP] GROUP E1 (MAIL-01/02): disabled mailer behavior, committed delivery failures, and verification resend recovery', async (t) => {
  // Disabled Mailer requests must not mutate identity or token state.
  const disabledCtx = await startTestHttpServer({ mailerMode: 'disabled' });
  t.after(() => disabledCtx.close());

  const concurrentRequests = [];
  for (let i = 0; i < 5; i += 1) {
    concurrentRequests.push(
      fetch(`${disabledCtx.baseUrl}/api/v1/auth/register`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: `conc-disabled-${i}@example.com`,
          password: VALID_TEST_PASSWORD,
          displayName: `User ${i}`,
        }),
      }),
    );
    concurrentRequests.push(
      fetch(`${disabledCtx.baseUrl}/api/v1/auth/password-reset/request`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: `conc-disabled-${i}@example.com` }),
      }),
    );
  }
  const responses = await Promise.all(concurrentRequests);
  for (let i = 0; i < responses.length; i += 2) {
    assert.equal(responses[i].status, 503);
    assert.equal((await responses[i].json()).error.code, 'SERVICE_UNAVAILABLE');
    assert.equal(responses[i + 1].status, 202);
    assert.deepEqual((await responses[i + 1].json()).data, { accepted: true });
  }
  assert.equal(disabledCtx.dbGateway.state.users.length, 0);
  assert.equal(disabledCtx.dbGateway.state.credentials.length, 0);
  assert.equal(disabledCtx.dbGateway.state.platformRoleGrants.length, 0);
  assert.equal(disabledCtx.dbGateway.state.userSecurityTokens.length, 0);
  assert.equal(disabledCtx.dbGateway.state.accountStatusHistory.length, 0);
  assert.equal(disabledCtx.dbGateway.state.auditLogs.length, 0);

  const resendDisabled = await fetch(`${disabledCtx.baseUrl}/api/v1/auth/verify-email/resend`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'not-created@example.com' }),
  });
  assert.equal(resendDisabled.status, 202);
  assert.deepEqual((await resendDisabled.json()).data, { accepted: true });
  assert.equal(disabledCtx.dbGateway.state.userSecurityTokens.length, 0);

  // 2. Delivery sink failure inside createInMemoryTestMailer leaves outbox & deliverySink empty (no phantom success record)
  const sinkLogs = [];
  const brokenSinkMailer = createInMemoryTestMailer({
    logger: {
      info: (msg, meta) => sinkLogs.push({ msg, meta }),
      warn() {},
      error() {},
      debug() {},
    },
    testDeliverySink() {
      throw new Error('Simulated sink delivery failure for ?token=super-secret-one-time');
    },
  });
  await assert.rejects(
    () =>
      brokenSinkMailer.sendVerificationEmail({
        toEmail: 'sink-fail@example.com',
        publicActionRef: 'req-sink-1',
        oneTimeToken: 'raw-tok-abc-123456',
      }),
    /Simulated sink delivery failure/,
  );
  assert.equal(brokenSinkMailer.getOutbox().length, 0);
  assert.equal(brokenSinkMailer.getDeliverySinkForTest().length, 0);
  assert.equal(sinkLogs.length, 0);

  // Enabled Mailer failure keeps the registration response successful and the committed token recoverable via resend.
  let failFirstVerificationDelivery = true;
  let failNextVerificationDelivery = false;
  let undeliveredVerificationToken = null;
  let failedResendToken = null;
  const verificationLogLines = [];
  const regFailCtx = await startTestHttpServer({
    loggerOverride: createLogger({ level: 'error', sink: (line) => verificationLogLines.push(line) }),
    mailerOverride: createInMemoryTestMailer({
      logger: createSpyLogger(),
      testDeliverySink(rec) {
        if (rec.kind === 'email_verification' && failFirstVerificationDelivery) {
          failFirstVerificationDelivery = false;
          undeliveredVerificationToken = rec.oneTimeToken;
          throw new Error(`SMTP failure recipient=stranded-pending@example.com token=${rec.oneTimeToken}`);
        }
        if (rec.kind === 'email_verification' && failNextVerificationDelivery) {
          failNextVerificationDelivery = false;
          failedResendToken = rec.oneTimeToken;
          throw new Error(`SMTP failure recipient=${rec.toEmail} token=${rec.oneTimeToken}`);
        }
      },
    }),
  });
  t.after(() => regFailCtx.close());

  const failedReg = await fetch(`${regFailCtx.baseUrl}/api/v1/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      email: 'stranded-pending@example.com',
      password: VALID_TEST_PASSWORD,
      displayName: 'Stranded Pending',
    }),
  });
  assert.equal(failedReg.status, 201);
  const failedRegBody = await failedReg.json();
  assert.equal(failedRegBody.data.user.status, 'pending_verification');
  assert.equal(failedRegBody.data.verificationEmail, 'queued'); // never reported as sent, and the failure is not revealed
  assert.equal(verificationLogLines.length, 1);
  assert.equal(JSON.parse(verificationLogLines[0]).context.incidentCode, 'AUTH_VERIFICATION_DELIVERY_FAILED');
  assert.equal(regFailCtx.dbGateway.state.users.length, 1);
  assert.equal(regFailCtx.dbGateway.state.users[0].status, 'pending_verification');
  assert.equal(regFailCtx.dbGateway.state.userSecurityTokens.length, 1);
  assert.equal(Buffer.compare(
    regFailCtx.dbGateway.state.userSecurityTokens[0].token_hash,
    hashOpaqueTokenSha256(undeliveredVerificationToken),
  ), 0);
  const resendResponse = await fetch(`${regFailCtx.baseUrl}/api/v1/auth/verify-email/resend`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: ' STRANDED-PENDING@EXAMPLE.COM ' }),
  });
  assert.equal(resendResponse.status, 202, verificationLogLines.join('\n'));
  assert.deepEqual((await resendResponse.json()).data, { accepted: true });
  const verificationTokens = regFailCtx.dbGateway.state.userSecurityTokens
    .filter((token) => token.token_purpose === 'email_verification');
  assert.equal(verificationTokens.length, 2);
  assert.ok(verificationTokens[0].revoked_at instanceof Date);
  assert.equal(verificationTokens[1].revoked_at, null);
  const resentToken = regFailCtx.mailer.consumeLatestTokenForEmailForTest(
    'stranded-pending@example.com',
    'email_verification',
  );
  assert.ok(resentToken);
  assert.equal(Buffer.compare(verificationTokens[1].token_hash, hashOpaqueTokenSha256(resentToken)), 0);
  assert.equal(regFailCtx.dbGateway.state.auditLogs.filter((entry) => entry.params[3] === 'AUTH_EMAIL_VERIFICATION_RESEND').length, 1);

  failNextVerificationDelivery = true;
  const failedResend = await fetch(`${regFailCtx.baseUrl}/api/v1/auth/verify-email/resend`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'stranded-pending@example.com' }),
  });
  assert.equal(failedResend.status, 202);
  assert.deepEqual((await failedResend.json()).data, { accepted: true });
  const afterFailedResend = regFailCtx.dbGateway.state.userSecurityTokens
    .filter((token) => token.token_purpose === 'email_verification');
  assert.equal(afterFailedResend.length, 3);
  assert.ok(afterFailedResend[1].revoked_at instanceof Date);
  assert.equal(afterFailedResend[2].revoked_at, null);
  assert.equal(Buffer.compare(afterFailedResend[2].token_hash, hashOpaqueTokenSha256(failedResendToken)), 0);
  assert.equal(verificationLogLines.length, 2);
  assert.equal(JSON.parse(verificationLogLines[1]).context.incidentCode, 'AUTH_VERIFICATION_RESEND_DELIVERY_FAILED');
  assert.doesNotMatch(verificationLogLines.join('\n'), /stranded-pending@example\.com|SMTP failure/);
  assert.doesNotMatch(verificationLogLines.join('\n'), new RegExp(undeliveredVerificationToken));
  assert.doesNotMatch(verificationLogLines.join('\n'), new RegExp(failedResendToken));

  // A repeat registration answers like a new one and sends a pending account its message again.
  const retryReg = await fetch(`${regFailCtx.baseUrl}/api/v1/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      email: 'stranded-pending@example.com',
      password: VALID_TEST_PASSWORD,
      displayName: 'Stranded Pending',
    }),
  });
  assert.equal(retryReg.status, 201);
  const retryBody = (await retryReg.json()).data;
  assert.equal(retryBody.user.status, 'pending_verification');
  assert.equal(retryBody.verificationEmail, 'queued');
  assert.equal(regFailCtx.dbGateway.state.users.filter((user) => user.email_normalized === 'stranded-pending@example.com').length, 1);
});

test('[IN-MEMORY MOCK] MAIL-03: resend enumeration safety, serialized requests, and delivery failure preserve one active token', async (t) => {
  const ctx = await startTestHttpServer({
    dbOptions: { serializeTransactions: true },
    mailerOverride: {
      mode: 'console_mock',
      async sendVerificationEmail() {
        return { accepted: true };
      },
      async sendPasswordResetEmail() {
        return { accepted: true };
      },
    },
  });
  t.after(() => ctx.close());

  const makeUser = (id, email, status) => ({
    id,
    public_id: randomUUID(),
    email_normalized: email,
    email_display: email,
    display_name: `Resend ${id}`,
    status,
    token_version: '1',
    deletion_source: 'none',
    email_verified_at: status === 'active' ? new Date() : null,
    created_at: new Date(),
    updated_at: new Date(),
  });
  ctx.dbGateway.state.users.push(
    makeUser(801, 'resend-pending@example.com', 'pending_verification'),
    makeUser(802, 'resend-active@example.com', 'active'),
    makeUser(803, 'resend-suspended@example.com', 'suspended'),
  );

  for (const email of [
    'unknown-resend@example.com',
    'resend-active@example.com',
    'resend-suspended@example.com',
  ]) {
    const response = await fetch(`${ctx.baseUrl}/api/v1/auth/verify-email/resend`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    assert.equal(response.status, 202);
    assert.deepEqual((await response.json()).data, { accepted: true });
  }
  assert.equal(ctx.dbGateway.state.userSecurityTokens.length, 0);
  assert.equal(ctx.dbGateway.state.auditLogs.length, 0);

  const concurrent = await Promise.all([
    fetch(`${ctx.baseUrl}/api/v1/auth/verify-email/resend`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'resend-pending@example.com' }),
    }),
    fetch(`${ctx.baseUrl}/api/v1/auth/verify-email/resend`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'RESEND-PENDING@EXAMPLE.COM' }),
    }),
  ]);
  assert.deepEqual(concurrent.map((response) => response.status), [202, 202]);
  assert.equal(ctx.dbGateway.state.userSecurityTokens.length, 2);
  assert.equal(ctx.dbGateway.state.userSecurityTokens.filter((token) => token.revoked_at === null).length, 1);
  assert.equal(ctx.dbGateway.state.auditLogs.filter((entry) => entry.params[3] === 'AUTH_EMAIL_VERIFICATION_RESEND').length, 2);

  const lockTransactions = new Map();
  for (const entry of ctx.dbGateway.lockTrace) {
    if (!lockTransactions.has(entry.txId)) lockTransactions.set(entry.txId, []);
    lockTransactions.get(entry.txId).push(entry);
  }
  const issuanceLocks = [...lockTransactions.values()].filter((entries) =>
    entries.some((entry) => entry.sql.includes("token_purpose = 'email_verification' ORDER BY id ASC FOR UPDATE")),
  );
  assert.equal(issuanceLocks.length, 2);
  for (const entries of issuanceLocks) {
    const parentLockIndex = entries.findIndex((entry) => entry.table === 'users' && entry.lockMode === 'FOR_UPDATE');
    const childLockIndex = entries.findIndex((entry) => entry.table === 'user_security_tokens' && entry.lockMode === 'FOR_UPDATE');
    assert.ok(parentLockIndex >= 0 && childLockIndex > parentLockIndex);
    assert.match(entries[childLockIndex].sql, /ORDER BY id ASC FOR UPDATE/);
  }
});

test('[IN-MEMORY MOCK] Lazy revocation audit covers inactive, stale, combined, zero-row, and audit rollback cases', async (t) => {
  const ctx = await startTestHttpServer();
  t.after(() => ctx.close());
  let nextUserId = 810;

  async function addFamily({ status, tokenVersion, reason, expectedCode }) {
    const userId = nextUserId++;
    const familyId = randomUUID();
    const email = `lazy-${userId}@example.com`;
    ctx.dbGateway.state.users.push({
      id: userId,
      public_id: randomUUID(),
      email_normalized: email,
      email_display: email,
      display_name: 'Lazy Revocation',
      status,
      token_version: tokenVersion,
      deletion_source: 'none',
      email_verified_at: new Date(),
      created_at: new Date(),
      updated_at: new Date(),
    });
    const presentedToken = generateOpaqueRefreshToken();
    const sessionIds = [];
    for (let i = 0; i < 2; i += 1) {
      const rawToken = i === 0 ? presentedToken : generateOpaqueRefreshToken();
      const id = ctx.dbGateway.state.nextIds.sessions++;
      sessionIds.push(id);
      ctx.dbGateway.state.authSessions.push({
        id,
        user_id: userId,
        token_family_id: familyId,
        refresh_token_hash: hashOpaqueTokenSha256(rawToken),
        token_version_snapshot: '1',
        status: 'active',
        replaced_by_session_id: null,
        rotated_at: null,
        grace_hit_count: 0,
        user_agent_summary: null,
        ip_prefix: null,
        idle_expires_at: new Date(Date.now() + 60_000),
        absolute_expires_at: new Date(Date.now() + 60_000),
        revoked_at: null,
        revoke_reason: null,
        created_at: new Date(),
      });
    }
    await assert.rejects(
      () => ctx.authRepository.rotateRefreshSession({
        presentedTokenHash: hashOpaqueTokenSha256(presentedToken),
        newRefreshTokenHash: hashOpaqueTokenSha256(generateOpaqueRefreshToken()),
        idleTtlSeconds: 3600,
        userAgentSummary: null,
        ipPrefix: null,
        requestId: randomUUID(),
        now: new Date(),
      }),
      (error) => error.code === expectedCode,
    );
    assert.ok(sessionIds.every((id) => ctx.dbGateway.state.authSessions.find((row) => row.id === id).status === 'revoked'));
    const audit = ctx.dbGateway.state.auditLogs.filter((entry) => entry.params[3] === 'AUTH_SESSION_LAZY_REVOKED').at(-1);
    assert.ok(audit);
    assert.equal(audit.params[1], userId);
    assert.equal(audit.params[4], 'auth_session');
    assert.equal(audit.params[5], familyId);
    assert.equal(audit.params[6], 'denied');
    const metadata = JSON.parse(audit.params[8]);
    assert.deepEqual(metadata, { reason, revokedSessionCount: 2 });
    assert.equal(JSON.stringify(metadata).includes(email), false);
    assert.equal(JSON.stringify(metadata).includes(presentedToken), false);
  }

  await addFamily({ status: 'suspended', tokenVersion: '1', reason: 'ACCOUNT_INACTIVE', expectedCode: 'ACCOUNT_SUSPENDED' });
  await addFamily({ status: 'active', tokenVersion: '2', reason: 'TOKEN_VERSION_STALE', expectedCode: 'TOKEN_VERSION_STALE' });
  await addFamily({ status: 'suspended', tokenVersion: '2', reason: 'ACCOUNT_INACTIVE_AND_TOKEN_VERSION_STALE', expectedCode: 'ACCOUNT_SUSPENDED' });

  const zeroRowCtx = await startTestHttpServer({
    dbOptions: { sessionRevocationAffectedRowsOverride: 0 },
  });
  t.after(() => zeroRowCtx.close());
  zeroRowCtx.dbGateway.state.users.push({
    id: 820,
    public_id: randomUUID(),
    email_normalized: 'lazy-zero@example.com',
    email_display: 'lazy-zero@example.com',
    display_name: 'Lazy Zero',
    status: 'suspended',
    token_version: '1',
    deletion_source: 'none',
    email_verified_at: new Date(),
    created_at: new Date(),
    updated_at: new Date(),
  });
  const zeroToken = generateOpaqueRefreshToken();
  zeroRowCtx.dbGateway.state.authSessions.push({
    id: 1,
    user_id: 820,
    token_family_id: randomUUID(),
    refresh_token_hash: hashOpaqueTokenSha256(zeroToken),
    token_version_snapshot: '1',
    status: 'active',
    replaced_by_session_id: null,
    rotated_at: null,
    grace_hit_count: 0,
    idle_expires_at: new Date(Date.now() + 60_000),
    absolute_expires_at: new Date(Date.now() + 60_000),
    revoked_at: null,
  });
  await assert.rejects(() => zeroRowCtx.authRepository.rotateRefreshSession({
    presentedTokenHash: hashOpaqueTokenSha256(zeroToken),
    newRefreshTokenHash: hashOpaqueTokenSha256(generateOpaqueRefreshToken()),
    idleTtlSeconds: 3600,
    requestId: randomUUID(),
    now: new Date(),
  }), (error) => error.code === 'ACCOUNT_SUSPENDED');
  assert.equal(zeroRowCtx.dbGateway.state.auditLogs.filter((entry) => entry.params[3] === 'AUTH_SESSION_LAZY_REVOKED').length, 0);

  const rollbackCtx = await startTestHttpServer({
    dbOptions: {
      async onExecuteFault({ sql }) {
        if (sql.startsWith('INSERT INTO audit_logs')) throw new Error('Synthetic audit insert failure');
        return null;
      },
    },
  });
  t.after(() => rollbackCtx.close());
  rollbackCtx.dbGateway.state.users.push({
    id: 821,
    public_id: randomUUID(),
    email_normalized: 'lazy-rollback@example.com',
    email_display: 'lazy-rollback@example.com',
    display_name: 'Lazy Rollback',
    status: 'suspended',
    token_version: '1',
    deletion_source: 'none',
    email_verified_at: new Date(),
    created_at: new Date(),
    updated_at: new Date(),
  });
  const rollbackToken = generateOpaqueRefreshToken();
  rollbackCtx.dbGateway.state.authSessions.push({
    id: 1,
    user_id: 821,
    token_family_id: randomUUID(),
    refresh_token_hash: hashOpaqueTokenSha256(rollbackToken),
    token_version_snapshot: '1',
    status: 'active',
    replaced_by_session_id: null,
    rotated_at: null,
    grace_hit_count: 0,
    idle_expires_at: new Date(Date.now() + 60_000),
    absolute_expires_at: new Date(Date.now() + 60_000),
    revoked_at: null,
  });
  await assert.rejects(() => rollbackCtx.authRepository.rotateRefreshSession({
    presentedTokenHash: hashOpaqueTokenSha256(rollbackToken),
    newRefreshTokenHash: hashOpaqueTokenSha256(generateOpaqueRefreshToken()),
    idleTtlSeconds: 3600,
    requestId: randomUUID(),
    now: new Date(),
  }), /Synthetic audit insert failure/);
  assert.equal(rollbackCtx.dbGateway.state.authSessions[0].status, 'active');
  assert.equal(rollbackCtx.dbGateway.state.auditLogs.length, 0);
});

test('[PURE UNIT & IN-MEMORY MOCK HTTP] Default 23 isolated stores including Personal Growth standard authenticated rate limit, approved Platform Admin and Account Closure separate IP/actor stores, real 60/15m /logout limit, unauth /me/contexts isolation, concurrent saturation & timer cleanup', async (t) => {
  // 1. Verify default createAuthRateLimiters creates 23 independent BoundedMemoryStores (10,000 maxEntries each)
  const defaultLimiters = createAuthRateLimiters();
  try {
    assert.equal(defaultLimiters.trackedStores.length, 27);
    assert.equal(new Set(defaultLimiters.trackedStores).size, 27);
    for (const store of defaultLimiters.trackedStores) {
      assert.equal(store instanceof BoundedMemoryStore, true);
      assert.equal(store.maxEntries, 10_000);
    }
  } finally {
    await defaultLimiters.shutdown();
  }

  // 2. Verify REAL HTTP default thresholds (NO rateLimitOverrides!): /logout 60/15m IP, /logout-all 60/15m IP, /me/contexts 300/IP + 120/user
  const defaultCtx = await startTestHttpServer({
    extraMount(apiApp, { rateLimiters }) {
      // Simulate misordered route missing authenticateMiddleware before meContextsUser
      apiApp.get('/api/v1/test/misordered-user-rl', rateLimiters.meContextsUser, (req, res) => {
        res.status(200).json({ data: { unexpected: true } });
      });
    },
  });
  t.after(() => defaultCtx.close());

  const user = await registerVerifyAndLogin(defaultCtx, { email: 'default-rl@example.com' });

  // Misordered meContextsUser without req.auth fails closed 401 and inserts ZERO entries into meContextsUser store
  const misorderedRes = await fetch(`${defaultCtx.baseUrl}/api/v1/test/misordered-user-rl`);
  assert.equal(misorderedRes.status, 401);
  assert.equal((await misorderedRes.json()).error.code, 'UNAUTHORIZED');

  // Invalid Bearer on /me/contexts fails authenticateMiddleware BEFORE meContextsUser bucket
  const badBearerRes = await fetch(`${defaultCtx.baseUrl}/api/v1/me/contexts`, {
    headers: { authorization: 'Bearer bogus.jwt.token' },
  });
  assert.equal(badBearerRes.status, 401);
  const userStore = defaultCtx.rateLimiters.trackedStores[14];
  assert.equal(userStore.getActiveEntryCount(), 0);

  // Authenticated /me/contexts exposes draft-8 policy 300 (IP) & 120 (User) and only counts valid auth user
  const meOk = await fetch(`${defaultCtx.baseUrl}/api/v1/me/contexts`, {
    headers: { authorization: `Bearer ${user.accessToken}` },
  });
  assert.equal(meOk.status, 200);
  const mePolicy = meOk.headers.get('ratelimit-policy') || '';
  assert.match(mePolicy, /q=300;\s*w=900/);
  assert.match(mePolicy, /q=120;\s*w=900/);
  assert.equal(userStore.getActiveEntryCount(), 1);

  // Default /logout-all reports 60-in-15min policy header
  const laDefault = await fetch(`${defaultCtx.baseUrl}/api/v1/auth/logout-all`, {
    method: 'POST',
    headers: { authorization: `Bearer ${user.accessToken}`, origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1' },
  });
  assert.equal(laDefault.status, 200);
  assert.match(laDefault.headers.get('ratelimit-policy') || '', /q=60;\s*w=900/);

  // Real default 60/15m IP exhaustion on /logout: 60 calls pass, 61st returns 429 RATE_LIMIT_EXCEEDED
  for (let i = 0; i < 60; i += 1) {
    const r = await fetch(`${defaultCtx.baseUrl}/api/v1/auth/logout`, {
      method: 'POST',
      headers: { origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1' },
    });
    assert.equal(r.status, 200);
    if (i === 0) {
      assert.match(r.headers.get('ratelimit-policy') || '', /q=60;\s*w=900/);
    }
  }
  const logout61 = await fetch(`${defaultCtx.baseUrl}/api/v1/auth/logout`, {
    method: 'POST',
    headers: { origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1' },
  });
  assert.equal(logout61.status, 429);
  assert.equal((await logout61.json()).error.code, 'RATE_LIMIT_EXCEEDED');

  // 3. Concurrent Promise.all key insertion at BoundedMemoryStore 10,000 capacity boundary
  const concStore = new BoundedMemoryStore({ maxEntries: 10_000 });
  concStore.init({ windowMs: 60_000, limit: 10 });
  try {
    for (let i = 0; i < 9_995; i += 1) {
      await concStore.increment(`prefill:${i}`);
    }
    assert.equal(concStore.getActiveEntryCount(), 9_995);

    const burstResults = await Promise.all(
      Array.from({ length: 25 }, (_, idx) => concStore.increment(`burst:${idx}`)),
    );
    assert.equal(concStore.getActiveEntryCount(), 10_000);
    const admitted = burstResults.filter((r) => r.totalHits === 1);
    const rejected = burstResults.filter((r) => r.totalHits > 10);
    assert.equal(admitted.length, 5);
    assert.equal(rejected.length, 20);
    assert.equal((await concStore.get('prefill:0'))?.totalHits, 1);
  } finally {
    concStore.shutdown();
  }

  // 4. Automatic background interval timer reclaims expired entries & shutdown clears interval cleanly
  const timerStore = new BoundedMemoryStore({ maxEntries: 2 });
  timerStore.init({ windowMs: 100, limit: 5 });
  try {
    await timerStore.increment('auto-1');
    await timerStore.increment('auto-2');
    assert.equal(timerStore.getActiveEntryCount(), 2);
    await delay(175); // wait for 100ms window expiration + 100ms cleanup interval tick
    assert.equal(timerStore.getActiveEntryCount(), 0);
    const afterTimer = await timerStore.increment('auto-3');
    assert.equal(afterTimer.totalHits, 1);
  } finally {
    timerStore.shutdown();
    assert.equal(timerStore.interval, null);
    assert.equal(timerStore.getActiveEntryCount(), 0);
  }
});

test('[IN-MEMORY MOCK HTTP] GROUP E3: Concurrent same-T0 Promise.all refresh, T1 expiry inside grace & token_version change while T0 rotated', async (t) => {
  // 1. Concurrent Promise.all([refresh(T0), refresh(T0)]) with simulated InnoDB family mutex serialization
  let familyQueue = Promise.resolve();
  const simCtx = await startTestHttpServer({
    dbOptions: {
      async onExecuteFault({ sql }) {
        if (sql.includes('WHERE token_family_id = ? ORDER BY id ASC FOR UPDATE')) {
          const prev = familyQueue;
          let release;
          familyQueue = new Promise((res) => {
            release = res;
          });
          await prev;
          setTimeout(release, 15);
        }
        return null;
      },
    },
  });
  t.after(() => simCtx.close());

  const s0 = await registerVerifyAndLogin(simCtx, { email: 'same-t0@example.com' });
  const [rA, rB] = await Promise.all([
    fetch(`${simCtx.baseUrl}/api/v1/auth/refresh`, {
      method: 'POST',
      headers: { origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1', cookie: `${REFRESH_COOKIE_NAME}=${s0.refreshCookie.value}` },
    }),
    fetch(`${simCtx.baseUrl}/api/v1/auth/refresh`, {
      method: 'POST',
      headers: { origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1', cookie: `${REFRESH_COOKIE_NAME}=${s0.refreshCookie.value}` },
    }),
  ]);
  const statuses = [rA.status, rB.status].sort((a, b) => a - b);
  assert.deepEqual(statuses, [200, 409]);

  // 2a. Stale T0 during <=2s grace when T1 idle_expires_at has expired -> 401 SESSION_EXPIRED + revoke T1
  let idleClockMs = Date.parse('2026-12-01T00:00:00.000Z');
  const shortIdleCtx = await startTestHttpServer({
    configOverrides: { REFRESH_IDLE_TTL_SECONDS: '1' },
    nowFn: () => new Date(idleClockMs),
  });
  t.after(() => shortIdleCtx.close());
  const sIdle = await registerVerifyAndLogin(shortIdleCtx, { email: 't1-idle-grace@example.com' });
  idleClockMs += 200; // Rotate T0 -> T1 at +200ms (T1.idle = +1200ms)
  const rIdle1 = await fetch(`${shortIdleCtx.baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1', cookie: `${REFRESH_COOKIE_NAME}=${sIdle.refreshCookie.value}` },
  });
  assert.equal(rIdle1.status, 200);
  const t1Idle = extractNamedCookiePair(extractSetCookieRawValues(rIdle1), REFRESH_COOKIE_NAME).value;

  idleClockMs += 1100; // +1300ms: inside 2s grace from T0 rotation (1100<=2000), yet past T1.idle (1200ms)!
  const staleAfterT1Idle = await fetch(`${shortIdleCtx.baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1', cookie: `${REFRESH_COOKIE_NAME}=${sIdle.refreshCookie.value}` },
  });
  assert.equal(staleAfterT1Idle.status, 401);
  assert.equal((await staleAfterT1Idle.json()).error.code, 'SESSION_EXPIRED');
  assert.match(extractSetCookieRawValues(staleAfterT1Idle).join(';'), /learnloop_refresh=;/i);
  const t1IdleRow = shortIdleCtx.dbGateway.state.authSessions.find(
    (x) => Buffer.compare(x.refresh_token_hash, hashOpaqueTokenSha256(t1Idle)) === 0,
  );
  assert.equal(t1IdleRow.status, 'revoked');
  assert.equal(t1IdleRow.revoke_reason, 'SESSION_EXPIRED');

  // 2b. Stale T0 during <=2s grace when T1 itself has reached 30d absolute expiry ceiling -> 401 SESSION_EXPIRED + revoke T1
  let clockMs = Date.parse('2026-12-01T00:00:00.000Z');
  const expCtx = await startTestHttpServer({ nowFn: () => new Date(clockMs) });
  t.after(() => expCtx.close());

  const sAbs = await registerVerifyAndLogin(expCtx, { email: 't1-abs-grace@example.com' });
  let curAbsCookie = sAbs.refreshCookie.value;
  // Walk 4 x 6d steps inside 7d idle window cleanly to reach Day 24, then Day 30 - 500ms
  const sixDaysMs = 6 * 24 * 60 * 60 * 1000;
  for (let hop = 0; hop < 4; hop += 1) {
    clockMs += sixDaysMs;
    const hopRes = await fetch(`${expCtx.baseUrl}/api/v1/auth/refresh`, {
      method: 'POST',
      headers: { origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1', cookie: `${REFRESH_COOKIE_NAME}=${curAbsCookie}` },
    });
    assert.equal(hopRes.status, 200);
    curAbsCookie = extractNamedCookiePair(extractSetCookieRawValues(hopRes), REFRESH_COOKIE_NAME).value;
  }
  clockMs += sixDaysMs - 500; // Day 30 - 500ms (still within 6d < 7d idle!)
  const rAbsFinal = await fetch(`${expCtx.baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1', cookie: `${REFRESH_COOKIE_NAME}=${curAbsCookie}` },
  });
  assert.equal(rAbsFinal.status, 200);
  const t1Abs = extractNamedCookiePair(extractSetCookieRawValues(rAbsFinal), REFRESH_COOKIE_NAME).value;

  // Advance +800ms: inside 2s grace window (800ms <= 2000ms), BUT past 30d absolute ceiling (+300ms)!
  clockMs += 800;
  const staleAfterT1Exp = await fetch(`${expCtx.baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1', cookie: `${REFRESH_COOKIE_NAME}=${curAbsCookie}` },
  });
  assert.equal(staleAfterT1Exp.status, 401);
  assert.equal((await staleAfterT1Exp.json()).error.code, 'SESSION_EXPIRED');
  assert.match(extractSetCookieRawValues(staleAfterT1Exp).join(';'), /learnloop_refresh=;/i);
  const t1RowExp = expCtx.dbGateway.state.authSessions.find(
    (x) => Buffer.compare(x.refresh_token_hash, hashOpaqueTokenSha256(t1Abs)) === 0,
  );
  assert.equal(t1RowExp.status, 'revoked');
  assert.equal(t1RowExp.revoke_reason, 'SESSION_EXPIRED');

  // 3. Account token_version increment while T0 already rotated -> stale T0 revokes active T1 (TOKEN_VERSION_STALE)
  clockMs = Date.parse('2026-12-01T00:00:00.000Z');
  const sTv = await registerVerifyAndLogin(expCtx, { email: 'tv-rot@example.com' });
  const rTv = await fetch(`${expCtx.baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1', cookie: `${REFRESH_COOKIE_NAME}=${sTv.refreshCookie.value}` },
  });
  assert.equal(rTv.status, 200);
  const t1Tv = extractNamedCookiePair(extractSetCookieRawValues(rTv), REFRESH_COOKIE_NAME).value;

  expCtx.dbGateway.state.users.find((u) => u.id === sTv.userId).token_version = '2';
  const staleTvRes = await fetch(`${expCtx.baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { origin: ALLOWED_ORIGIN, 'x-csrf-protection': '1', cookie: `${REFRESH_COOKIE_NAME}=${sTv.refreshCookie.value}` },
  });
  assert.equal(staleTvRes.status, 401);
  assert.equal((await staleTvRes.json()).error.code, 'TOKEN_VERSION_STALE');
  const t1TvRow = expCtx.dbGateway.state.authSessions.find(
    (x) => Buffer.compare(x.refresh_token_hash, hashOpaqueTokenSha256(t1Tv)) === 0,
  );
  assert.equal(t1TvRow.status, 'revoked');
  assert.equal(t1TvRow.revoke_reason, 'TOKEN_VERSION_STALE');
});

test('[PURE UNIT] GROUP E4: Calendar rollover rejection on JWT_PREVIOUS_KEY_VALID_UNTIL, expired previous key 401 parity & ttlSeconds bound', async () => {
  const baseBootMs = Date.parse('2026-12-15T12:00:00.000Z');

  // Reject impossible calendar UTC timestamps (no V8 silent Feb 29 -> Mar 1 rollover!)
  for (const invalidUtc of ['2026-02-29T12:00:00Z', '2026-04-31T00:00:00Z']) {
    assert.throws(
      () =>
        parseEnv(
          buildValidConfigEnv({
            JWT_PREVIOUS_KEY_ID: 'k0',
            JWT_PREVIOUS_SIGNING_SECRET: KEY_K2,
            JWT_PREVIOUS_KEY_VALID_UNTIL: invalidUtc,
          }),
          { now: () => new Date(baseBootMs) },
        ),
      /JWT_PREVIOUS_KEY_VALID_UNTIL/i,
    );
    assert.throws(
      () =>
        createJwtService({
          currentKeyId: 'k2',
          currentSigningKeyBase64Url: KEY_K2,
          previousKeyId: 'k1',
          previousSigningKeyBase64Url: KEY_K1,
          previousKeyValidUntilUtc: invalidUtc,
          now: () => new Date(baseBootMs),
        }),
      /previousKeyValidUntilUtc/i,
    );
  }

  // Retired previous key rejects EVEN expired k1 tokens uniformly with 401 UNAUTHORIZED ('Invalid access token')
  const k1PastIssuer = createJwtService({
    currentKeyId: 'k1',
    currentSigningKeyBase64Url: KEY_K1,
    ttlSeconds: 300,
    now: () => new Date(baseBootMs - 2000 * 1000),
  });
  const expiredK1Jwt = (
    await k1PastIssuer.issueAccessToken({
      userPublicId: 'usr-past-1',
      tokenFamilyId: 'fam-past-1',
      tokenVersion: '1',
    })
  ).accessToken;

  const retiredSvc = createJwtService({
    currentKeyId: 'k2',
    currentSigningKeyBase64Url: KEY_K2,
    previousKeyId: 'k1',
    previousSigningKeyBase64Url: KEY_K1,
    ttlSeconds: 300,
    previousKeyValidUntilEpochMs: baseBootMs - 60 * 1000,
    now: () => new Date(baseBootMs),
  });

  // Forged signature + retired previous kid (including expired payload) returns identical 401 UNAUTHORIZED ('Invalid access token')
  const [hdr, pay] = expiredK1Jwt.split('.');
  const forgedExpiredK1 = `${hdr}.${pay}.BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB`;
  const missingKidProbe = await new SignJWT({ fid: 'fam-rot', tv: '1' })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT', kid: 'k-missing' })
    .setIssuer('learnloop-api')
    .setAudience('learnloop-api-v1')
    .setSubject('usr-past-1')
    .setJti(randomUUID())
    .setIssuedAt(Math.floor(baseBootMs / 1000))
    .setExpirationTime(Math.floor(baseBootMs / 1000) + 300)
    .sign(decodeBase64UrlSigningKey32(KEY_K1));
  const activeRetiredK1Probe = await new SignJWT({ fid: 'fam-rot', tv: '1' })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT', kid: 'k1' })
    .setIssuer('learnloop-api')
    .setAudience('learnloop-api-v1')
    .setSubject('usr-past-1')
    .setJti(randomUUID())
    .setIssuedAt(Math.floor(baseBootMs / 1000))
    .setExpirationTime(Math.floor(baseBootMs / 1000) + 300)
    .sign(decodeBase64UrlSigningKey32(KEY_K1));

  const retiredChecks = await Promise.allSettled([
    retiredSvc.verifyAccessToken(expiredK1Jwt),
    retiredSvc.verifyAccessToken(forgedExpiredK1),
    retiredSvc.verifyAccessToken(missingKidProbe),
    retiredSvc.verifyAccessToken(activeRetiredK1Probe),
  ]);
  for (const res of retiredChecks) {
    assert.equal(res.status, 'rejected');
    assert.equal(res.reason.statusCode, 401);
    assert.equal(res.reason.code, 'UNAUTHORIZED');
    assert.equal(res.reason.message, 'Invalid access token');
  }

  // Exact boundary check around previousKeyValidUntilEpochMs (validUntilMs vs validUntilMs + 1)
  let boundaryNowMs = baseBootMs;
  const boundarySvc = createJwtService({
    currentKeyId: 'k2',
    currentSigningKeyBase64Url: KEY_K2,
    previousKeyId: 'k1',
    previousSigningKeyBase64Url: KEY_K1,
    ttlSeconds: 300,
    clockToleranceSeconds: 15,
    previousKeyValidUntilEpochMs: baseBootMs,
    now: () => new Date(boundaryNowMs),
  });
  const expiredK2Jwt = await new SignJWT({ fid: 'fam-k2', tv: '1' })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT', kid: 'k2' })
    .setIssuer('learnloop-api')
    .setAudience('learnloop-api-v1')
    .setSubject('usr-past-1')
    .setJti(randomUUID())
    .setIssuedAt(Math.floor((baseBootMs - 1000 * 1000) / 1000))
    .setExpirationTime(Math.floor((baseBootMs - 700 * 1000) / 1000))
    .sign(decodeBase64UrlSigningKey32(KEY_K2));
  const [k2Hdr, k2Pay] = expiredK2Jwt.split('.');
  const forgedExpiredK2 = `${k2Hdr}.${k2Pay}.CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC`;
  const freshK1Jwt = await new SignJWT({ fid: 'fam-k1', tv: '1' })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT', kid: 'k1' })
    .setIssuer('learnloop-api')
    .setAudience('learnloop-api-v1')
    .setSubject('usr-past-1')
    .setJti(randomUUID())
    .setIssuedAt(Math.floor(baseBootMs / 1000))
    .setExpirationTime(Math.floor(baseBootMs / 1000) + 300)
    .sign(decodeBase64UrlSigningKey32(KEY_K1));

  // At validUntilMs exact boundary: k1 is NOT yet retired (fresh k1 succeeds; valid expired k1 -> TOKEN_EXPIRED; active expired k2 -> TOKEN_EXPIRED; forged -> UNAUTHORIZED)
  assert.equal((await boundarySvc.verifyAccessToken(freshK1Jwt)).kid, 'k1');
  await assert.rejects(
    () => boundarySvc.verifyAccessToken(expiredK1Jwt),
    (err) => err.statusCode === 401 && err.code === 'TOKEN_EXPIRED' && err.message === 'Access token has expired',
  );
  await assert.rejects(
    () => boundarySvc.verifyAccessToken(expiredK2Jwt),
    (err) => err.statusCode === 401 && err.code === 'TOKEN_EXPIRED' && err.message === 'Access token has expired',
  );
  await assert.rejects(
    () => boundarySvc.verifyAccessToken(forgedExpiredK2),
    (err) => err.statusCode === 401 && err.code === 'UNAUTHORIZED' && err.message === 'Invalid access token',
  );

  // At validUntilMs + 1ms: k1 is RETIRED (both fresh & validly-signed expired k1 -> UNAUTHORIZED, active expired k2 -> TOKEN_EXPIRED)
  boundaryNowMs = baseBootMs + 1;
  await assert.rejects(
    () => boundarySvc.verifyAccessToken(freshK1Jwt),
    (err) => err.statusCode === 401 && err.code === 'UNAUTHORIZED' && err.message === 'Invalid access token',
  );
  await assert.rejects(
    () => boundarySvc.verifyAccessToken(expiredK1Jwt),
    (err) => err.statusCode === 401 && err.code === 'UNAUTHORIZED' && err.message === 'Invalid access token',
  );
  await assert.rejects(
    () => boundarySvc.verifyAccessToken(expiredK2Jwt),
    (err) => err.statusCode === 401 && err.code === 'TOKEN_EXPIRED',
  );

  // Token claiming exp - iat > configured ttlSeconds (300) is rejected even with valid k2 signature
  const overTtlK2Jwt = await new SignJWT({ fid: 'fam-1', tv: '1' })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT', kid: 'k2' })
    .setIssuer('learnloop-api')
    .setAudience('learnloop-api-v1')
    .setSubject('usr-past-1')
    .setJti(randomUUID())
    .setIssuedAt(Math.floor(baseBootMs / 1000))
    .setExpirationTime(Math.floor(baseBootMs / 1000) + 600)
    .sign(decodeBase64UrlSigningKey32(KEY_K2));

  await assert.rejects(
    () => retiredSvc.verifyAccessToken(overTtlK2Jwt),
    (err) => err.statusCode === 401 && err.code === 'UNAUTHORIZED',
  );
});

test('[IN-MEMORY MOCK HTTP] GROUP E5: Concurrent Promise.all Password Reset Issue vs Confirm Serialization', async (t) => {
  // Serialize TX access to user row inside mock DB to reflect real InnoDB FOR UPDATE contention order
  let userRowQueue = Promise.resolve();
  const serializeUserLock = async () => {
    const prev = userRowQueue;
    let release;
    userRowQueue = new Promise((res) => {
      release = res;
    });
    await prev;
    return release;
  };

  // Scenario A: reset/request acquires users FOR UPDATE FIRST -> revokes token1 -> confirm(token1) sees revoked -> 401
  const ctxA = await startTestHttpServer({
    dbOptions: {
      async onExecuteFault({ sql }) {
        if (
          sql === 'SELECT id, public_id, status FROM users WHERE email_normalized = ? LIMIT 1 FOR UPDATE' ||
          sql === 'SELECT id, public_id, status FROM users WHERE id = ? LIMIT 1 FOR UPDATE'
        ) {
          const release = await serializeUserLock();
          setTimeout(release, 20);
        }
        return null;
      },
    },
  });
  t.after(() => ctxA.close());

  await registerVerifyAndLogin(ctxA, { email: 'conc-reset-a@example.com' });
  const initReqA = await fetch(`${ctxA.baseUrl}/api/v1/auth/password-reset/request`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'conc-reset-a@example.com' }),
  });
  assert.equal(initReqA.status, 202);
  const tokA1 = ctxA.mailer.consumeLatestTokenForEmailForTest('conc-reset-a@example.com', 'password_reset');

  const [reqWins, confirmLoses] = await Promise.all([
    fetch(`${ctxA.baseUrl}/api/v1/auth/password-reset/request`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'conc-reset-a@example.com' }),
    }),
    (async () => {
      await delay(5);
      return fetch(`${ctxA.baseUrl}/api/v1/auth/password-reset/confirm`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token: tokA1, newPassword: NEW_TEST_PASSWORD }),
      });
    })(),
  ]);
  assert.equal(reqWins.status, 202);
  assert.equal(confirmLoses.status, 401);
  assert.equal((await confirmLoses.json()).error.code, 'INVALID_RESET_TOKEN');
  assert.equal(ctxA.dbGateway.state.users[0].token_version, '1');

  const tokA2 = ctxA.mailer.consumeLatestTokenForEmailForTest('conc-reset-a@example.com', 'password_reset');
  assert.notEqual(tokA2, tokA1);

  // Scenario B: reset/confirm acquires users FOR UPDATE FIRST (triggering concurrent request via barrier AFTER confirm takes user lock!)
  let releaseConfirmBarrier;
  let armConfirmBarrier = false;
  const confirmAcquiredBarrier = new Promise((res) => {
    releaseConfirmBarrier = res;
  });

  const ctxB = await startTestHttpServer({
    dbOptions: {
      async onExecuteFault({ sql }) {
        if (
          sql === 'SELECT id, public_id, status FROM users WHERE email_normalized = ? LIMIT 1 FOR UPDATE' ||
          sql === 'SELECT id, public_id, status FROM users WHERE id = ? LIMIT 1 FOR UPDATE'
        ) {
          const release = await serializeUserLock();
          if (armConfirmBarrier && sql === 'SELECT id, public_id, status FROM users WHERE id = ? LIMIT 1 FOR UPDATE') {
            armConfirmBarrier = false;
            releaseConfirmBarrier();
          }
          setTimeout(release, 25);
        }
        return null;
      },
    },
  });
  t.after(() => ctxB.close());

  await registerVerifyAndLogin(ctxB, { email: 'conc-reset-b@example.com' });
  const initReqB = await fetch(`${ctxB.baseUrl}/api/v1/auth/password-reset/request`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'conc-reset-b@example.com' }),
  });
  assert.equal(initReqB.status, 202);
  const tokB1 = ctxB.mailer.consumeLatestTokenForEmailForTest('conc-reset-b@example.com', 'password_reset');

  armConfirmBarrier = true;
  const [confirmWins, reqSeconds] = await Promise.all([
    fetch(`${ctxB.baseUrl}/api/v1/auth/password-reset/confirm`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: tokB1, newPassword: NEW_TEST_PASSWORD }),
    }),
    (async () => {
      await confirmAcquiredBarrier;
      return fetch(`${ctxB.baseUrl}/api/v1/auth/password-reset/request`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'conc-reset-b@example.com' }),
      });
    })(),
  ]);
  assert.equal(confirmWins.status, 200);
  assert.equal(reqSeconds.status, 202);
  assert.equal(ctxB.dbGateway.state.users[0].token_version, '2');

  // Re-using consumed tokB1 MUST still fail 401 INVALID_RESET_TOKEN
  const reuseB1 = await fetch(`${ctxB.baseUrl}/api/v1/auth/password-reset/confirm`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token: tokB1, newPassword: NEW_TEST_PASSWORD }),
  });
  assert.equal(reuseB1.status, 401);
});

test('[IN-MEMORY MOCK HTTP] GROUP E6: reset delivery failures preserve tokens, use neutral 202, and log through production redaction path', async (t) => {
  const logLines = [];
  const productionLogger = createLogger({ level: 'error', sink: (line) => logLines.push(line) });
  const deliveredTokens = [];
  const fakeEmail = 'reset-policy@example.com';
  const fakePassword = 'SyntheticPasswordSecret#2026';
  const fakeSql = 'SELECT * FROM users WHERE email = reset-policy@example.com';
  function failDelivery({ oneTimeToken, toEmail }) {
    deliveredTokens.push(oneTimeToken);
    const nested = new Error(`nested adapter trace token=${oneTimeToken} ${fakeSql}`);
    throw Object.assign(new Error(`SMTP payload email=${toEmail} password=${fakePassword} token=${oneTimeToken}`, { cause: nested }), {
      code: 'MAIL_UNAVAILABLE',
    });
  }

  const ctx = await startTestHttpServer({
    loggerOverride: productionLogger,
    mailerOverride: {
      async sendVerificationEmail(payload) {
        return failDelivery(payload);
      },
      async sendPasswordResetEmail(payload) {
        return failDelivery(payload);
      },
    },
  });
  t.after(() => ctx.close());

  ctx.dbGateway.state.users.push({
    id: 701,
    public_id: 'usr-reset-policy-701',
    email_normalized: fakeEmail,
    email_display: fakeEmail,
    display_name: 'Reset Policy',
    status: 'active',
    token_version: '1',
    deletion_source: 'none',
    email_verified_at: new Date(),
    created_at: new Date(),
    updated_at: new Date(),
  });
  ctx.dbGateway.state.credentials.push({
    user_id: 701,
    password_hash: await hashNewPassword(VALID_TEST_PASSWORD, { email: fakeEmail, displayName: 'Reset Policy' }),
    hash_algorithm: 'argon2id',
    password_updated_at: new Date(),
  });

  const firstRequest = await fetch(`${ctx.baseUrl}/api/v1/auth/password-reset/request`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: fakeEmail }),
  });
  assert.equal(firstRequest.status, 202);
  assert.deepEqual((await firstRequest.json()).data, { accepted: true });
  assert.equal(ctx.dbGateway.state.userSecurityTokens.length, 1);
  assert.equal(ctx.dbGateway.state.userSecurityTokens[0].revoked_at, null);
  assert.ok(ctx.dbGateway.state.userSecurityTokens[0].expires_at.getTime() > Date.now());

  const secondRequest = await fetch(`${ctx.baseUrl}/api/v1/auth/password-reset/request`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: fakeEmail }),
  });
  assert.equal(secondRequest.status, 202);
  assert.deepEqual((await secondRequest.json()).data, { accepted: true });
  assert.equal(ctx.dbGateway.state.userSecurityTokens.length, 2);
  assert.ok(ctx.dbGateway.state.userSecurityTokens[0].revoked_at instanceof Date);
  assert.equal(ctx.dbGateway.state.userSecurityTokens[1].revoked_at, null);

  const staleTokenConfirm = await fetch(`${ctx.baseUrl}/api/v1/auth/password-reset/confirm`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token: deliveredTokens[0], newPassword: NEW_TEST_PASSWORD }),
  });
  assert.equal(staleTokenConfirm.status, 401);
  const currentTokenConfirm = await fetch(`${ctx.baseUrl}/api/v1/auth/password-reset/confirm`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token: deliveredTokens[1], newPassword: NEW_TEST_PASSWORD }),
  });
  assert.equal(currentTokenConfirm.status, 200);

  const serializedLogs = logLines.join('\n');
  assert.equal(logLines.length, 2);
  assert.doesNotMatch(serializedLogs, /reset-policy@example\.com|SyntheticPasswordSecret|SELECT \* FROM users|MAIL_UNAVAILABLE/);
  for (const rawToken of deliveredTokens) {
    assert.doesNotMatch(serializedLogs, new RegExp(rawToken));
    assert.doesNotMatch(serializedLogs, new RegExp(hashOpaqueTokenSha256(rawToken).toString('hex')));
  }
  for (const line of logLines) {
    const parsed = JSON.parse(line);
    assert.deepEqual(Object.keys(parsed.context).sort(), ['incidentCode', 'requestId']);
    assert.equal(parsed.context.incidentCode, 'AUTH_PASSWORD_RESET_DELIVERY_FAILED');
  }

  const serviceThrowingLogger = createAuthService({
    config: ctx.config,
    authRepository: ctx.authRepository,
    jwtService: ctx.jwtService,
    mailer: {
      mode: 'console_mock',
      async sendPasswordResetEmail() {
        throw new Error('logger failure must not change response');
      },
    },
    logger: { error() { throw new Error('logger sink failed'); } },
  });
  assert.deepEqual(await serviceThrowingLogger.requestPasswordReset({
    payload: { email: fakeEmail },
    requestId: randomUUID(),
  }), { accepted: true });
});

test('[IN-MEMORY MOCK HTTP] resend validation, content-type, JSON syntax, neutral success, and rate-limit envelopes', async (t) => {
  const ctx = await startTestHttpServer();
  t.after(() => ctx.close());
  const endpoint = `${ctx.baseUrl}/api/v1/auth/verify-email/resend`;

  async function postJson(body) {
    return fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  async function assertError(response, { status, code }) {
    assert.equal(response.status, status);
    const payload = await response.json();
    assert.equal(payload.error.code, code);
    assert.match(payload.error.requestId, /^[0-9a-f-]{36}$/i);
    assert.equal(Object.hasOwn(payload, 'data'), false);
  }

  await assertError(await postJson({}), { status: 422, code: 'VALIDATION_ERROR' });
  await assertError(await postJson({ email: 123 }), { status: 422, code: 'VALIDATION_ERROR' });
  await assertError(await postJson({ email: 'strict-resend@example.com', unexpected: true }), {
    status: 422,
    code: 'VALIDATION_ERROR',
  });

  await assertError(await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'text/plain' },
    body: '{"email":"type-resend@example.com"}',
  }), { status: 400, code: 'INVALID_CONTENT_TYPE' });

  await assertError(await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{"email":',
  }), { status: 400, code: 'INVALID_JSON_SYNTAX' });

  const neutral = await postJson({ email: 'unknown-valid-resend@example.com' });
  assert.equal(neutral.status, 202);
  assert.deepEqual((await neutral.json()).data, { accepted: true });
  assert.equal(ctx.dbGateway.state.userSecurityTokens.length, 0);
  assert.equal(ctx.dbGateway.state.auditLogs.length, 0);

  const limitedCtx = await startTestHttpServer({
    rateLimitOverrides: { verifyResendIpLimit: 1, verifyResendIpEmailLimit: 10 },
  });
  t.after(() => limitedCtx.close());
  const limitedEndpoint = `${limitedCtx.baseUrl}/api/v1/auth/verify-email/resend`;
  const firstLimitedRequest = await fetch(limitedEndpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'first-limited@example.com' }),
  });
  assert.equal(firstLimitedRequest.status, 202);
  await assertError(await fetch(limitedEndpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'second-limited@example.com' }),
  }), { status: 429, code: 'RATE_LIMIT_EXCEEDED' });
});

test('[IN-MEMORY MOCK HTTP] global error handler logs only fixed metadata through production logger', async (t) => {
  const logLines = [];
  const ctx = await startTestHttpServer({
    loggerOverride: createLogger({ level: 'error', sink: (line) => logLines.push(line) }),
    extraMount(apiApp) {
      apiApp.get('/api/v1/test/internal-fault', (req, res, next) => {
        next(new Error('nested SQL SELECT email=private@example.com token=SyntheticSecret'));
      });
    },
  });
  t.after(() => ctx.close());

  const response = await fetch(`${ctx.baseUrl}/api/v1/test/internal-fault`);
  assert.equal(response.status, 500);
  assert.equal((await response.json()).error.message, 'An unexpected internal error occurred');
  assert.equal(logLines.length, 1);
  const logged = JSON.parse(logLines[0]);
  assert.equal(logged.context.incidentCode, 'HTTP_UNHANDLED_ERROR');
  assert.ok(logged.context.requestId);
  assert.doesNotMatch(logLines.join('\n'), /private@example\.com|SyntheticSecret|SELECT/);
});
