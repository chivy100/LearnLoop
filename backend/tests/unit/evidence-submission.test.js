import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import express from 'express';
import { createGrowthEvidenceRouter } from '../../src/modules/growth/growth-evidence.routes.js';
import { parseCreateEvidenceBody } from '../../src/modules/growth/evidence.schemas.js';
import { createEvidenceService } from '../../src/modules/growth/evidence.service.js';

const basePayload = Object.freeze({
  title: 'Project repository',
  evidenceType: 'github',
  evidenceUrl: 'https://example.test/project',
});

test('accepts URL-only HTTP(S) evidence and applies private/unreviewed defaults', () => {
  const parsed = parseCreateEvidenceBody(basePayload);
  assert.equal(parsed.shareScope, 'private');
  assert.equal(parsed.evidenceType, 'github');
  assert.equal(parsed.evidenceUrl, basePayload.evidenceUrl);
});

test('rejects unsafe URL schemes, malformed URLs, and credential-bearing links', () => {
  for (const evidenceUrl of ['javascript:alert(1)', 'data:text/html,hello', 'file:///etc/passwd']) {
    assert.throws(() => parseCreateEvidenceBody({ ...basePayload, evidenceUrl }), { code: 'UNSAFE_URL_SCHEME' }, evidenceUrl);
  }
  for (const evidenceUrl of ['https://user:pass@example.test/x', 'not a URL']) {
    assert.throws(() => parseCreateEvidenceBody({ ...basePayload, evidenceUrl }), { code: 'VALIDATION_ERROR' }, evidenceUrl);
  }
});

test('rejects unknown privileged fields instead of accepting review state mass assignment', () => {
  assert.throws(
    () => parseCreateEvidenceBody({ ...basePayload, reviewStatus: 'approved', status: 'active', ownerUserId: 2 }),
    { code: 'VALIDATION_ERROR' },
  );
});

test('validates Unicode-safe text bounds and real calendar dates', () => {
  assert.throws(() => parseCreateEvidenceBody({ ...basePayload, title: ' ' }), { code: 'VALIDATION_ERROR' });
  assert.throws(() => parseCreateEvidenceBody({ ...basePayload, completedOn: '2026-02-30' }), { code: 'INVALID_CALENDAR_DATE' });
  assert.equal(parseCreateEvidenceBody({ ...basePayload, completedOn: '2024-02-29' }).completedOn, '2024-02-29');
});

test('inserts only under the authenticated owner and returns server-controlled review state', async () => {
  const calls = [];
  const dbGateway = {
    async withTransaction(callback) {
      return callback({
        async execute(sql, params) {
          calls.push({ sql, params });
          if (sql.startsWith('SELECT id, archived_at FROM user_skills')) return [[{ id: 17, archived_at: null }], []];
          if (sql.startsWith('SELECT id FROM skill_evidence')) return [[], []];
          if (sql.startsWith('INSERT INTO skill_evidence')) return [{ insertId: 31 }, []];
          return [[{
            id: 31,
            user_skill_id: 17,
            title: 'Project repository',
            evidence_type: 'github',
            description: null,
            evidence_url: 'https://example.test/project',
            completed_on: null,
            visibility: 'private',
            review_status: 'unreviewed',
            status: 'active',
            created_at: '2026-12-20T00:00:00.000Z',
            updated_at: '2026-12-20T00:00:00.000Z',
          }], []];
        },
      });
    },
  };
  const service = createEvidenceService({ dbGateway });
  const result = await service.submit({ authContext: { userId: 9 }, userSkillId: '17', payload: basePayload });

  assert.equal(result.id, '31');
  assert.equal(result.reviewStatus, 'unreviewed');
  assert.equal(calls[0].params[1], 9);
  assert.deepEqual(calls[1].params.slice(0, 2), [9, '17']);
  assert.equal(calls.length, 4);
});

test('conceals another owner skill and does not attempt evidence insert', async () => {
  let inserts = 0;
  const service = createEvidenceService({
    dbGateway: {
      async withTransaction(callback) {
        return callback({
          async execute(sql) {
            if (sql.startsWith('SELECT id FROM user_skills')) return [[], []];
            if (sql.startsWith('INSERT')) inserts += 1;
            return [[], []];
          },
        });
      },
    },
  });

  await assert.rejects(
    () => service.submit({ authContext: { userId: 9 }, userSkillId: '17', payload: basePayload }),
    { statusCode: 404, code: 'NOT_FOUND' },
  );
  assert.equal(inserts, 0);
});

test('rejects missing authentication before database access', async () => {
  let touched = false;
  const service = createEvidenceService({ dbGateway: { async withTransaction() { touched = true; } } });
  await assert.rejects(
    () => service.submit({ authContext: null, userSkillId: '17', payload: basePayload }),
    { statusCode: 401, code: 'UNAUTHORIZED' },
  );
  assert.equal(touched, false);
});

test('route requires auth and both rate-limit layers, then returns a canonical create response', async () => {
  let call;
  const pass = (_req, _res, next) => next();
  const router = createGrowthEvidenceRouter({
    evidenceService: {
      async submit(args) {
        call = args;
        return { id: '31', userSkillId: '17', reviewStatus: 'unreviewed', visibility: 'private' };
      },
    },
    authenticateMiddleware(req, _res, next) {
      req.auth = { userId: 9 };
      next();
    },
    rateLimiters: { personalGrowthIp: pass, personalGrowthUser: pass },
    now: () => new Date('2026-12-20T00:00:00.000Z'),
  });
  const app = express();
  app.use(express.json());
  app.use('/api/v1/growth', router);
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address();
    const response = await fetch(`http://127.0.0.1:${port}/api/v1/growth/skills/17/evidences`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(basePayload),
    });
    assert.equal(response.status, 201);
    const body = await response.json();
    assert.equal(body.data.id, '31');
    assert.equal(body.data.reviewStatus, 'unreviewed');
    assert.equal(call.authContext.userId, 9);
    assert.equal(call.userSkillId, '17');
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test('route returns canonical 400 for missing or non-JSON content type before validation', async () => {
  let serviceCalls = 0;
  const pass = (_req, _res, next) => next();
  const router = createGrowthEvidenceRouter({
    evidenceService: { async submit() { serviceCalls += 1; return {}; } },
    authenticateMiddleware(req, _res, next) { req.auth = { userId: 9 }; next(); },
    rateLimiters: { personalGrowthIp: pass, personalGrowthUser: pass },
  });
  const app = express();
  app.use(express.json());
  app.use('/api/v1/growth', router);
  app.use((error, _req, res, _next) => res.status(error.statusCode ?? 500).json({ error: { code: error.code } }));
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address();
    for (const contentType of [undefined, 'text/plain']) {
      const response = await new Promise((resolve, reject) => {
        const request = http.request({
          hostname: '127.0.0.1',
          port,
          path: '/api/v1/growth/skills/17/evidences',
          method: 'POST',
          headers: contentType ? { 'content-type': contentType } : {},
        }, (incoming) => {
          const chunks = [];
          incoming.on('data', (chunk) => chunks.push(chunk));
          incoming.on('end', () => resolve({ status: incoming.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
        });
        request.once('error', reject);
        request.end(JSON.stringify(basePayload));
      });
      assert.equal(response.status, 400);
      assert.equal(JSON.parse(response.body).error.code, 'INVALID_CONTENT_TYPE');
    }
    assert.equal(serviceCalls, 0);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test('route authenticates before service access and returns canonical 401', async () => {
  let serviceCalls = 0;
  const pass = (_req, _res, next) => next();
  const router = createGrowthEvidenceRouter({
    evidenceService: { async submit() { serviceCalls += 1; return {}; } },
    authenticateMiddleware(_req, res) {
      return res.status(401).json({ error: { code: 'UNAUTHORIZED' } });
    },
    rateLimiters: { personalGrowthIp: pass, personalGrowthUser: pass },
  });
  const app = express();
  app.use(express.json());
  app.use('/api/v1/growth', router);
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address();
    const response = await fetch(`http://127.0.0.1:${port}/api/v1/growth/skills/17/evidences`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(basePayload),
    });
    assert.equal(response.status, 401);
    assert.equal((await response.json()).error.code, 'UNAUTHORIZED');
    assert.equal(serviceCalls, 0);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
