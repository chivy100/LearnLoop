import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { createLearningPulseRepository } from '../../src/modules/support/learning-pulse.repository.js';
import { createLearningPulseService } from '../../src/modules/support/learning-pulse.service.js';
import { parseLearningPulse } from '../../src/modules/support/learning-pulse.schemas.js';
import { AppError } from '../../src/shared/errors/app-error.js';
import { createAuthzTransactionCoordinator } from '../../src/modules/trust-governance/authz-tx.js';
import { evaluateAuthorization } from '../../src/modules/trust-governance/permission-policy.js';
import { createLearningPulseRouter } from '../../src/modules/support/learning-pulse.routes.js';

const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '22222222-2222-4222-8222-222222222222';
const AUTH = Object.freeze({ userId: 7, tokenVersion: '1' });

function fixture({ membershipStatus = 'active', membershipRole = 'learner', organizationId = 12, failInsert = false } = {}) {
  const calls = [];
  let committed = false;
  const row = {
    id: 91,
    confidence_score: null,
    difficulty_level: null,
    progress_note: null,
    difficult_topic: null,
    needs_help: null,
    submitted_at: new Date('2026-12-20T10:00:00Z'),
  };
  const tx = {
    async execute(sql, params = []) {
      calls.push({ sql, params });
      if (sql.includes('FROM organizations WHERE public_id')) {
        return params[0] === ORG_A ? [[{ id: organizationId, public_id: ORG_A, status: 'approved' }], []] : [[], []];
      }
      if (sql.includes('FROM users WHERE id = ?')) return [[{ id: 7, status: 'active', token_version: '1' }], []];
      if (sql.includes('FROM org_memberships')) return [[{ id: 18, organization_id: organizationId, user_id: 7, status: membershipStatus, permission_version: '1' }], []];
      if (sql.includes('FROM membership_roles')) return [[{ role_code: membershipRole }], []];
      if (sql.includes('INSERT INTO learning_pulses')) {
        if (failInsert) throw new Error('simulated insert failure');
        row.confidence_score = params[3];
        row.difficulty_level = params[4];
        row.progress_note = params[5];
        row.difficult_topic = params[6];
        row.needs_help = params[7];
        return [{ insertId: 91, affectedRows: 1 }, []];
      }
      if (sql.includes('WHERE p.id = ?')) return [[row], []];
      if (sql.includes('FROM learning_pulses')) return [[row], []];
      throw new Error(`Unexpected SQL in fake: ${sql}`);
    },
  };
  const coordinator = createAuthzTransactionCoordinator({
    dbGateway: { async withTransaction(action) { const result = await action(tx); committed = true; return result; } },
    auditWriter: { async record() {} },
    policyEvaluator: evaluateAuthorization,
  });
  const repository = createLearningPulseRepository();
  return { service: createLearningPulseService({ coordinator, repository }), calls, isCommitted: () => committed };
}

test('confidenceLevel accepts 1..5 and null; optional fields keep null/false semantics', () => {
  for (let value = 1; value <= 5; value += 1) assert.equal(parseLearningPulse({ confidenceLevel: value }).confidenceLevel, value);
  assert.equal(parseLearningPulse({ needsHelp: false }).needsHelp, false);
  assert.equal(parseLearningPulse({ needsHelp: true }).needsHelp, true);
  for (const empty of [{}, { confidenceLevel: null, needsHelp: null }, { progressNote: '   ', difficultTopic: '' }]) {
    assert.throws(() => parseLearningPulse(empty), (error) => error.statusCode === 422);
  }
});

test('invalid confidence values, wrong scalar types, and mass assignment fail with 422', () => {
  for (const confidenceLevel of [0, 6, 1.5, '4']) {
    assert.throws(() => parseLearningPulse({ confidenceLevel }), (error) => error instanceof AppError && error.statusCode === 422);
  }
  for (const difficultyLevel of [0, 6, 1.5, '4']) {
    assert.throws(() => parseLearningPulse({ difficultyLevel }), (error) => error.statusCode === 422);
  }
  assert.equal(parseLearningPulse({ difficultyLevel: 5 }).difficultyLevel, 5);
  assert.throws(() => parseLearningPulse({ needsHelp: 0 }), (error) => error.statusCode === 422);
  assert.throws(() => parseLearningPulse({ confidenceLevel: 4, userId: 9 }), (error) => error.statusCode === 422);
  assert.throws(() => parseLearningPulse({ difficultTopic: 5 }), (error) => error.statusCode === 422);
});

test('repository round-trip preserves each field and false remains distinct from NULL', async () => {
  const { service, calls, isCommitted } = fixture();
  const result = await service.create({ authContext: AUTH, input: {
    confidenceLevel: 3, difficultyLevel: 4, progressNote: 'Made steady progress.', difficultTopic: 'Fractions', needsHelp: false,
  } });
  assert.equal(result.statusCode, 201);
  assert.equal(result.data.confidenceLevel, 3);
  assert.equal(result.data.difficultyLevel, 4);
  assert.equal(result.data.progressNote, 'Made steady progress.');
  assert.equal(result.data.difficultTopic, 'Fractions');
  assert.equal(result.data.needsHelp, false);
  const insert = calls.find(({ sql }) => sql.includes('INSERT INTO learning_pulses'));
  assert.deepEqual(insert.params, [7, null, null, 3, 4, 'Made steady progress.', 'Fractions', false]);
  assert.match(insert.sql, /difficulty_level, notes/);
  assert.equal(isCommitted(), true);
});

test('personal pulses persist with organization_id NULL and list only that owner/scope', async () => {
  const { service, calls } = fixture();
  await service.create({ authContext: AUTH, input: { needsHelp: false } });
  const insert = calls.find(({ sql }) => sql.includes('INSERT INTO learning_pulses'));
  assert.deepEqual(insert.params, [7, null, null, null, null, null, null, false]);
  const listed = await service.list({ authContext: AUTH });
  assert.equal(listed.statusCode, 200);
  const list = calls.find(({ sql }) => /FROM learning_pulses p[\s\S]*WHERE p\.user_id = \?/u.test(sql));
  // Everything the author wrote, whether or not it counted towards a class.
  assert.deepEqual(list.params, [7]);
  assert.doesNotMatch(list.sql, /p\.organization_id (=|<=>) \?/u);
});

test('Org Pulse rechecks approved organization, active learner membership and role order', async () => {
  const { service, calls } = fixture();
  const result = await service.create({ authContext: AUTH, organizationPublicId: ORG_A, input: { needsHelp: false } });
  assert.equal(result.statusCode, 201);
  const lockReads = calls.filter(({ sql }) => /FOR SHARE/u.test(sql)).map(({ sql }) => {
    if (sql.includes('FROM organizations')) return 'organization';
    if (sql.includes('FROM users')) return 'user';
    if (sql.includes('FROM org_memberships')) return 'membership';
    if (sql.includes('FROM membership_roles')) return 'role';
    return 'other';
  });
  assert.deepEqual(lockReads, ['organization', 'user', 'membership', 'role']);
});

test('unknown and revoked Org scope is denied; personal scope remains independent', async () => {
  const unknown = fixture({ organizationId: 44 });
  await assert.rejects(unknown.service.create({ authContext: AUTH, organizationPublicId: ORG_B, input: { needsHelp: false } }), (error) => error instanceof AppError && error.statusCode === 404);
  const revoked = fixture({ membershipStatus: 'revoked' });
  await assert.rejects(revoked.service.create({ authContext: AUTH, organizationPublicId: ORG_A, input: { needsHelp: false } }), (error) => error instanceof AppError && error.code === 'MEMBERSHIP_REVOKED');
  const wrongRole = fixture({ membershipRole: 'employer' });
  await assert.rejects(wrongRole.service.create({ authContext: AUTH, organizationPublicId: ORG_A, input: { needsHelp: false } }), (error) => error instanceof AppError && error.statusCode === 403);
  const personal = fixture({ membershipStatus: 'revoked' });
  assert.equal((await personal.service.create({ authContext: AUTH, input: { needsHelp: false } })).statusCode, 201);
});

test('DB/repository failure propagates and does not complete the coordinator transaction', async () => {
  const { service, isCommitted } = fixture({ failInsert: true });
  await assert.rejects(service.create({ authContext: AUTH, input: { needsHelp: false } }), /simulated insert failure/u);
  assert.equal(isCommitted(), false);
});

test('application route factory exposes personal and Org GET/POST paths with authenticated context', async (t) => {
  assert.match(ORG_A, /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu);
  const seen = [];
  const service = {
    async list(args) { seen.push({ operation: 'list', ...args }); return { statusCode: 200, data: { items: [] } }; },
    async create(args) { seen.push({ operation: 'create', ...args }); return { statusCode: 201, data: { id: '1', ...args.input } }; },
  };
  const app = express();
  app.use('/api/v1', createLearningPulseRouter({
    learningPulseService: service,
    authenticateMiddleware(req, _res, next) { req.auth = AUTH; req.requestId = 'test-request'; next(); },
  }));
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const personalResponse = await fetch(`${base}/growth/pulses`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ confidenceLevel: null, needsHelp: false }),
  });
  assert.equal(personalResponse.status, 201);
  const personalCall = seen.at(-1);
  assert.equal(personalCall.organizationPublicId, undefined);
  assert.equal(personalCall.authContext, AUTH);
  const orgResponse = await fetch(`${base}/orgs/${ORG_A}/pulses`);
  assert.equal(orgResponse.status, 200, await orgResponse.text());
  assert.equal(seen.at(-1).organizationPublicId, ORG_A);
});

test('migration 013 is additive, leaves migration 006 unchanged, and contains required nullability', async () => {
  const migration = await readFile(new URL('../../../db/migrations/013_learning_pulse_optional_fields.sql', import.meta.url), 'utf8');
  const original = await readFile(new URL('../../../db/migrations/006_learning_support_core.sql', import.meta.url), 'utf8');
  assert.match(migration, /ALTER TABLE learning_pulses/u);
  assert.match(migration, /confidence_score TINYINT UNSIGNED NULL/u);
  assert.match(migration, /difficulty_level TINYINT UNSIGNED NULL/u);
  assert.match(migration, /progress_note TEXT NULL/u);
  assert.match(migration, /difficult_topic TEXT NULL/u);
  assert.match(migration, /needs_help TINYINT\(1\) NULL/u);
  assert.doesNotMatch(migration, /DROP\s+(?:TABLE|COLUMN)|UPDATE\s+learning_pulses|DELETE\s+FROM/iu);
  assert.match(original, /confidence_score TINYINT UNSIGNED NOT NULL/u);
});
