import assert from 'node:assert/strict';
import test from 'node:test';
import axios from 'axios';
import { assignOrganizationMember, buildDirectAssignmentPayload, listOrganizationMembers, updateOrganizationMemberRoles } from '../src/api/org-members.js';
import { createMockAdapter } from '../src/api/mock-adapter.js';

test('direct assignment input enforces exact-email shape, allowed roles, and auditable reason', () => {
  assert.ok(buildDirectAssignmentPayload({ email: '', roles: [], reason: '' }).errors.email);
  assert.ok(buildDirectAssignmentPayload({ email: 'learner@localhost', roles: ['learner'], reason: 'Approved assignment.' }).errors.email);
  assert.ok(buildDirectAssignmentPayload({ email: 'admin@example.test', roles: ['org_admin'], reason: 'grant' }).errors.roles);
  const built = buildDirectAssignmentPayload({ email: ' Learner@Example.Test ', roles: ['learner', 'mentor'], reason: 'Approved onboarding to this organization.' });
  assert.deepEqual(built.errors, {});
  assert.deepEqual(built.payload, { email: 'learner@example.test', roles: ['learner', 'mentor'], reason: 'Approved onboarding to this organization.' });
});

test('assignment API binds the organization path and sends only the approved payload', async () => {
  let call;
  const result = await assignOrganizationMember({ post: async (...args) => { call = args; return { data: { data: { membershipStatus: 'active', assignedRoles: ['LEARNER'] } } }; } }, 'org/id', { email: 'learner@example.test', roles: ['learner'], reason: 'Approved assignment.' });
  assert.equal(call[0], '/orgs/org%2Fid/members');
  assert.deepEqual(call[1], { email: 'learner@example.test', roles: ['learner'], reason: 'Approved assignment.' });
  assert.equal(result.membershipStatus, 'active');
});

test('Org Admin mock fixture can assign only allowlisted roles in its own approved org', async () => {
  const client = axios.create({ baseURL: '/api/v1', adapter: createMockAdapter(axios, { latencyMs: 0 }) });
  const login = await client.post('/auth/login', { email: 'org-admin@example.test', password: 'fixture-only' });
  const organizationPublicId = login.data.data.orgContexts[0].organizationPublicId;
  const assignment = await client.post(`/orgs/${organizationPublicId}/members`, { email: 'learner@example.test', roles: ['learner'], reason: 'Approved fixture assignment.' });
  assert.deepEqual(assignment.data.data.assignedRoles, ['LEARNER']);
  await assert.rejects(client.post(`/orgs/${organizationPublicId}/members`, { email: 'user@example.test', roles: ['org_admin'], reason: 'not allowed' }), (error) => error.response?.status === 403);
});

test('organization member list and role update stay bound to the requested organization membership', async () => {
  const calls = [];
  const client = {
    get: async (...args) => { calls.push(['get', ...args]); return { data: { data: [{ membershipId: '9', roles: ['learner'] }], pagination: { limit: 20, offset: 0, total: 1 } } }; },
    patch: async (...args) => { calls.push(['patch', ...args]); return { data: { data: { membershipId: '9', roles: ['learner', 'mentor'] } } }; },
  };
  const listed = await listOrganizationMembers(client, 'org/a');
  assert.equal(listed.items[0].membershipId, '9');
  const updated = await updateOrganizationMemberRoles(client, 'org/a', '9', { roles: ['learner', 'mentor'], reason: 'Approved role update.' });
  assert.deepEqual(calls.map(([method, url]) => [method, url]), [
    ['get', '/orgs/org%2Fa/members?limit=20&offset=0'],
    ['patch', '/orgs/org%2Fa/members/9/roles'],
  ]);
  assert.deepEqual(updated.roles, ['learner', 'mentor']);
});
