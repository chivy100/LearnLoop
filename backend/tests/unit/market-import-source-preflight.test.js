import assert from 'node:assert/strict';
import test from 'node:test';
import { AppError } from '../../src/shared/errors/app-error.js';
import {
  createImportSourcePreflight,
  createMarketImportSourceRepositories,
  normalizeMarketSourceId,
} from '../../src/modules/market/import-source-preflight.js';

const source = {
  id: '17',
  sourceKey: 'approved-vn-board',
  sourceKind: 'real',
  geographyDefault: 'vn_onsite_hybrid',
  status: 'verified_active',
};

function createHarness({ actor = { id: '9' }, foundSource = source } = {}) {
  const calls = [];
  const preflight = createImportSourcePreflight({
    identityRepository: {
      async findActivePlatformAdminByUserId(userId) {
        calls.push(['actor', userId]);
        return actor;
      },
    },
    sourceRepository: {
      async findById(sourceId) {
        calls.push(['source', sourceId]);
        return foundSource;
      },
    },
  });
  return { preflight, calls };
}

test('import preflight uses a live Platform Admin lookup and admits only verified active sources', async () => {
  const { preflight, calls } = createHarness();
  const result = await preflight({ authContext: { userId: '9' }, sourceId: '17' });
  assert.deepEqual(result, {
    sourceId: '17',
    sourceKey: 'approved-vn-board',
    sourceKind: 'real',
    geographyDefault: 'vn_onsite_hybrid',
    uploadedByUserId: '9',
    scope: 'platform',
  });
  assert.deepEqual(calls, [['actor', '9'], ['source', '17']]);
  assert.equal(Object.hasOwn(result, 'organizationId'), false);
});

test('import preflight denies unauthenticated and non-admin callers before source lookup', async () => {
  const unauthenticated = createHarness();
  await assert.rejects(
    () => unauthenticated.preflight({ sourceId: '17' }),
    (error) => error instanceof AppError && error.statusCode === 401,
  );
  assert.deepEqual(unauthenticated.calls, []);

  const nonAdmin = createHarness({ actor: null });
  await assert.rejects(
    () => nonAdmin.preflight({ authContext: { userId: '9', platformRoles: ['platform_admin'] }, sourceId: '17' }),
    (error) => error instanceof AppError && error.statusCode === 403,
  );
  assert.deepEqual(nonAdmin.calls, [['actor', '9']]);
});

test('import preflight masks missing sources and rejects candidate, hidden, or archived sources', async () => {
  const missing = createHarness({ foundSource: null });
  await assert.rejects(
    () => missing.preflight({ authContext: { userId: '9' }, sourceId: '17' }),
    (error) => error instanceof AppError && error.statusCode === 404,
  );

  for (const status of ['candidate', 'hidden', 'archived']) {
    const inactive = createHarness({ foundSource: { ...source, status } });
    await assert.rejects(
      () => inactive.preflight({ authContext: { userId: '9' }, sourceId: '17' }),
      (error) => error instanceof AppError && error.statusCode === 409 && error.code === 'DATA_SOURCE_NOT_IMPORTABLE',
    );
  }
});

test('source identifiers are lossless positive MySQL BIGINT values', () => {
  assert.equal(normalizeMarketSourceId('18446744073709551615'), '18446744073709551615');
  assert.equal(normalizeMarketSourceId(17), '17');
  for (const invalid of ['0', '-1', '01', '18446744073709551616', 9007199254740992, null, '1e2']) {
    assert.throws(() => normalizeMarketSourceId(invalid), (error) => error.code === 'VALIDATION_ERROR');
  }
});

test('repository reads enforce active user/admin grant and use the global source registry', async () => {
  const sqlCalls = [];
  const dbGateway = {
    async withConnection(callback) {
      return callback({
        async execute(sql, params) {
          sqlCalls.push({ sql, params });
          if (sql.includes('platform_role_grants')) return [[{ id: 9 }]];
          return [[{
            id: '17', source_key: 'approved-vn-board', source_kind: 'real',
            geography_default: 'vn_onsite_hybrid', status: 'verified_active',
          }]];
        },
      });
    },
  };
  const repositories = createMarketImportSourceRepositories({ dbGateway });
  assert.deepEqual(await repositories.identityRepository.findActivePlatformAdminByUserId(9), { id: 9 });
  assert.deepEqual(await repositories.sourceRepository.findById('17'), source);
  assert.match(sqlCalls[0].sql, /u\.status = 'active'/);
  assert.match(sqlCalls[0].sql, /prg\.role_code = 'platform_admin'/);
  assert.doesNotMatch(sqlCalls[1].sql, /organization|activeOrgId/i);
});
