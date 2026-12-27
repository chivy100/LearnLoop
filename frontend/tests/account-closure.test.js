import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { closureBlockers } from '../src/features/account/closure-model.js';
import { validatePasswordChangeForm } from '../src/auth/form-validation.js';
import { employerContexts } from '../src/pages/dashboard-model.js';
import { postAccountClosureRequest, patchPlatformUserStatus, postPlatformRoleRequest } from '../src/api/platform-admin-requests.js';

const read = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');
const preview = (overrides = {}) => ({ holdsPlatformAdmin: false, groups: [], organizations: [], contentKept: { posts: 0, comments: 0 }, waitingRequest: null, ...overrides });
const codes = (...args) => closureBlockers(...args).map((item) => item.code);

test('an ordinary account can be closed', () => {
  assert.deepEqual(codes(preview({ organizations: [{ name: 'A', onlyAdmin: false }], groups: [{ name: 'G', outcome: 'archive' }, { name: 'K', outcome: 'keep' }] }), { self: true }), []);
});

test('the owner hands over groups first, while a Platform Admin picks a successor instead', () => {
  const owned = preview({ groups: [{ name: 'G', outcome: 'transfer' }] });
  assert.deepEqual(closureBlockers(owned, { self: true }), [{ code: 'group_owner', names: ['G'] }]);
  assert.deepEqual(closureBlockers(owned), []);
});

test('a platform role or being the only Organization Admin stops the closure for everyone', () => {
  const held = preview({ holdsPlatformAdmin: true, organizations: [{ name: 'A', onlyAdmin: true }, { name: 'B', onlyAdmin: false }] });
  for (const self of [true, false]) assert.deepEqual(codes(held, { self }), ['platform_admin', 'only_org_admin']);
  assert.deepEqual(closureBlockers(held)[1].names, ['A']);
});

test('changing a password asks for the current one and a different new one typed twice', () => {
  const next = 'a long enough passphrase';
  assert.deepEqual(validatePasswordChangeForm({ currentPassword: 'old', newPassword: next, confirmPassword: next }), {});
  assert.deepEqual(Object.keys(validatePasswordChangeForm({ newPassword: next, confirmPassword: next })), ['currentPassword']);
  assert.deepEqual(Object.keys(validatePasswordChangeForm({ currentPassword: next, newPassword: next, confirmPassword: next })), ['newPassword']);
  assert.deepEqual(Object.keys(validatePasswordChangeForm({ currentPassword: 'old', newPassword: next, confirmPassword: 'other' })), ['confirmPassword']);
});

test('only open organizations where the person is an employer are offered in the personal workspace', () => {
  const rows = [
    { organizationPublicId: '1', organizationStatus: 'approved', roles: ['employer'] },
    { organizationPublicId: '2', organizationStatus: 'suspended', roles: ['employer'] },
    { organizationPublicId: '3', organizationStatus: 'approved', roles: ['learner'] },
  ];
  assert.deepEqual(employerContexts(rows).map((row) => row.organizationPublicId), ['1']);
  assert.deepEqual(employerContexts(undefined), []);
});

test('closing someone else is asked for, and optional ticket numbers are left out when empty', async () => {
  const sent = [];
  const answer = (method) => async (url, body) => { sent.push({ method, url, body }); return { data: { data: {} } }; };
  const client = { post: answer('post'), patch: answer('patch') };
  await postAccountClosureRequest(client, 'u1', { reason: 'r', stepUpPassword: 'p', communityOwnerSuccessors: [] });
  await patchPlatformUserStatus(client, 'u1', { status: 'suspended', reason: 'r', stepUpPassword: 'p', externalRef: '' });
  await postPlatformRoleRequest(client, { userId: 'u1', roleCode: 'PLATFORM_ADMIN', action: 'revoke', reason: 'r', evidenceRef: ' ', stepUpPassword: 'p' });
  assert.equal(sent[0].url, '/admin/users/u1/closure-requests');
  assert.deepEqual(sent[0].body, { reason: 'r', stepUpPassword: 'p' });
  assert.equal(Object.hasOwn(sent[1].body, 'externalRef'), false);
  assert.equal(Object.hasOwn(sent[2].body, 'evidenceRef'), false);
});

test('the screens no longer close an account in one step or offer to pause a role', () => {
  assert.doesNotMatch(read('pages/PlatformUsersPage.jsx'), /status: 'disabled_pseudonymized'|incidentRef/u);
  assert.doesNotMatch(read('features/platform/PlatformGovernance.jsx'), /return .*\[[^\]]*'suspend'/u);
  assert.match(read('pages/AccountSettingsPage.jsx'), /<ChangePasswordSection \/>/u);
});

test('the reports tile of a Platform Admin leads nowhere, because moderators handle reports', () => {
  const tile = read('features/dashboard/PlatformDashboard.jsx').split(/\r?\n/u).find((line) => line.includes('escalatedReportsWaiting'));
  assert.doesNotMatch(tile, /\bto:/u);
});
