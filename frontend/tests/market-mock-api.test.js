import test from 'node:test';
import assert from 'node:assert/strict';
import axios from 'axios';
import { createMockAdapter } from '../src/api/mock-adapter.js';

function client() { return axios.create({ baseURL: '/api/v1', adapter: createMockAdapter(axios, { latencyMs: 0 }) }); }
async function login(instance, email = 'learner@example.test') { await instance.post('/auth/login', { email, password: 'mock-password' }); }

test('market jobs, taxonomy, and report fixtures are clearly synthetic and follow real/synthetic/all datasetType contract', async () => {
  const api = client();
  // Default (missing datasetType) is 'real': synthetic fixtures must NOT appear by default.
  const defaultJobs = await api.get('/market/jobs', { params: { q: 'engineer', limit: 20 } });
  assert.equal(defaultJobs.data.data.length, 0);
  const defaultReports = await api.get('/market/reports', { params: { interpret: 'true' } });
  assert.equal(defaultReports.data.data.length, 0);
  // Explicit synthetic mode returns the demo fixtures.
  const jobs = await api.get('/market/jobs', { params: { q: 'engineer', limit: 20, datasetType: 'synthetic' } });
  assert.equal(jobs.data.data.length, 1);
  assert.equal(jobs.data.data[0].sourceKind, 'synthetic');
  const taxonomy = await api.get('/market/taxonomy');
  assert.equal(taxonomy.data.data.roles[0].code, 'software-engineer');
  const reports = await api.get('/market/reports', { params: { interpret: 'true', datasetType: 'synthetic' } });
  assert.equal(reports.data.data[0].provenance.syntheticCount, 1);
  const allJobs = await api.get('/market/jobs', { params: { q: 'engineer', limit: 20, datasetType: 'all' } });
  assert.equal(allJobs.data.data.length, 1);
  assert.equal(allJobs.data.data[0].sourceKind, 'synthetic');
  await assert.rejects(api.get('/market/jobs', { params: { datasetType: 'invalid' } }), (error) => error.response?.status === 422);
  const interpreted = await api.post(`/market/reports/${reports.data.data[0].publicId}/interpret`);
  assert.equal(interpreted.data.data.interpretation.mode, 'mock_deterministic');
  const software = await api.get('/market/jobs', { params: { itDomain: 'SE', datasetType: 'synthetic' } });
  assert.equal(software.data.data.length, 1);
  const unrelated = await api.get('/market/jobs', { params: { itDomain: 'CLOUD', datasetType: 'synthetic' } });
  assert.equal(unrelated.data.data.length, 0);
});

test('watchlist mock supports owner-scoped CRUD for a role and rejects malformed multi-target item', async () => {
  const api = client(); await login(api);
  const created = (await api.post('/me/market/watchlists', { name: 'Cloud roles' })).data.data;
  await api.post(`/me/market/watchlists/${created.id}/items`, { canonicalRoleId: '1' });
  const details = (await api.get(`/me/market/watchlists/${created.id}`)).data.data;
  assert.equal(details.items.length, 1);
  await assert.rejects(api.post(`/me/market/watchlists/${created.id}/items`, { canonicalRoleId: '1', canonicalSkillId: '1' }), (error) => error.response?.status === 422);
  await api.patch(`/me/market/watchlists/${created.id}`, { name: 'Updated' });
  assert.equal((await api.get(`/me/market/watchlists/${created.id}`)).data.data.name, 'Updated');
  await api.delete(`/me/market/watchlists/${created.id}`);
  await assert.rejects(api.get(`/me/market/watchlists/${created.id}`), (error) => error.response?.status === 404);
});

test('taxonomy mock has no direct write route and limits proposals to Platform Admins', async () => {
  const admin = client(); await login(admin, 'platform-admin@example.test');
  await assert.rejects(admin.post('/market/taxonomy/admin/roles', { code: 'cloud-ops', name: 'Cloud Ops', domainTrack: 'cloud_infrastructure' }));
  const learner = client(); await login(learner);
  await assert.rejects(learner.get('/admin/market/taxonomy/proposals'), (error) => error.response?.status === 403);
  await assert.rejects(learner.get('/market/taxonomy/admin'), (error) => error.response?.status === 403);
});

test('a taxonomy proposal changes the catalogue only when someone else approves it', async () => {
  const admin = client(); await login(admin, 'platform-admin@example.test');
  const skillNames = async () => (await admin.get('/market/taxonomy/admin')).data.data.skills.map((item) => item.name);
  const own = (await admin.post('/admin/market/taxonomy/proposals', { proposalKind: 'new_skill', proposedTerm: 'Cloud cost controls' })).data.data;
  assert.equal(own.status, 'pending_human_review');
  await assert.rejects(admin.post(`/admin/market/taxonomy/proposals/${own.id}/review`, { decision: 'approve' }), (error) => error.response?.data?.error?.code === 'RECUSAL_REQUIRED');
  assert.equal((await skillNames()).includes('Cloud cost controls'), false);
  assert.equal((await admin.post(`/admin/market/taxonomy/proposals/${own.id}/withdraw`, {})).data.data.status, 'withdrawn');

  await assert.rejects(admin.post('/admin/market/taxonomy/proposals/900/review', { decision: 'reject' }), (error) => error.response?.status === 422);
  await admin.post('/admin/market/taxonomy/proposals/900/review', { decision: 'approve' });
  assert.equal((await skillNames()).includes('Docker'), true);
  await assert.rejects(admin.post('/admin/market/taxonomy/proposals', { proposalKind: 'new_skill', proposedTerm: 'docker' }), (error) => error.response?.data?.error?.code === 'TAXONOMY_TERM_EXISTS');
  const history = (await admin.get('/admin/market/taxonomy/proposals?view=decided')).data.data;
  assert.deepEqual(history.map((item) => item.status).sort(), ['approved', 'withdrawn']);
});
