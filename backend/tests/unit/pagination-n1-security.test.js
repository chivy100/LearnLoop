import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { envSchema } from '../../src/config/env.js';
import { createGlobalErrorHandler } from '../../src/http/error-handler.js';
import { createAuthRateLimiters } from '../../src/http/middleware/rate-limiter.js';
import { createPersonalGrowthRouter } from '../../src/modules/growth/personal-growth.routes.js';
import {
  buildCursorPage,
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  parseListPagination,
  decodeCursor,
  encodeCursor,
  isPositiveIdString,
  isTimestampCursorValue,
  toCursorTimestamp,
} from '../../src/modules/growth/growth.pagination.js';
import { createPersonalGrowthService } from '../../src/modules/growth/personal-growth.service.js';
import { createSkillCheckService } from '../../src/modules/growth/skill-check.service.js';
import { createAuthzTransactionCoordinator } from '../../src/modules/trust-governance/authz-tx.js';
import { evaluateAuthorization } from '../../src/modules/trust-governance/permission-policy.js';

const ORG_A = '00000000-0000-4000-8000-00000000000a';

function baseEnv(overrides = {}) {
  return {
    NODE_ENV: 'development',
    APP_ENV: 'development',
    HOST: '127.0.0.1',
    PORT: '3000',
    TRUST_PROXY: 'false',
    CORS_ALLOWED_ORIGINS: 'http://localhost:5173',
    MYSQL_HOST: '127.0.0.1',
    MYSQL_PORT: '3307',
    MYSQL_USER: 'synthetic_app',
    MYSQL_PASSWORD: 'synthetic-only-test-secret',
    MYSQL_DATABASE: 'learnloop_dev',
    MYSQL_CONNECTION_LIMIT: '2',
    MYSQL_SSL_CA: 'C:/not-read/ca.pem',
    MYSQL_TLS_SERVER_NAME: 'mysql.example.test',
    JWT_SIGNING_SECRET: 'ERERERERERERERERERERERERERERERERERERERERERE',
    ...overrides,
  };
}

test('growth pagination validates limits and opaque cursors strictly', () => {
  assert.deepEqual(parseListPagination({}), { limit: DEFAULT_PAGE_SIZE, cursor: null });
  assert.deepEqual(parseListPagination({ limit: String(MAX_PAGE_SIZE) }), { limit: 100, cursor: null });
  for (const badLimit of ['0', '-5', '101', '1.5', 'abc', ' 200 ']) {
    assert.throws(() => parseListPagination({ limit: badLimit }), { statusCode: 422, code: 'VALIDATION_ERROR' });
  }
  assert.throws(() => parseListPagination({ cursor: 'not!base64url' }), { statusCode: 422, code: 'VALIDATION_ERROR' });
  assert.throws(() => decodeCursor('bm90LWFycmF5', () => true), { statusCode: 422, code: 'VALIDATION_ERROR' });

  const rows = Array.from({ length: 21 }, (_, idx) => ({ id: String(idx + 1), ts: new Date(`2026-12-21T00:00:${String(idx).padStart(2, '0')}.000Z`) }));
  const page = buildCursorPage(rows, 20, (item) => [toCursorTimestamp(item.ts), item.id]);
  assert.equal(page.items.length, 20);
  assert.equal(page.pagination.mode, 'cursor');
  assert.equal(page.pagination.hasNext, true);
  assert.equal(page.pagination.limit, 20);
  const decoded = decodeCursor(page.pagination.nextCursor, (t) => t.length === 2 && isTimestampCursorValue(t[0]) && isPositiveIdString(t[1]));
  assert.deepEqual(decoded, ['2026-12-21 00:00:19.000', '20']);
  assert.equal(toCursorTimestamp('2026-12-21 00:00:19.12'), '2026-12-21 00:00:19.120');
  assert.equal(toCursorTimestamp('2026-12-21T00:00:19.000Z'), '2026-12-21 00:00:19.000');
  for (const badTs of ['not-a-date', '2026-02-30 00:00:00.000', '2026-12-21T00:00:19.000Z', '']) {
    assert.equal(isTimestampCursorValue(badTs), false);
    assert.throws(() => decodeCursor(encodeCursor([badTs, '1']), (t) => t.length === 2 && isTimestampCursorValue(t[0]) && isPositiveIdString(t[1])), { statusCode: 422, code: 'VALIDATION_ERROR' });
  }
});

test('listSkillEvidence batches shares and latest reviews (<= 3 queries after owner check) and hides stale comments', async () => {
  const queries = [];
  const evidences = Array.from({ length: 25 }, (_, i) => ({
    id: i + 1,
    title: `Evidence ${i + 1}`,
    evidence_type: 'github',
    description: null,
    evidence_url: `https://example.test/${i + 1}`,
    completed_on: null,
    visibility: 'shared_scoped',
    review_status: i === 0 ? 'needs_revision' : (i === 1 ? 'pending_review' : 'unreviewed'),
    created_at: '2026-12-20T00:00:00.000Z',
    updated_at: `2026-12-21T00:${String(25 - i).padStart(2, '0')}:00.000Z`,
  }));

  const tx = {
    async execute(sql, params = []) {
      queries.push({ sql, params });
      if (sql.startsWith('SELECT id, archived_at FROM user_skills')) return [[{ id: 10 }], []];
      if (sql.includes('FROM skill_evidence') && sql.includes('LIMIT ?')) {
        const limit = params[params.length - 1];
        return [evidences.slice(0, limit), []];
      }
      if (sql.includes('FROM membership_scoped_shares')) {
        return [[{ skill_evidence_id: 1, public_id: ORG_A }], []];
      }
      if (sql.includes('FROM skill_evidence_reviews')) {
        assert.equal(sql.includes('reviewer_user_id'), false, 'must not expose reviewer_user_id');
        assert.equal(sql.includes('evidence_url_snapshot'), false, 'must not expose evidence_url_snapshot');
        return [[
          { skill_evidence_id: 1, assessment_outcome: 'needs_revision', reviewer_comment: 'Fix v2 URL', reviewed_at: '2026-12-21T00:10:00.000Z' },
          { skill_evidence_id: 1, assessment_outcome: 'rejected', reviewer_comment: 'Old stale comment', reviewed_at: '2026-12-20T00:00:00.000Z' },
          { skill_evidence_id: 2, assessment_outcome: 'needs_revision', reviewer_comment: 'Must stay hidden after resubmit', reviewed_at: '2026-12-20T00:00:00.000Z' },
        ], []];
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    },
  };

  const service = createPersonalGrowthService({ dbGateway: { async withTransaction(cb) { return cb(tx); } } });
  const page = await service.listSkillEvidence({ authContext: { userId: 7 }, skillId: '10', pagination: { limit: 20 }, paginated: true });
  assert.equal(page.items.length, 20);
  assert.equal(page.pagination.hasNext, true);
  assert.equal(queries.length, 4, 'owner check + bounded evidence page + batched shares + batched reviews');
  assert.deepEqual(page.items[0].latestReview, {
    outcome: 'needs_revision',
    comment: 'Fix v2 URL',
    reviewedAt: '2026-12-21T00:10:00.000Z',
  });
  assert.equal(page.items[1].latestReview, null, 'stale review comment must be hidden on pending_review');
  assert.equal(page.items[2].latestReview, null);
});

test('listEvidenceReviewQueue runs one bounded SQL query for 25 rows using cohorts.organization_id', async () => {
  const queries = [];
  const queueRows = Array.from({ length: 25 }, (_, i) => ({
    evidence_id: i + 1,
    owner_user_id: 7,
    user_skill_id: 60,
    title: `Queue Item ${i + 1}`,
    evidence_type: 'portfolio',
    description: null,
    evidence_url: `https://example.test/q/${i + 1}`,
    completed_on: null,
    review_status: 'pending_review',
    created_at: `2026-12-20T00:${String(i).padStart(2, '0')}:00.000Z`,
    proficiency_level: 'intermediate',
    verification_status: 'self_reported',
    skill_name: 'Node.js',
    owner_public_id: 'user-7',
    owner_display_name: 'Learner A',
    owner_membership_id: 70,
  }));
  const tx = {
    async execute(sql, params = []) {
      queries.push({ sql, params });
      if (sql.includes('FROM organizations WHERE')) return [[{ id: 3, public_id: ORG_A, status: 'approved' }], []];
      if (sql.includes('FROM users WHERE')) return [[{ id: 9, status: 'active', token_version: '1' }], []];
      if (sql.includes('FROM org_memberships WHERE')) return [[{ id: 30, organization_id: 3, user_id: 9, status: 'active', permission_version: '1' }], []];
      if (sql.includes('FROM membership_roles WHERE')) return [[{ role_code: 'instructor' }], []];
      if (sql.includes('FROM membership_scoped_shares share')) {
        assert.equal(sql.includes('cm.organization_id'), false);
        assert.match(sql, /JOIN cohorts c ON c\.id = cm\.cohort_id/su);
        assert.equal(params[params.length - 1], 21);
        return [queueRows.slice(0, params[params.length - 1]), []];
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    },
  };
  const dbGateway = { async withTransaction(cb) { return cb(tx); } };
  const coordinator = createAuthzTransactionCoordinator({ dbGateway, auditWriter: { async record() {} }, policyEvaluator: evaluateAuthorization });
  const service = createPersonalGrowthService({ dbGateway, coordinator });

  const page = await service.listEvidenceReviewQueue({ authContext: { userId: 9, tokenVersion: '1' }, organizationPublicId: ORG_A, pagination: { limit: 20 }, paginated: true });
  assert.equal(page.items.length, 20);
  assert.equal(page.pagination.hasNext, true);
  assert.equal(queries.filter(({ sql }) => sql.includes('cohort_memberships')).length, 1, 'must execute single EXISTS query, zero N+1');
});

test('HTTP growth list endpoints emit canonical cursor pagination and reject limit=101 with 422', async (t) => {
  const skills = Array.from({ length: 2 }, (_, i) => ({
    id: String(i + 1), canonical_skill_id: i + 1, skill_code: `s-${i}`, skill_name: `Skill ${i}`,
    skill_status: 'active', proficiency_level: 'beginner', verification_status: 'self_reported',
    last_assessed_at: null, last_verified_at: null, created_at: '2026-12-20T00:00:00.000Z', updated_at: '2026-12-20T00:00:00.000Z',
  }));
  const tx = {
    async execute(sql, params = []) {
      if (sql.includes('FROM user_skills us JOIN canonical_skills cs')) return [skills.slice(0, params[params.length - 1]), []];
      throw new Error(`Unexpected SQL: ${sql}`);
    },
  };
  const service = createPersonalGrowthService({ dbGateway: { async withTransaction(cb) { return cb(tx); } } });
  const rateLimiters = createAuthRateLimiters();
  t.after(() => rateLimiters.shutdown());
  const app = express();
  app.use((req, _res, next) => { req.requestId = 'req-pg'; next(); });
  app.use('/api/v1', createPersonalGrowthRouter({
    service,
    authenticateMiddleware: (req, _res, next) => { req.auth = { userId: 7, tokenVersion: '1' }; next(); },
    rateLimiters,
  }));
  app.use(createGlobalErrorHandler());
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const ok = await fetch(`${base}/api/v1/growth/skills?limit=1`);
    assert.equal(ok.status, 200);
    const body = await ok.json();
    assert.equal(Array.isArray(body.data), true);
    assert.equal(body.data.length, 1);
    assert.equal(body.pagination.mode, 'cursor');
    assert.equal(body.pagination.hasNext, true);
    assert.equal(typeof body.pagination.nextCursor, 'string');

    const bad = await fetch(`${base}/api/v1/growth/skills?limit=101`);
    assert.equal(bad.status, 422);
    assert.equal((await bad.json()).error.code, 'VALIDATION_ERROR');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('concurrent duplicate Idempotency-Key creates once and replays once; malformed checkCode returns 404', async () => {
  const attempts = [];
  let tail = Promise.resolve();
  const tx = {
    async execute(sql, params = []) {
      if (sql.includes('FROM users WHERE id = ?')) return [[{ id: 7, status: 'active', token_version: '1' }], []];
      if (sql.includes('FROM skill_check_attempts') && sql.includes('idempotency_key = ?')) {
        const hit = attempts.find((a) => a.idempotency_key === params[1]);
        return [hit ? [hit] : [], []];
      }
      if (sql.includes('FROM user_skills us') && sql.includes('JOIN canonical_skills cs')) {
        return [[{ id: 11, canonical_skill_id: 21, skill_code: 'nodejs-backend', skill_name: 'Node', proficiency_level: 'beginner', verification_status: 'self_reported' }], []];
      }
      if (sql.startsWith('SELECT id, verification_status FROM user_skills')) return [[{ id: 11, verification_status: 'assessed' }], []];
      if (sql.startsWith('INSERT INTO skill_check_attempts')) {
        const row = { id: 500 + attempts.length, owner_user_id: params[0], user_skill_id: params[1], skill_check_code: params[2], skill_check_version: params[3], idempotency_key: params[4], score_pct: params[5], passed: params[6], submitted_at: '2026-12-21T00:00:00.000Z' };
        attempts.push(row);
        return [{ insertId: row.id }, []];
      }
      if (sql.startsWith('UPDATE user_skills')) return [{ affectedRows: 1 }, []];
      throw new Error(`Unexpected SQL: ${sql}`);
    },
  };
  const dbGateway = {
    async withTransaction(cb) {
      const prior = tail;
      let release;
      tail = new Promise((r) => { release = r; });
      await prior;
      try { return await cb(tx); } finally { release(); }
    },
  };
  const service = createSkillCheckService({ dbGateway });
  const answers = [
    { questionId: 'node-q1', optionId: 'a' },
    { questionId: 'node-q2', optionId: 'b' },
    { questionId: 'node-q3', optionId: 'c' },
  ];
  const results = await Promise.allSettled([
    service.submitSkillCheckAttempt({ authContext: { userId: 7, tokenVersion: '1' }, checkCode: 'check-nodejs-backend', payload: { userSkillId: '11', answers }, idempotencyKey: 'conc-key' }),
    service.submitSkillCheckAttempt({ authContext: { userId: 7, tokenVersion: '1' }, checkCode: 'check-nodejs-backend', payload: { userSkillId: '11', answers }, idempotencyKey: 'conc-key' }),
  ]);
  assert.equal(results.every((r) => r.status === 'fulfilled'), true);
  assert.equal(results.filter((r) => r.value.replayed === false).length, 1);
  assert.equal(results.filter((r) => r.value.replayed === true).length, 1);
  assert.equal(attempts.length, 1);

  await assert.rejects(
    service.submitSkillCheckAttempt({ authContext: { userId: 7, tokenVersion: '1' }, checkCode: 'INVALID CODE!', payload: { userSkillId: '11', answers }, idempotencyKey: 'bad-code' }),
    { statusCode: 404, code: 'RESOURCE_NOT_FOUND' },
  );
});

test('AI_UC_03_ENABLED strictly parses booleans and string "false" fails closed', async () => {
  assert.equal(envSchema.parse(baseEnv()).AI_UC_03_ENABLED, false);
  assert.equal(envSchema.parse(baseEnv({ AI_UC_03_ENABLED: 'false' })).AI_UC_03_ENABLED, false);
  assert.equal(envSchema.parse(baseEnv({ AI_UC_03_ENABLED: false })).AI_UC_03_ENABLED, false);
  assert.throws(() => envSchema.parse(baseEnv({ AI_UC_03_ENABLED: 'invalid' })));

  const service = createPersonalGrowthService({
    dbGateway: { async withTransaction(cb) { return cb({ async execute() { return [[], []]; } }); } },
    aiUc03Enabled: 'false',
  });
  await assert.rejects(
    service.explainGapWithAi({ authContext: { userId: 7 }, payload: {} }),
    { statusCode: 403, code: 'FEATURE_DISABLED' },
  );
});
