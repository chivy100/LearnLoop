import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPlatformAdminListUrl } from '../src/api/platform-admin-query.js';
import {
  patchPlatformModeratorRole,
  patchPlatformOrganizationStatus,
  patchPlatformUserStatus,
  postPlatformOrgAdmin,
  postPlatformOrganization,
} from '../src/api/platform-admin-requests.js';

test('list URL serializes only approved search/filter/sort/pagination inputs', () => {
  const url = buildPlatformAdminListUrl('/admin/orgs', { search: 'North & South', status: 'approved', sort: 'createdAt', direction: 'desc', limit: 20, offset: 40 });
  assert.equal(url, '/admin/orgs?search=North+%26+South&status=approved&sort=createdAt&direction=desc&limit=20&offset=40');
});

test('list URL omits empty filters and preserves exact public-ID search encoding', () => {
  const url = buildPlatformAdminListUrl('/admin/users', { search: '11111111-1111-4111-8111-111111111111', status: '', emailVerified: null, platformRole: 'platform_admin', sort: 'displayName' });
  assert.equal(url, '/admin/users?search=11111111-1111-4111-8111-111111111111&platformRole=platform_admin&sort=displayName');
});

test('mutation API helpers send exact canonical paths and payloads', async () => {
  const calls = [];
  const client = {
    post: async (url, body) => { calls.push({ method: 'POST', url, body }); return { data: { data: { ok: true } } }; },
    patch: async (url, body) => { calls.push({ method: 'PATCH', url, body }); return { data: { data: { ok: true } } }; },
  };
  const orgId = '33333333-3333-4333-8333-333333333333';
  const userId = '44444444-4444-4444-8444-444444444444';
  await postPlatformOrganization(client, { name: 'Academy Beta', stepUpPassword: 'pw' });
  await postPlatformOrgAdmin(client, orgId, { userId, stepUpPassword: 'pw' });
  await patchPlatformOrganizationStatus(client, orgId, { status: 'approved', reason: 'Verified admin', stepUpPassword: 'pw' });
  await patchPlatformModeratorRole(client, userId, { action: 'grant', reason: 'Moderation duty', stepUpPassword: 'pw' });
  await patchPlatformUserStatus(client, userId, { status: 'suspended', reason: 'Review', stepUpPassword: 'pw' });
  assert.deepEqual(calls, [
    { method: 'POST', url: '/admin/orgs', body: { name: 'Academy Beta', stepUpPassword: 'pw' } },
    { method: 'POST', url: '/admin/orgs/33333333-3333-4333-8333-333333333333/org-admins', body: { userId: '44444444-4444-4444-8444-444444444444', stepUpPassword: 'pw' } },
    { method: 'PATCH', url: '/admin/orgs/33333333-3333-4333-8333-333333333333/status', body: { status: 'approved', reason: 'Verified admin', stepUpPassword: 'pw' } },
    { method: 'PATCH', url: '/admin/users/44444444-4444-4444-8444-444444444444/platform-roles', body: { action: 'grant', roleCode: 'PLATFORM_MODERATOR', reason: 'Moderation duty', stepUpPassword: 'pw' } },
    { method: 'PATCH', url: '/admin/users/44444444-4444-4444-8444-444444444444/status', body: { status: 'suspended', reason: 'Review', stepUpPassword: 'pw' } },
  ]);
});
