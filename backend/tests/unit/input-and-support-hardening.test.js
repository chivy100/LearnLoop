import assert from 'node:assert/strict';
import test from 'node:test';
import { accountCloseBodySchema, parseStrictDto, registerBodySchema } from '../../src/modules/identity/auth.schemas.js';
import { createOnboardingService } from '../../src/modules/onboarding/onboarding.service.js';
import { createSupportCaseService, createSenderFeedbackCaseService } from '../../src/modules/support/support-case.service.js';
import { createRecipientLookupService } from '../../src/modules/support/recipient-lookup.service.js';
import { createSenderRefFactory } from '../../src/modules/support/sender-ref.js';
import { runDemoSeed } from '../../../db/seeds/demo/seed-demo.js';
import { runShowcaseSeed } from '../../../db/seeds/demo/seed-showcase.js';
import * as content from '../../../db/seeds/demo/showcase-content.js';
import { AppError } from '../../src/shared/errors/app-error.js';
import { createFakeNotifier } from '../helpers/fake-notifier.js';

const ORG_UUID = '11111111-1111-4111-8111-111111111111';
const GROUP_UUID = '22222222-2222-4222-8222-222222222222';
const CASE_UUID = '55555555-5555-4555-8555-555555555555';
const HANDLER_A = '66666666-6666-4666-8666-666666666666';
const HANDLER_B = '77777777-7777-4777-8777-777777777777';

test('accountCloseBodySchema keeps 1..128 Unicode code points while registerBodySchema enforces 15..128 NFC', () => {
  const exact128 = '😀'.repeat(128);
  assert.equal(exact128.length, 256);
  const parsed = parseStrictDto(accountCloseBodySchema, { confirmation: true, currentPassword: exact128 });
  assert.equal(parsed.currentPassword, exact128);

  // Short existing password (1..14) is accepted ONLY for currentPassword verification, never for new password creation.
  assert.equal(parseStrictDto(accountCloseBodySchema, { confirmation: true, currentPassword: 'legacy-10c' }).currentPassword, 'legacy-10c');
  assert.throws(
    () => parseStrictDto(registerBodySchema, { email: 'new@example.test', displayName: 'New User', password: 'legacy-10c' }),
    (err) => err instanceof AppError && err.statusCode === 422 && err.code === 'WEAK_OR_BLOCKED_PASSWORD',
  );

  // 129 emoji -> must reject with VALIDATION_ERROR on currentPassword.
  const tooLong = '😀'.repeat(129);
  assert.throws(
    () => parseStrictDto(accountCloseBodySchema, { confirmation: true, currentPassword: tooLong }),
    (err) => err instanceof AppError
      && err.statusCode === 422
      && err.code === 'VALIDATION_ERROR'
      && err.details?.some((d) => d.field === 'currentPassword'),
  );

  // Empty or control char -> must reject with field currentPassword.
  for (const bad of ['', 'abc\u0000def']) {
    assert.throws(
      () => parseStrictDto(accountCloseBodySchema, { confirmation: true, currentPassword: bad }),
      (err) => err instanceof AppError
        && err.statusCode === 422
        && err.details?.some((d) => d.field === 'currentPassword'),
    );
  }
});

test('onboarding replay returns the scoped programKey for personal, org, platform, and group contexts', async () => {
  const repository = {
    async findUserById() { return { id: 7, status: 'active', token_version: '1' }; },
    async findActivePlatformRoles() { return ['platform_admin']; },
    async findOrganizationByPublicId(_tx, publicId) {
      return publicId === ORG_UUID ? { id: 42, public_id: ORG_UUID, status: 'approved' } : null;
    },
    async findOrgMembership() {
      return { id: 9, organization_id: 42, user_id: 7, status: 'active', permission_version: '1' };
    },
    async findActiveOrgRoles() { return ['org_admin']; },
    async findGroupByPublicId(_tx, publicId) {
      return publicId === GROUP_UUID ? { id: 88, public_id: GROUP_UUID, status: 'active' } : null;
    },
    async findGroupMembership() {
      return { id: 12, status: 'active', role_code: 'group_moderator' };
    },
  };
  const service = createOnboardingService({
    dbGateway: { async withTransaction(fn) { return fn({}); } },
    repository,
  });
  const authContext = { userId: 7, tokenVersion: '1' };
  const payload = { programVersion: '2.0', action: 'replay' };

  const personal = await service.updateProgress({ authContext, contextType: 'personal', payload });
  assert.equal(personal.programKey, 'learnloop-core');
  assert.equal(personal.replay, true);

  const org = await service.updateProgress({ authContext, contextType: 'organization', organizationPublicId: ORG_UUID, payload });
  assert.equal(org.programKey, 'learnloop-core:org:42:org_admin');

  const platform = await service.updateProgress({ authContext, contextType: 'platform', payload });
  assert.equal(platform.programKey, 'learnloop-core:platform:platform_admin');

  const group = await service.updateProgress({ authContext, contextType: 'group', groupPublicId: GROUP_UUID, payload });
  assert.equal(group.programKey, 'learnloop-core:group:88:group_moderator');
});

test('sender may withdraw unassigned case in received/classified with reason, but NOT if already assigned or terminal', async () => {
  const senderRef = createSenderRefFactory('k'.repeat(43));

  const makeSender = (caseRow) => {
    const writes = [];
    const service = createSenderFeedbackCaseService({
      senderRef,
      repository: {
        async listSenderCases() { return { rows: [], pagination: null }; },
        async findUserById() { return { id: 9, status: 'active', token_version: '1' }; },
        async findSenderCaseByRef() { return { id: 5, feedbackId: 15 }; },
        async lockSenderRefForShare() { return { feedback_id: 15 }; },
        async lockSenderCaseForUpdate() { return caseRow; },
        async updateCaseBySender(_tx, payload) { writes.push(['update', payload]); },
        async insertSenderCaseStatusHistory(_tx, payload) { writes.push(['history', payload]); },
      },
      coordinator: {
        async runAuthorizedTransaction(opts) {
          const liveContext = await opts.loadContext({});
          const authorizedResources = await opts.resolveAuthorizedResources({ tx: {}, liveContext });
          const locked = await opts.lockAuthorizedResources({ tx: {}, liveContext, authorizedResources });
          return opts.action({ tx: {}, liveContext: locked });
        },
      },
    });
    return { service, writes };
  };

  for (const status of ['received', 'classified']) {
    const { service, writes } = makeSender({ id: 5, status, assigned_handler_user_id: null });
    const res = await service.verifyOrClose({
      authContext: { userId: 9, tokenVersion: '1' },
      caseRef: CASE_UUID,
      action: 'close',
      reason: 'Resolved on my own',
    });
    assert.equal(res.statusCode, 200);
    assert.equal(res.data.status, 'closed');
    assert.equal(res.auditOverrides.metadata.withdrawnBeforeAssignment, true);
    assert.equal(res.auditOverrides.metadata.fromStatus, status);
    assert.equal(writes.length, 2);
    assert.equal(writes[0][1].status, 'closed');
    assert.equal(writes[1][1].reasonText, 'Resolved on my own');

    // Missing reason rejected 422.
    await assert.rejects(
      service.verifyOrClose({ authContext: { userId: 9, tokenVersion: '1' }, caseRef: CASE_UUID, action: 'close', reason: '   ' }),
      (err) => err instanceof AppError && err.statusCode === 422,
    );

    // Defensive: if somehow assigned_handler_user_id is non-null, block withdrawal with 409.
    const assigned = makeSender({ id: 5, status, assigned_handler_user_id: 11 });
    await assert.rejects(
      assigned.service.verifyOrClose({ authContext: { userId: 9, tokenVersion: '1' }, caseRef: CASE_UUID, action: 'close', reason: 'Too late' }),
      (err) => err instanceof AppError && err.statusCode === 409 && err.code === 'INVALID_STATE_TRANSITION',
    );
    assert.equal(assigned.writes.length, 0);
  }

  for (const status of ['verified', 'rejected', 'closed']) {
    const { service, writes } = makeSender({ id: 5, status, assigned_handler_user_id: null });
    await assert.rejects(
      service.verifyOrClose({ authContext: { userId: 9, tokenVersion: '1' }, caseRef: CASE_UUID, action: 'close', reason: 'Cannot close again' }),
      (err) => err instanceof AppError && err.statusCode === 409 && err.code === 'INVALID_STATE_TRANSITION',
    );
    assert.equal(writes.length, 0);
  }
});

test('org_admin reassigns handler with eligibility validation, history preservation, and SUPPORT_CASE_REASSIGNED audit metadata', async () => {
  const makeHandlerService = ({
    callerRoles = ['org_admin'],
    supportCase = { id: 5, case_ref: CASE_UUID, status: 'assigned', assigned_handler_user_id: 11 },
    targetHandler = { id: 12, public_id: HANDLER_B, display_name: 'Mentor B', status: 'active', email_verified_at: new Date() },
    targetMembership = { id: 22, organization_id: 20, user_id: 12, status: 'active' },
    targetHandlerRoles = ['mentor'],
    previousHandler = { id: 11, public_id: HANDLER_A, display_name: 'Instructor A' },
    ownCase = false,
  } = {}) => {
    const writes = [];
    const seenAuthz = [];
    const notifier = createFakeNotifier();
    const service = createSupportCaseService({
      notifier,
      senderRef: createSenderRefFactory('k'.repeat(43)),
      repository: {
        async listHandlerCases() { return { rows: [], pagination: null }; },
        async findCaseIdByRefAndOrg() { return supportCase?.id ?? null; },
        async findUserByPublicIdForShare() { return targetHandler; },
        async findUserPublicIdById() { return previousHandler; },
        async findOrgMembership() { return targetMembership; },
        async findActiveOrgRoles() { return targetHandlerRoles; },
        async lockHandlerCaseForUpdate() { return supportCase; },
        async hasOwnCaseSenderRef() { return ownCase; },
        async updateCaseStatusAndAssignee(_tx, payload) { writes.push(['update', payload]); },
        async insertCaseStatusHistory(_tx, payload) { writes.push(['history', payload]); },
      },
      coordinator: {
        async runAuthorizedTransaction(opts) {
          seenAuthz.push(opts.authzCriteria);
          assert.deepEqual(opts.authzCriteria.requiredOrgRoles, ['org_admin']);
          assert.equal(opts.auditEvent.actionCode, 'SUPPORT_CASE_REASSIGNED');
          if (!callerRoles.includes('org_admin')) {
            throw new AppError({ statusCode: 403, code: 'FORBIDDEN', message: 'Forbidden' });
          }
          return opts.action({
            tx: {},
            liveContext: {
              supportCase,
              targetHandler,
              targetMembership,
              targetHandlerRoles,
              previousHandler,
              orgScope: { requestedOrgId: 20, membership: { roles: callerRoles } },
            },
          });
        },
      },
    });
    return { service, writes, seenAuthz, notifier };
  };

  // Happy path: assigned -> assigned with new eligible mentor.
  const ok = makeHandlerService();
  const res = await ok.service.assignHandler({
    authContext: { userId: 1, tokenVersion: '1' },
    organizationPublicId: ORG_UUID,
    caseRef: CASE_UUID,
    assigneePublicId: HANDLER_B,
    reason: 'Balancing workload',
    requestId: 'req-1',
  });
  assert.equal(res.statusCode, 200);
  assert.equal(res.data.status, 'assigned');
  assert.equal(res.data.assignedHandlerPublicId, HANDLER_B);
  assert.equal(res.data.previousHandlerPublicId, HANDLER_A);
  assert.equal(res.data.reassigned, true);
  assert.equal(res.auditOverrides.metadata.newHandlerPublicId, HANDLER_B);
  assert.equal(res.auditOverrides.metadata.previousHandlerPublicId, HANDLER_A);
  assert.equal(ok.writes.length, 2);
  assert.equal(ok.writes[1][1].fromStatus, 'assigned');
  assert.equal(ok.writes[1][1].toStatus, 'assigned');
  // Why staff moved a case is a note between staff, never part of what the sender reads.
  assert.equal(ok.writes[1][1].internalNote, 'Balancing workload');
  assert.equal(ok.writes[1][1].reasonText, undefined);

  // Non-org_admin forbidden.
  const instructor = makeHandlerService({ callerRoles: ['instructor'] });
  await assert.rejects(
    instructor.service.assignHandler({ authContext: { userId: 11, tokenVersion: '1' }, organizationPublicId: ORG_UUID, caseRef: CASE_UUID, assigneePublicId: HANDLER_B, reason: 'Try reassign' }),
    (err) => err instanceof AppError && err.statusCode === 403,
  );

  // Target suspended / unverified / non-handler / cross-org (missing membership) rejected 422.
  for (const overrides of [
    { targetHandler: { id: 12, public_id: HANDLER_B, status: 'suspended', email_verified_at: new Date() } },
    { targetHandler: { id: 12, public_id: HANDLER_B, status: 'active', email_verified_at: null } },
    { targetMembership: null },
    { targetHandlerRoles: ['learner'] },
    { targetHandlerRoles: ['employer'] },
  ]) {
    const bad = makeHandlerService(overrides);
    await assert.rejects(
      bad.service.assignHandler({ authContext: { userId: 1, tokenVersion: '1' }, organizationPublicId: ORG_UUID, caseRef: CASE_UUID, assigneePublicId: HANDLER_B, reason: 'Invalid target' }),
      (err) => err instanceof AppError && err.statusCode === 422 && err.code === 'INVALID_REFERENCE',
    );
    assert.equal(bad.writes.length, 0);
  }

  // Same handler or terminal status rejected 409.
  const same = makeHandlerService({ supportCase: { id: 5, case_ref: CASE_UUID, status: 'assigned', assigned_handler_user_id: 12 } });
  await assert.rejects(
    same.service.assignHandler({ authContext: { userId: 1, tokenVersion: '1' }, organizationPublicId: ORG_UUID, caseRef: CASE_UUID, assigneePublicId: HANDLER_B, reason: 'No change' }),
    (err) => err instanceof AppError && err.statusCode === 409 && err.code === 'INVALID_STATE_TRANSITION',
  );
  for (const termStatus of ['responded', 'verified', 'rejected', 'closed']) {
    const term = makeHandlerService({ supportCase: { id: 5, case_ref: CASE_UUID, status: termStatus, assigned_handler_user_id: 11 } });
    await assert.rejects(
      term.service.assignHandler({ authContext: { userId: 1, tokenVersion: '1' }, organizationPublicId: ORG_UUID, caseRef: CASE_UUID, assigneePublicId: HANDLER_B, reason: 'Too late' }),
      (err) => err instanceof AppError && err.statusCode === 409 && err.code === 'INVALID_STATE_TRANSITION',
    );
  }

  // Choosing the sender looks exactly like choosing anyone else, so the admin learns nothing from trying people.
  const input = { authContext: { userId: 1, tokenVersion: '1' }, organizationPublicId: ORG_UUID, caseRef: CASE_UUID, assigneePublicId: HANDLER_B, reason: 'Self case' };
  assert.deepEqual(
    await makeHandlerService({ ownCase: true }).service.assignHandler(input),
    await makeHandlerService({ ownCase: false }).service.assignHandler(input),
  );

  // recipient lookup `support_handler` restricts callers strictly to org_admin.
  const lookup = createRecipientLookupService({
    coordinator: {
      async runAuthorizedTransaction(opts) {
        assert.deepEqual(opts.authzCriteria.requiredOrgRoles, ['org_admin']);
        return [{ userId: '12', publicUserRef: HANDLER_B, displayName: 'Mentor B' }];
      },
    },
  });
  const rows = await lookup.list({ authContext: { userId: 1, tokenVersion: '1' }, organizationPublicId: ORG_UUID, query: { purpose: 'support_handler' } });
  assert.equal(rows[0].publicUserRef, HANDLER_B);
});

test('demo & showcase seeds populate created_by_user_id on improvement_proposals and use UTC-relative periods', async () => {
  const insertedProposals = [];
  const insertedSnapshots = [];
  const insertedReports = [];
  const tables = new Map();
  let nextId = 1;
  const tableOf = (name) => {
    if (!tables.has(name)) tables.set(name, []);
    return tables.get(name);
  };
  const tx = {
    async execute(sql, params = []) {
      const q = sql.replace(/\s+/g, ' ').trim();
      if (q === 'SELECT DATABASE() AS db') return [[{ db: 'learnloop_dev' }]];
      if (q.startsWith('UPDATE users SET email_normalized')) return [{ affectedRows: 0 }];
      if (/^UPDATE [a-z_]+ SET [a-z_]+ = \? WHERE [a-z_]+ = \?$/u.test(q)) return [{ affectedRows: 0 }];
      if (q.startsWith('SELECT ')) return [[]];
      if (q.startsWith('INSERT INTO ')) {
        const match = /^INSERT INTO (\w+) \(([^)]+)\)/.exec(q);
        const table = match[1];
        const cols = match[2].split(',').map((c) => c.trim());
        const id = nextId++;
        if (table === 'improvement_proposals') insertedProposals.push({ sql: q, cols, params });
        if (table === 'aggregate_snapshots') insertedSnapshots.push({ sql: q, cols, params });
        if (table === 'market_reports') insertedReports.push({ sql: q, cols, params });
        tableOf(table).push({ id });
        return [{ insertId: id, affectedRows: 1 }];
      }
      return [{ affectedRows: 1 }];
    },
  };

  await runDemoSeed({
    dbGateway: { async withTransaction(fn) { return fn(tx); } },
    appEnv: 'development',
    nodeEnv: 'development',
    databaseName: 'learnloop_dev',
    demoPassword: 'Test-Only-Synthetic-Passphrase-2026!',
    senderRefKey: 'k'.repeat(43),
    hashPassword: async () => '$argon2id$mock',
  });

  assert.equal(insertedProposals.length, 1);
  assert.ok(insertedProposals[0].cols.includes('created_by_user_id'));
  const createdIdx = insertedProposals[0].cols.indexOf('created_by_user_id');
  const valuesPart = insertedProposals[0].sql.split('VALUES (')[1];
  const valTokens = valuesPart.slice(0, valuesPart.indexOf(')')).split(',').map((v) => v.trim());
  assert.equal(valTokens[createdIdx], '?');

  const now = new Date();
  const prevMonthStartDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const expectedBucket = `${prevMonthStartDate.getUTCFullYear()}-${String(prevMonthStartDate.getUTCMonth() + 1).padStart(2, '0')}`;
  assert.ok(insertedSnapshots.every((s) => s.params.includes(expectedBucket)));
  assert.ok(insertedReports.every((r) => r.params.includes(`${expectedBucket}-01`)));

  const showcaseTables = {};
  const sRows = (name) => (showcaseTables[name] ??= []);
  let sNext = 1;
  const sAdd = (name, row) => { sRows(name).push({ id: sNext, ...row }); sNext += 1; return sNext - 1; };
  for (const account of content.ACCOUNTS) sAdd('users', { email_normalized: `${account}@example.test` });
  sAdd('organizations', { public_id: '00000000-0000-4000-8000-000000000101' });
  for (const code of ['DEMO-COHORT-VISIBLE-10', 'DEMO-COHORT-SUPPRESSED-9', 'DEMO-COHORT-PARTNER-10']) {
    sAdd('cohorts', { organization_id: sRows('organizations')[0].id, code });
  }
  sAdd('data_sources', { source_key: 'demo-synthetic-market' });
  const showcaseTx = {
    async execute(sql, params = []) {
      const insert = /^INSERT INTO (\w+) \(([^)]+)\)/.exec(sql);
      if (insert) {
        const columns = insert[2].split(', ');
        return [{ insertId: sAdd(insert[1], Object.fromEntries(columns.map((c, i) => [c, params[i]]))) }];
      }
      const [, column, table, where] = /^SELECT (\w+) AS found FROM (\w+) WHERE (.+) LIMIT 1$/.exec(sql);
      let used = 0;
      const conds = where.split(' AND ').map((part) => (part.endsWith('IS NULL') ? [part.split(' ')[0], null] : [part.split(' ')[0], params[used++]]));
      const match = sRows(table).find((r) => conds.every(([c, v]) => (typeof r[c] === 'string' && typeof v === 'string' ? r[c].toLowerCase() === v.toLowerCase() : (r[c] ?? null) === v)));
      return [match ? [{ found: match[column] }] : []];
    },
  };
  await runShowcaseSeed({
    dbGateway: { async withTransaction(fn) { return fn(showcaseTx); } },
    appEnv: 'development',
    nodeEnv: 'development',
    databaseName: 'learnloop_dev',
    senderRefKey: 'k'.repeat(43),
  });
  const instructorId = sRows('users').find((u) => u.email_normalized === 'instructor@example.test').id;
  assert.ok(sRows('improvement_proposals').length > 0);
  assert.ok(sRows('improvement_proposals').every((p) => p.created_by_user_id === instructorId));
});
