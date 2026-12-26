import assert from 'node:assert/strict';
import test from 'node:test';
import { createMarketSourceGovernanceService } from '../../src/modules/market/source-governance.service.js';
import { MARKET_SOURCE_RUBRIC_CRITERIA, marketSourceMetadataSchema } from '../../src/modules/market/source-governance.schemas.js';

const requestId = '22222222-2222-4222-8222-222222222222';

function metadata({ legalResult = 'pass', allPass = true, overrides = {} } = {}) {
  return {
    name: 'Verified IT source',
    sourceKind: 'real',
    publisherOwner: 'Publisher',
    referenceUrl: 'https://example.test/dataset',
    evidenceReferenceUrl: 'https://example.test/terms',
    geographyScope: 'vn_onsite_hybrid',
    legalBasis: 'Licensed public dataset',
    tosAndDataRightsNotes: 'Terms were reviewed; no automated collection is performed.',
    rubric: MARKET_SOURCE_RUBRIC_CRITERIA.map((criterion) => ({
      criterion,
      result: criterion === 'tos_legal' ? legalResult : (allPass ? 'pass' : 'fail'),
      notes: criterion === 'tos_legal' && legalResult === 'fail'
        ? 'Terms prohibit use'
        : (!allPass ? 'Evidence has not met this criterion yet' : ''),
    })),
    ...overrides,
  };
}

function setup({ auditFailure = false, admin = true } = {}) {
  const state = { sources: new Map(), audit: [], nextId: 1 };
  const repository = {
    async withPlatformAdmin(actorUserId, callback) {
      if (!['7', '8'].includes(String(actorUserId)) || !admin) {
        const error = new Error('forbidden');
        error.statusCode = 403;
        error.code = 'FORBIDDEN';
        throw error;
      }
      const snapshot = structuredClone([...state.sources.entries()]);
      try {
        return await callback({ fakeTx: true }, String(actorUserId));
      } catch (error) {
        state.sources = new Map(snapshot);
        throw error;
      }
    },
    async list(_tx, { after = null, limit, status = null }) {
      return [...state.sources.values()]
        .filter((source) => after === null || BigInt(source.id) < BigInt(after))
        .filter((source) => status === null || source.status === status)
        .sort((left, right) => Number(right.id) - Number(left.id))
        .slice(0, limit);
    },
    async findById(_tx, id) { return state.sources.get(String(id)) ?? null; },
    async findLastAuthorId(_tx, id) {
      const entry = state.audit.findLast((item) => item.targetRef === String(id)
        && ['MARKET_SOURCE_CREATED', 'MARKET_SOURCE_UPDATED'].includes(item.actionCode));
      return entry ? String(entry.actorUserId) : null;
    },
    async insert(_tx, { sourceKey, metadata: value, actorUserId }) {
      const id = String(state.nextId++);
      state.sources.set(id, {
        id, sourceKey, ...value, status: 'candidate', createdByUserId: actorUserId,
        verifiedByUserId: null, verifiedAt: null,
      });
      return id;
    },
    async updateMetadata(_tx, id, value) {
      state.sources.set(String(id), { ...state.sources.get(String(id)), ...value });
    },
    async transition(_tx, id, { status, actorUserId }) {
      const source = state.sources.get(String(id));
      state.sources.set(String(id), {
        ...source,
        status,
        ...(status === 'verified_active' ? { verifiedByUserId: actorUserId, verifiedAt: 'now' } : {}),
      });
    },
  };
  const auditWriter = {
    async record(entry) {
      if (auditFailure) throw new Error('audit unavailable');
      state.audit.push(entry);
    },
  };
  const service = createMarketSourceGovernanceService({
    repository,
    auditWriter,
    sourceKeyFactory: () => 'src_unit_test',
  });
  return { service, state };
}

test('source metadata requires all nine unique rubric criteria and safe HTTP(S) references', () => {
  const valid = metadata();
  assert.equal(marketSourceMetadataSchema.safeParse(valid).success, true);
  assert.equal(marketSourceMetadataSchema.safeParse({ ...valid, referenceUrl: 'javascript:alert(1)' }).success, false);
  assert.equal(marketSourceMetadataSchema.safeParse({ ...valid, evidenceReferenceUrl: 'https://user:pass@example.test/terms' }).success, false);
  assert.equal(marketSourceMetadataSchema.safeParse({
    ...valid,
    rubric: valid.rubric.slice(1),
  }).success, false);
  assert.equal(marketSourceMetadataSchema.safeParse({
    ...valid,
    rubric: [...valid.rubric.slice(1), valid.rubric[1]],
  }).success, false);
});

test('source list uses the canonical page default and only returns a next cursor when another row exists', async () => {
  const { service } = setup();
  const firstPage = await service.list({ authContext: { userId: 7 } });
  assert.deepEqual(firstPage, { data: [], nextAfter: null });

  let requestedLimit;
  const repository = {
    async withPlatformAdmin(_actorUserId, callback) { return callback({ fakeTx: true }, '7'); },
    async list(_tx, query) {
      requestedLimit = query.limit;
      const count = query.after ? 20 : Math.min(query.limit, 21);
      return Array.from({ length: count }, (_value, index) => ({ id: String(100 - index) }));
    },
  };
  const pagedService = createMarketSourceGovernanceService({
    repository,
    auditWriter: { async record() {} },
  });
  const defaultPage = await pagedService.list({ authContext: { userId: 7 } });
  assert.equal(requestedLimit, 21);
  assert.equal(defaultPage.data.length, 20);
  assert.equal(defaultPage.nextAfter, '81');

  const terminalPage = await pagedService.list({ authContext: { userId: 7 }, query: { after: '80', limit: 20 } });
  assert.equal(terminalPage.data.length, 20);
  assert.equal(terminalPage.nextAfter, null);
});

test('creates a Candidate source and audits it without fetching supplied URLs', async () => {
  const { service, state } = setup();
  const result = await service.create({ authContext: { userId: 7 }, payload: metadata(), requestId });
  assert.equal(result.status, 'candidate');
  assert.equal(result.id, '1');
  assert.equal(state.audit.length, 1);
  assert.equal(state.audit[0].actionCode, 'MARKET_SOURCE_CREATED');
  assert.equal(state.audit[0].tx.fakeTx, true);
});

test('activation requires every criterion to pass and records verifier on success', async () => {
  const { service } = setup();
  const created = await service.create({ authContext: { userId: 7 }, payload: metadata({ allPass: false }), requestId });
  await assert.rejects(
    service.transition({ authContext: { userId: 8 }, sourceId: created.id, status: 'verified_active', requestId }),
    (error) => error.code === 'SOURCE_VETTING_INCOMPLETE',
  );
  const complete = await service.update({ authContext: { userId: 7 }, sourceId: created.id, payload: metadata(), requestId });
  const active = await service.transition({ authContext: { userId: 8 }, sourceId: complete.id, status: 'verified_active', requestId });
  assert.equal(active.status, 'verified_active');
  assert.equal(active.verifiedByUserId, '8');
});

test('whoever wrote the vetting sheet last cannot activate the source', async () => {
  const { service } = setup();
  const asFirst = { authContext: { userId: 7 }, requestId };
  const asSecond = { authContext: { userId: 8 }, requestId };
  const activate = (who, sourceId) => service.transition({ ...who, sourceId, status: 'verified_active' });
  const refused = (error) => error.code === 'SOURCE_SECOND_ADMIN_REQUIRED' && error.statusCode === 403;

  const created = await service.create({ ...asFirst, payload: metadata() });
  assert.equal(created.needsAnotherAdminToActivate, true);
  assert.equal((await service.get({ ...asSecond, sourceId: created.id })).needsAnotherAdminToActivate, false);
  await assert.rejects(activate(asFirst, created.id), refused);

  // Editing the sheet makes the editor its author, so the roles swap.
  await service.update({ ...asSecond, sourceId: created.id, payload: metadata({ overrides: { name: 'Edited' } }) });
  await assert.rejects(activate(asSecond, created.id), refused);
  assert.equal((await activate(asFirst, created.id)).status, 'verified_active');

  // Hiding takes one person; publishing again follows the same rule.
  await service.transition({ ...asSecond, sourceId: created.id, status: 'hidden' });
  await assert.rejects(activate(asSecond, created.id), refused);
  assert.equal((await activate(asFirst, created.id)).status, 'verified_active');
});

test('a source loaded without an audit entry treats its creator as the author', async () => {
  const { service, state } = setup();
  state.sources.set('1', { id: '1', ...metadata(), status: 'hidden', createdByUserId: '7' });
  await assert.rejects(
    service.transition({ authContext: { userId: 7 }, sourceId: '1', status: 'verified_active', requestId }),
    (error) => error.code === 'SOURCE_SECOND_ADMIN_REQUIRED',
  );
});

test('a legal failure can only reject Candidate and terminal sources cannot be reactivated', async () => {
  const { service } = setup();
  const failed = await service.create({ authContext: { userId: 7 }, payload: metadata({ legalResult: 'fail' }), requestId });
  await assert.rejects(
    service.transition({ authContext: { userId: 8 }, sourceId: failed.id, status: 'verified_active', requestId }),
    (error) => error.code === 'SOURCE_VETTING_INCOMPLETE',
  );
  const rejected = await service.transition({ authContext: { userId: 7 }, sourceId: failed.id, status: 'rejected', requestId });
  assert.equal(rejected.status, 'rejected');
  await assert.rejects(
    service.transition({ authContext: { userId: 8 }, sourceId: failed.id, status: 'verified_active', requestId }),
    (error) => error.code === 'INVALID_MARKET_SOURCE_TRANSITION',
  );
});

test('hidden active sources may reactivate only after full vetting, and archived sources are terminal', async () => {
  const { service } = setup();
  const created = await service.create({ authContext: { userId: 7 }, payload: metadata(), requestId });
  await service.transition({ authContext: { userId: 8 }, sourceId: created.id, status: 'verified_active', requestId });
  await service.transition({ authContext: { userId: 7 }, sourceId: created.id, status: 'hidden', requestId });
  await service.transition({ authContext: { userId: 8 }, sourceId: created.id, status: 'verified_active', requestId });
  const archived = await service.transition({ authContext: { userId: 7 }, sourceId: created.id, status: 'archived', requestId });
  assert.equal(archived.status, 'archived');
  await assert.rejects(
    service.update({ authContext: { userId: 7 }, sourceId: created.id, payload: metadata(), requestId }),
    (error) => error.code === 'MARKET_SOURCE_TERMINAL',
  );
});

test('metadata cannot change while a source is publicly active', async () => {
  const { service } = setup();
  const created = await service.create({ authContext: { userId: 7 }, payload: metadata(), requestId });
  await service.transition({ authContext: { userId: 8 }, sourceId: created.id, status: 'verified_active', requestId });
  await assert.rejects(
    service.update({ authContext: { userId: 7 }, sourceId: created.id, payload: metadata({ overrides: { name: 'Changed' } }), requestId }),
    (error) => error.code === 'ACTIVE_SOURCE_MUST_BE_HIDDEN',
  );
});

test('audit failure aborts source creation through the transaction boundary', async () => {
  const { service, state } = setup({ auditFailure: true });
  await assert.rejects(service.create({ authContext: { userId: 7 }, payload: metadata(), requestId }), /audit unavailable/);
  assert.equal(state.sources.size, 0);
});
