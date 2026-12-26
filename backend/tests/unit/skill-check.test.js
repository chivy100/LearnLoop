import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServerRuntime } from '../../src/server.js';
import { AppError } from '../../src/shared/errors/app-error.js';
import { createGlobalErrorHandler } from '../../src/http/error-handler.js';
import { createAuthRateLimiters } from '../../src/http/middleware/rate-limiter.js';
import { createPersonalGrowthRouter } from '../../src/modules/growth/personal-growth.routes.js';
import { createPersonalGrowthService } from '../../src/modules/growth/personal-growth.service.js';
import {
  createSkillCheckCatalogPort,
  DEFAULT_SKILL_CHECK_CATALOG,
  SKILL_CHECK_DISCLAIMER,
} from '../../src/modules/growth/skill-check.catalog.js';
import { createSkillCheckService } from '../../src/modules/growth/skill-check.service.js';

function createSkillCheckHarness({
  ownerUserId = 7,
  userStatus = 'active',
  tokenVersion = '2',
  skillOwnerId = 7,
  skillCode = 'nodejs-backend',
  verificationStatus = 'self_reported',
  attempts = [],
} = {}) {
  const statements = [];
  const storedAttempts = attempts.map((a) => ({ ...a }));
  let currentVerification = verificationStatus;
  let rollbacks = 0;

  const tx = {
    async execute(sql, params = []) {
      statements.push({ sql, params });
      if (sql.includes('FROM users WHERE id = ?')) {
        return [[{ id: ownerUserId, status: userStatus, token_version: tokenVersion }], []];
      }
      if (sql.includes('FROM user_skills us') && sql.includes('JOIN canonical_skills cs')) {
        if (String(params[1]) !== String(skillOwnerId)) return [[], []];
        return [[{
          id: 11,
          canonical_skill_id: 21,
          skill_code: skillCode,
          skill_name: 'Node.js Backend',
          proficiency_level: 'intermediate',
          verification_status: currentVerification,
          last_assessed_at: null,
        }], []];
      }
      if (sql.includes('FROM skill_check_attempts') && sql.includes('idempotency_key = ?')) {
        const hit = storedAttempts.find(
          (row) => String(row.owner_user_id) === String(params[0]) && row.idempotency_key === params[1],
        );
        return [hit ? [hit] : [], []];
      }
      if (sql.includes('FROM skill_check_attempts') && sql.includes('LIMIT 50')) {
        const rows = storedAttempts
          .filter((row) => String(row.owner_user_id) === String(params[0]) && String(row.user_skill_id) === String(params[1]))
          .slice(0, 50);
        return [rows, []];
      }
      if (sql.startsWith('SELECT id, verification_status FROM user_skills')) {
        return [[{ id: 11, verification_status: currentVerification }], []];
      }
      if (sql.startsWith('INSERT INTO skill_check_attempts')) {
        const inserted = {
          id: storedAttempts.length + 100,
          owner_user_id: params[0],
          user_skill_id: params[1],
          skill_check_code: params[2],
          skill_check_version: params[3],
          idempotency_key: params[4],
          score_pct: params[5],
          passed: params[6],
          submitted_at: '2026-12-21T10:00:00.000Z',
        };
        storedAttempts.push(inserted);
        return [{ insertId: inserted.id }, []];
      }
      if (sql.startsWith('UPDATE user_skills') && sql.includes("verification_status = 'assessed'")) {
        currentVerification = 'assessed';
        return [{ affectedRows: 1 }, []];
      }
      if (sql.startsWith('UPDATE user_skills')) {
        return [{ affectedRows: 1 }, []];
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    },
  };

  const dbGateway = {
    async withTransaction(callback) {
      try {
        return await callback(tx);
      } catch (error) {
        rollbacks += 1;
        throw error;
      }
    },
  };
  const service = createSkillCheckService({ dbGateway });
  const authContext = { userId: ownerUserId, userPublicId: `user-${ownerUserId}`, tokenVersion };
  return {
    service,
    dbGateway,
    authContext,
    statements,
    storedAttempts,
    get currentVerification() { return currentVerification; },
    get rollbacks() { return rollbacks; },
  };
}

function runtimeEnv() {
  return {
    NODE_ENV: 'development', APP_ENV: 'development', HOST: '127.0.0.1', PORT: '3000', TRUST_PROXY: 'false',
    CORS_ALLOWED_ORIGINS: 'http://localhost:5173', MYSQL_HOST: '127.0.0.1', MYSQL_PORT: '3307',
    MYSQL_USER: 'synthetic_app', MYSQL_PASSWORD: 'synthetic-only-test-secret', MYSQL_DATABASE: 'learnloop_dev',
    MYSQL_CONNECTION_LIMIT: '2', MYSQL_SSL_CA: 'C:/not-read/ca.pem', MYSQL_TLS_SERVER_NAME: 'mysql.example.test',
    ACCESS_JWT_TTL_SECONDS: '900', REFRESH_IDLE_TTL_SECONDS: '3600', REFRESH_ABSOLUTE_TTL_SECONDS: '7200',
    JWT_SIGNING_SECRET: 'ERERERERERERERERERERERERERERERERERERERERERE', MAIL_TRANSPORT_MODE: 'disabled',
    AI_PROVIDER_MODE: 'mock_deterministic', AI_UC_03_ENABLED: 'false', HTTP_DEFAULT_PAGE_SIZE: '20',
    HTTP_MAX_PAGE_SIZE: '100', JSON_BODY_LIMIT_BYTES: '262144', LOG_LEVEL: 'error',
  };
}

const PASSING_NODE_ANSWERS = [
  { questionId: 'node-q1', optionId: 'a' },
  { questionId: 'node-q2', optionId: 'b' },
  { questionId: 'node-q3', optionId: 'c' },
];
const FAILING_NODE_ANSWERS = [
  { questionId: 'node-q1', optionId: 'a' },
  { questionId: 'node-q2', optionId: 'a' },
  { questionId: 'node-q3', optionId: 'a' },
];

test('catalog port validates structure and strips answer keys from learner DTO', () => {
  const port = createSkillCheckCatalogPort(DEFAULT_SKILL_CHECK_CATALOG);
  const check = port.findActiveBySkillCode('NODEJS-BACKEND');
  assert.ok(check);
  const dto = port.toLearnerCheckDto(check);
  assert.equal(dto.disclaimer, SKILL_CHECK_DISCLAIMER);
  assert.equal(dto.passingScorePct, 70);
  for (const q of dto.questions) {
    assert.equal(Object.hasOwn(q, 'correctOptionId'), false);
    assert.equal(Object.hasOwn(q, 'studyTip'), false);
  }
  assert.throws(() => createSkillCheckCatalogPort([{ code: 'BAD CODE!', version: '1.0' }]));
  assert.throws(() => createSkillCheckCatalogPort([DEFAULT_SKILL_CHECK_CATALOG[0], DEFAULT_SKILL_CHECK_CATALOG[0]]));
});

test('getSkillCheck strips answer keys, includes disclaimer, and enforces LIMIT 50 history', async () => {
  const h = createSkillCheckHarness({
    attempts: [
      { id: 1, user_skill_id: 11, owner_user_id: 7, skill_check_code: 'check-nodejs-backend', skill_check_version: '0.9', score_pct: 67, passed: 0, submitted_at: '2026-12-20T00:00:00.000Z' },
    ],
  });
  const result = await h.service.getSkillCheck({ authContext: h.authContext, userSkillId: '11' });
  assert.equal(result.disclaimer, SKILL_CHECK_DISCLAIMER);
  assert.equal(result.check.code, 'check-nodejs-backend');
  assert.equal(result.check.questions.every((q) => !('correctOptionId' in q) && !('studyTip' in q)), true);
  assert.equal(result.attempts[0].skillCheckVersion, '0.9');
  assert.match(h.statements.find(({ sql }) => sql.includes('LIMIT 50')).sql, /LIMIT 50/u);
});

test('deterministic grading upgrades self_reported -> assessed on pass and never downgrades verified', async () => {
  const pass = createSkillCheckHarness({ verificationStatus: 'self_reported' });
  const passRes = await pass.service.submitSkillCheckAttempt({
    authContext: pass.authContext,
    checkCode: 'check-nodejs-backend',
    payload: { userSkillId: '11', answers: PASSING_NODE_ANSWERS },
    idempotencyKey: 'idem-pass-1',
  });
  assert.equal(passRes.replayed, false);
  assert.equal(passRes.attempt.scorePct, 100);
  assert.equal(passRes.attempt.passed, true);
  assert.equal(passRes.userSkill.verificationStatus, 'assessed');
  assert.equal(pass.currentVerification, 'assessed');
  assert.equal(passRes.disclaimer, SKILL_CHECK_DISCLAIMER);
  assert.equal(JSON.stringify(passRes).includes('correctOptionId'), false);

  const fail = createSkillCheckHarness({ verificationStatus: 'self_reported' });
  const failRes = await fail.service.submitSkillCheckAttempt({
    authContext: fail.authContext,
    checkCode: 'check-nodejs-backend',
    payload: { userSkillId: '11', answers: FAILING_NODE_ANSWERS },
    idempotencyKey: 'idem-fail-1',
  });
  assert.equal(failRes.attempt.passed, false);
  assert.equal(failRes.attempt.scorePct, 33);
  assert.equal(failRes.userSkill.verificationStatus, 'self_reported');
  assert.equal(fail.currentVerification, 'self_reported');
  assert.equal(failRes.reviewGuidance.length, 2);

  const verifiedPass = createSkillCheckHarness({ verificationStatus: 'verified' });
  const vpRes = await verifiedPass.service.submitSkillCheckAttempt({
    authContext: verifiedPass.authContext,
    checkCode: 'check-nodejs-backend',
    payload: { userSkillId: '11', answers: PASSING_NODE_ANSWERS },
    idempotencyKey: 'idem-vp-1',
  });
  assert.equal(vpRes.userSkill.verificationStatus, 'verified');
  assert.equal(verifiedPass.currentVerification, 'verified');

  const verifiedFail = createSkillCheckHarness({ verificationStatus: 'verified' });
  const vfRes = await verifiedFail.service.submitSkillCheckAttempt({
    authContext: verifiedFail.authContext,
    checkCode: 'check-nodejs-backend',
    payload: { userSkillId: '11', answers: FAILING_NODE_ANSWERS },
    idempotencyKey: 'idem-vf-1',
  });
  assert.equal(vfRes.userSkill.verificationStatus, 'verified');
  assert.equal(verifiedFail.currentVerification, 'verified');
});

test('enforces tamper guards, Idempotency-Key replay/conflict, ownership 404, and stale token 401', async () => {
  const h = createSkillCheckHarness();
  await assert.rejects(
    h.service.submitSkillCheckAttempt({
      authContext: h.authContext,
      checkCode: 'check-nodejs-backend',
      payload: { userSkillId: '11', answers: PASSING_NODE_ANSWERS, scorePct: 100 },
      idempotencyKey: 'idem-tamper',
    }),
    { statusCode: 422, code: 'VALIDATION_ERROR' },
  );
  await assert.rejects(
    h.service.submitSkillCheckAttempt({
      authContext: h.authContext,
      checkCode: 'check-nodejs-backend',
      payload: { userSkillId: '11', answers: PASSING_NODE_ANSWERS },
      idempotencyKey: '',
    }),
    { statusCode: 422, code: 'VALIDATION_ERROR' },
  );
  await assert.rejects(
    h.service.submitSkillCheckAttempt({
      authContext: h.authContext,
      checkCode: 'check-nodejs-backend',
      payload: { userSkillId: '11', answers: [{ questionId: 'unknown-q', optionId: 'a' }] },
      idempotencyKey: 'idem-unknown-q',
    }),
    { statusCode: 422, code: 'VALIDATION_ERROR' },
  );
  await assert.rejects(
    h.service.submitSkillCheckAttempt({
      authContext: h.authContext,
      checkCode: 'check-nodejs-backend',
      payload: { userSkillId: '11', answers: [{ questionId: 'node-q1', optionId: 'a' }, { questionId: 'node-q1', optionId: 'b' }] },
      idempotencyKey: 'idem-dup-q',
    }),
    { statusCode: 422, code: 'VALIDATION_ERROR' },
  );

  const first = await h.service.submitSkillCheckAttempt({
    authContext: h.authContext,
    checkCode: 'check-nodejs-backend',
    payload: { userSkillId: '11', answers: PASSING_NODE_ANSWERS },
    idempotencyKey: 'idem-replay-1',
  });
  const replay = await h.service.submitSkillCheckAttempt({
    authContext: h.authContext,
    checkCode: 'check-nodejs-backend',
    payload: { userSkillId: '11', answers: PASSING_NODE_ANSWERS },
    idempotencyKey: 'idem-replay-1',
  });
  assert.equal(first.replayed, false);
  assert.equal(replay.replayed, true);
  assert.equal(replay.attempt.id, first.attempt.id);
  assert.equal(h.storedAttempts.length, 1);

  await assert.rejects(
    h.service.submitSkillCheckAttempt({
      authContext: h.authContext,
      checkCode: 'check-sql-data-modeling',
      payload: { userSkillId: '11', answers: PASSING_NODE_ANSWERS },
      idempotencyKey: 'idem-replay-1',
    }),
    { statusCode: 409, code: 'IDEMPOTENCY_CONFLICT' },
  );

  const otherOwner = createSkillCheckHarness({ ownerUserId: 9, skillOwnerId: 7 });
  await assert.rejects(
    otherOwner.service.getSkillCheck({ authContext: otherOwner.authContext, userSkillId: '11' }),
    { statusCode: 404, code: 'RESOURCE_NOT_FOUND' },
  );

  const stale = createSkillCheckHarness({ tokenVersion: '5' });
  await assert.rejects(
    stale.service.getSkillCheck({ authContext: { userId: 7, tokenVersion: '2' }, userSkillId: '11' }),
    { statusCode: 401, code: 'TOKEN_VERSION_STALE' },
  );
});

test('HTTP routes enforce auth, content type, 201 create vs 200 replay, and mount in server runtime', async (t) => {
  const h = createSkillCheckHarness();
  const growthService = createPersonalGrowthService({ dbGateway: h.dbGateway });
  const rateLimiters = createAuthRateLimiters();
  t.after(() => rateLimiters.shutdown());
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.requestId = 'req-sc'; next(); });
  const auth = (req, _res, next) => {
    if (req.get('x-test-user') !== '7') return next(new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Auth required' }));
    req.auth = { userId: 7, userPublicId: 'user-7', tokenVersion: '2' };
    return next();
  };
  app.use('/api/v1', createPersonalGrowthRouter({ service: growthService, skillCheckService: h.service, authenticateMiddleware: auth, rateLimiters }));
  app.use(createGlobalErrorHandler());
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.equal((await fetch(`${base}/api/v1/growth/skill-checks/11`)).status, 401);
    const getOk = await fetch(`${base}/api/v1/growth/skill-checks/11`, { headers: { 'x-test-user': '7' } });
    assert.equal(getOk.status, 200);
    const wrongType = await fetch(`${base}/api/v1/growth/skill-checks/check-nodejs-backend/attempts`, {
      method: 'POST',
      headers: { 'x-test-user': '7', 'content-type': 'text/plain', 'idempotency-key': 'k1' },
      body: 'invalid',
    });
    assert.equal(wrongType.status, 400);
    assert.equal((await wrongType.json()).error.code, 'INVALID_CONTENT_TYPE');

    const created = await fetch(`${base}/api/v1/growth/skill-checks/check-nodejs-backend/attempts`, {
      method: 'POST',
      headers: { 'x-test-user': '7', 'content-type': 'application/json', 'idempotency-key': 'k-http-1' },
      body: JSON.stringify({ userSkillId: '11', answers: PASSING_NODE_ANSWERS }),
    });
    assert.equal(created.status, 201);
    const replayed = await fetch(`${base}/api/v1/growth/skill-checks/check-nodejs-backend/attempts`, {
      method: 'POST',
      headers: { 'x-test-user': '7', 'content-type': 'application/json', 'idempotency-key': 'k-http-1' },
      body: JSON.stringify({ userSkillId: '11', answers: PASSING_NODE_ANSWERS }),
    });
    assert.equal(replayed.status, 200);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  const runtime = createServerRuntime({ rawEnv: runtimeEnv() });
  await new Promise((resolve) => runtime.server.listen(0, '127.0.0.1', resolve));
  const runtimeBase = `http://127.0.0.1:${runtime.server.address().port}`;
  try {
    assert.equal((await fetch(`${runtimeBase}/api/v1/growth/skill-checks/11`)).status, 401);
    assert.equal((await fetch(`${runtimeBase}/api/v1/growth/gap-analysis/ai-explain`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    })).status, 401);
  } finally {
    await runtime.shutdown();
  }
});
