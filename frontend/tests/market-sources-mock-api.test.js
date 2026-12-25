import assert from 'node:assert/strict';
import test from 'node:test';
import axios from 'axios';
import { createMockAdapter } from '../src/api/mock-adapter.js';

function makeClient() {
  return axios.create({ baseURL: '/api/v1', adapter: createMockAdapter(axios, { latencyMs: 0 }) });
}

test('mock Platform Admin can create, review, and transition a market source', async () => {
  const client = makeClient();
  const login = await client.post('/auth/login', { email: 'platform-admin@example.test', password: 'fixture-only' });
  assert.deepEqual(login.data.data.platformRoles, ['platform_admin']);
  const payload = {
    name: 'Sample source', sourceKind: 'synthetic', publisherOwner: 'Sample Publisher',
    referenceUrl: 'https://example.test/source', evidenceReferenceUrl: 'https://example.test/evidence',
    geographyScope: 'vn_eligible_remote', legalBasis: 'Sample legal basis',
    tosAndDataRightsNotes: 'Synthetic fixture only.',
    rubric: ['tos_legal', 'geography_vn_eligibility', 'freshness_cadence', 'valid_records', 'cross_source_deduplication', 'field_completeness', 'canonical_role_skill_mapping', 'sample_representativeness', 'reliability_provenance'].map((criterion) => ({ criterion, result: 'pass', notes: '' })),
  };
  const created = await client.post('/admin/market/data-sources', payload);
  assert.equal(created.status, 201);
  assert.equal(created.data.data.status, 'candidate');
  const list = await client.get('/admin/market/data-sources', { params: { limit: 20 } });
  assert.equal(list.data.data.length, 1);
  assert.equal(list.data.pagination.nextAfter, null);
  const transitioned = await client.patch(`/admin/market/data-sources/${created.data.data.id}`, { status: 'verified_active' });
  assert.equal(transitioned.data.data.status, 'verified_active');
});

test('mock learner is denied market source administration', async () => {
  const client = makeClient();
  await client.post('/auth/login', { email: 'learner@example.test', password: 'fixture-only' });
  await assert.rejects(client.get('/admin/market/data-sources'), (error) => error.response?.status === 403);
});
