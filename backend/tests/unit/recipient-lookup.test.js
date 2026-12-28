import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import express from 'express';
import { AppError } from '../../src/shared/errors/app-error.js';
import { createGlobalErrorHandler } from '../../src/http/error-handler.js';
import { createRecipientLookupRouter } from '../../src/modules/support/recipient-lookup.routes.js';
import { createRecipientLookupService, RECIPIENT_LIMIT } from '../../src/modules/support/recipient-lookup.service.js';
import { createAuditWriter } from '../../src/modules/trust-governance/audit-writer.js';
import { createAuthzTransactionCoordinator } from '../../src/modules/trust-governance/authz-tx.js';
import { evaluateAuthorization } from '../../src/modules/trust-governance/permission-policy.js';

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_ORG_ID = '22222222-2222-4222-8222-222222222222';

// A small in-memory database that answers the service's own statements, including the eligibility filter.
function harness({ actorRoles = ['learner'], actorMembership = 'active', orgStatus = 'approved', people = [] } = {}) {
  const orgs = [{ id: 20, public_id: ORG_ID, status: orgStatus }, { id: 21, public_id: OTHER_ORG_ID, status: 'approved' }];
  const all = [{ id: 1, name: 'Actor', org: 20, membership: actorMembership, roles: actorRoles }, ...people];
  const statements = [];
  async function execute(sql, params = []) {
    const text = sql.replace(/\s+/gu, ' ').trim();
    statements.push({ sql: text, params });
    if (text.startsWith('SELECT id, status FROM organizations')) return [orgs.filter((o) => o.public_id === params[0])];
    if (text.startsWith('SELECT id, status, CAST(token_version')) return [[{ id: 1, status: 'active', token_version: '2' }]];
    if (text.startsWith('SELECT id, organization_id, user_id, status')) {
      return [all.filter((p) => p.id === params[1] && p.org === params[0]).map((p) => ({ id: p.id, organization_id: p.org, user_id: p.id, status: p.membership, permission_version: '1' }))];
    }
    if (text.startsWith('SELECT role_code FROM membership_roles')) return [all.find((p) => p.id === params[0]).roles.map((role_code) => ({ role_code }))];
    if (text.startsWith('SELECT u.id, u.public_id, u.display_name')) {
      // The first value is the class whose staff are listed first.
      const [, org] = params;
      const self = text.includes('u.id <> ?') ? params[2] : null;
      const like = text.includes('LIKE ?') ? params.at(-1) : undefined;
      const term = like?.slice(1, -1).replace(/\\(.)/gu, '$1').toLowerCase();
      return [all.filter((p) => p.org === org && p.id !== self && p.membership === 'active' && (p.status ?? 'active') === 'active' && (!text.includes('email_verified_at') || p.verified !== false)
        && (!text.includes('membership_roles mr') || p.roles.some((r) => text.split('mr.role_code IN (')[1].split(')')[0].includes(`'${r}'`))) && (!term || p.name.toLowerCase().includes(term)))
        .map((p) => ({ id: p.id, public_id: `ref-${p.id}`, display_name: p.name, roleCodes: p.roles.join(','), email: 'must-not-leak@example.com' }))];
    }
    throw new Error(`unexpected statement: ${text}`);
  }
  const dbGateway = { withTransaction: (work) => work({ execute }) };
  const coordinator = createAuthzTransactionCoordinator({ dbGateway, auditWriter: createAuditWriter(), policyEvaluator: evaluateAuthorization });
  return { service: createRecipientLookupService({ coordinator }), statements };
}

const auth = { userId: 1, tokenVersion: '2' };
const person = (id, name, extra = {}) => ({ id, name, org: 20, membership: 'active', roles: ['instructor'], ...extra });

test('lists only eligible instructors and mentors of the organization, with ids and names only', async () => {
  const { service } = harness({ people: [
    person(2, 'An Instructor'), person(3, 'Binh Mentor', { roles: ['mentor'] }), person(4, 'Org Admin', { roles: ['org_admin'] }),
    person(5, 'Learner', { roles: ['learner'] }), person(6, 'Revoked', { membership: 'revoked' }), person(7, 'Suspended', { status: 'suspended' }),
    person(8, 'Unverified', { verified: false }), person(9, 'Elsewhere', { org: 21 }),
  ] });
  assert.deepEqual(await service.list({ authContext: auth, organizationPublicId: ORG_ID }), [
    { userId: '2', publicUserRef: 'ref-2', displayName: 'An Instructor' },
    { userId: '3', publicUserRef: 'ref-3', displayName: 'Binh Mentor' },
  ]);
});

test('searches by display name with wildcards taken literally, returns empty results, and is bounded', async () => {
  const { service, statements } = harness({ people: [person(2, 'An Instructor'), person(3, 'Binh Mentor')] });
  assert.deepEqual((await service.list({ authContext: auth, organizationPublicId: ORG_ID, query: { q: 'binh' } })).map((r) => r.userId), ['3']);
  assert.deepEqual(await service.list({ authContext: auth, organizationPublicId: ORG_ID, query: { q: '%_' } }), []);
  assert.equal(statements.at(-1).params.at(-1), '%\\%\\_%');
  assert.match(statements.at(-1).sql, new RegExp(`LIMIT ${RECIPIENT_LIMIT}$`, 'u'));
  for (const query of [{ q: 'x'.repeat(101) }, { q: ['a', 'b'] }, { limit: '1000' }, { offset: '20' }]) {
    await assert.rejects(service.list({ authContext: auth, organizationPublicId: ORG_ID, query }), { statusCode: 422 });
  }
});

test('refuses callers without an eligible membership and never reads another organization', async () => {
  const cases = [
    [harness(), OTHER_ORG_ID], // member of 20 asking for 21
    [harness(), '33333333-3333-4333-8333-333333333333'],
    [harness({ actorMembership: 'revoked' }), ORG_ID],
    [harness({ actorRoles: ['employer'] }), ORG_ID],
    [harness({ orgStatus: 'suspended' }), ORG_ID],
  ];
  for (const [{ service, statements }, organizationPublicId] of cases) {
    await assert.rejects(service.list({ authContext: auth, organizationPublicId }), (error) => [403, 404].includes(error.statusCode));
    assert.equal(statements.some((s) => s.sql.startsWith('SELECT u.id, u.public_id')), false);
  }
  await assert.rejects(harness().service.list({ authContext: { userId: 1, tokenVersion: '1' }, organizationPublicId: ORG_ID }), (error) => error.statusCode === 401 || error.statusCode === 403);
});

test('proposal owners are any active insider (never an employer), offered only to instructors and org admins', async () => {
  const people = [
    person(2, 'An Instructor'), person(4, 'Org Admin', { roles: ['org_admin'] }), person(5, 'Learner', { roles: ['learner'] }),
    person(6, 'Revoked', { membership: 'revoked' }), person(7, 'Suspended', { status: 'suspended' }), person(9, 'Elsewhere', { org: 21 }),
    person(10, 'Outside Partner', { roles: ['employer'] }),
  ];
  const { service } = harness({ actorRoles: ['org_admin'], people });
  const query = { purpose: 'proposal_owner' };
  assert.deepEqual(await service.list({ authContext: auth, organizationPublicId: ORG_ID, query }), [
    { userId: '1', displayName: 'Actor', roles: ['org_admin'] }, { userId: '2', displayName: 'An Instructor', roles: ['instructor'] },
    { userId: '4', displayName: 'Org Admin', roles: ['org_admin'] }, { userId: '5', displayName: 'Learner', roles: ['learner'] },
  ]);
  assert.deepEqual((await service.list({ authContext: auth, organizationPublicId: ORG_ID, query: { ...query, q: 'learn' } })).map((r) => r.userId), ['5']);
  for (const actorRoles of [['learner'], ['mentor'], ['employer']]) {
    await assert.rejects(harness({ actorRoles, people }).service.list({ authContext: auth, organizationPublicId: ORG_ID, query }), { statusCode: 403 });
  }
  await assert.rejects(service.list({ authContext: auth, organizationPublicId: OTHER_ORG_ID, query }), (error) => [403, 404].includes(error.statusCode));
  await assert.rejects(service.list({ authContext: auth, organizationPublicId: ORG_ID, query: { purpose: 'everyone' } }), { statusCode: 422 });
});

test('the route requires authentication and answers 401 before any lookup', async (t) => {
  let calls = 0;
  const pass = (_req, _res, next) => next();
  const app = express();
  app.use((req, _res, next) => { req.requestId = '33333333-3333-4333-8333-333333333333'; next(); });
  app.use(createRecipientLookupRouter({
    recipientService: { list: async () => { calls += 1; return []; } },
    authenticateMiddleware: (req, _res, next) => (req.headers.authorization ? (req.auth = auth, next()) : next(new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication required' }))),
    rateLimiters: { personalGrowthIp: pass, personalGrowthUser: pass },
  }));
  app.use(createGlobalErrorHandler({ logger: { error() {}, warn() {} } }));
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(`${base}/${ORG_ID}/recipients`)).status, 401);
  assert.equal(calls, 0);
  const ok = await fetch(`${base}/${ORG_ID}/recipients`, { headers: { authorization: 'x' } });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('cache-control'), 'no-store');
  assert.equal((await fetch(`${base}/not-a-uuid/recipients`, { headers: { authorization: 'x' } })).status, 404);
});
