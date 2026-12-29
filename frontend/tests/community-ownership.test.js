/** Study groups in the interface: who runs a group, own content, archive, and which organizations are offered. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import axios from 'axios';
import { createMockAdapter } from '../src/api/mock-adapter.js';
import { createCommunityApi } from '../src/api/community-core.js';
import { getClosureSuccessors, postPlatformOrgAdminRemoval } from '../src/api/platform-admin-requests.js';
import { leaveOrganization, listGroupSuccessors, removeOrganizationMember } from '../src/api/org-members.js';
import { describeNotification } from '../src/features/notifications/notification-text.js';
import { visibilityLabel } from '../src/features/community/community-shared.js';
import { hasInternalOrgRole } from '../src/features/roles-policy.js';

const source = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');
const recorder = () => {
  const calls = [];
  const verb = (method) => async (url, ...rest) => { calls.push([method, url, ...rest]); return { data: { data: [] } }; };
  return { calls, client: Object.fromEntries(['get', 'post', 'patch', 'put', 'delete'].map((method) => [method, verb(method)])) };
};

test('an employer is an outside partner, so its organization is not offered for an internal group', () => {
  assert.equal(hasInternalOrgRole(['employer']), false);
  for (const role of ['learner', 'instructor', 'mentor', 'org_admin', 'LEARNER']) assert.equal(hasInternalOrgRole([role]), true);
  assert.match(source('features/community/CommunityDialogs.jsx'), /orgContexts\.filter\([^\n]*hasInternalOrgRole\(context\.roles\)/u);
});

test('an internal group is named with its organization, and only when the server sent the name', () => {
  assert.equal(visibilityLabel({ visibility: 'org_restricted', organizationName: 'Trường A' }), 'Nội bộ của Trường A');
  assert.equal(visibilityLabel({ visibility: 'org_restricted' }), 'Nội bộ tổ chức');
  assert.equal(visibilityLabel({ visibility: 'public', organizationName: 'Trường A' }), 'Công khai');
  const item = { event: 'GROUP_OWNER_OFFERED', params: { groupId: 'g', groupName: 'SQL' } };
  assert.match(describeNotification({ ...item, organization: { publicId: 'o', name: 'Trường A' } }).text, /SQL \(nội bộ Trường A\)/u);
  assert.doesNotMatch(describeNotification(item).text, /nội bộ/u);
  // Platform moderators work outside the organization and see the kind of group only.
  assert.doesNotMatch(source('pages/ModerationQueuePage.jsx'), /report\.organizationName/u);
});

test('every way out of an organization sends the chosen new owners, and asks the server who can take over', async () => {
  const { calls, client } = recorder();
  const successors = [{ groupPublicId: 'g', successorUserPublicId: 'u' }];
  await removeOrganizationMember(client, 'org', '7', { reason: 'r', successors });
  await leaveOrganization(client, 'org', { reason: 'r', successors });
  await leaveOrganization(client, 'org', { reason: 'r', successors: [] });
  await postPlatformOrgAdminRemoval(client, 'org', { userId: 'u', reason: 'r', stepUpPassword: 'p', communityOwnerSuccessors: successors });
  assert.deepEqual(calls[0][2].data, { reason: 'r', communityOwnerSuccessors: successors });
  assert.deepEqual(calls[1][2], { reason: 'r', communityOwnerSuccessors: successors });
  assert.deepEqual(calls[2][2], { reason: 'r' });
  assert.deepEqual(calls[3][2].communityOwnerSuccessors, successors);
  await listGroupSuccessors(client, 'org', '7', {});
  await listGroupSuccessors(client, 'org', null, { q: 'An' });
  await getClosureSuccessors(client, 'user', { organizationId: 'org' });
  assert.deepEqual(calls.slice(4).map((call) => [call[1], call[2].params]), [
    ['/orgs/org/members/7/group-successors', {}],
    ['/orgs/org/members/me/group-successors', { q: 'An' }],
    ['/admin/users/user/closure-successors', { organizationId: 'org' }],
  ]);
  for (const page of ['pages/OrgMemberAssignmentPage.jsx', 'features/account/OrgMembershipSection.jsx', 'features/platform/OrgAdminRoster.jsx', 'features/platform/ClosureRequestPanel.jsx']) {
    assert.match(source(page), /<GroupSuccessorPicker /u, page);
  }
});

async function signedIn() {
  const adapter = createMockAdapter(axios, { latencyMs: 0 });
  const send = (method) => (url, ...rest) => {
    const [data, options = {}] = ['get', 'delete'].includes(method) ? [undefined, rest[0]] : rest;
    return adapter({ method, url, data, params: options?.params, headers: {}, baseURL: '/api/v1' });
  };
  const client = Object.fromEntries(['get', 'post', 'patch', 'put', 'delete'].map((method) => [method, send(method)]));
  await client.post('/auth/login', { email: 'learner@example.test', password: 'mock-password' });
  return { api: createCommunityApi(client), client };
}
const code = (expected) => (error) => error.response?.data?.error?.code === expected;

test('the author edits and deletes own content, and moderators find what was deleted', async () => {
  const { api, client } = await signedIn();
  const group = await api.createGroup({ name: 'SQL', topic: 'SQL', visibility: 'public', charterAcknowledged: true });
  const post = await api.createPost(group.publicId, { postType: 'discussion', title: 'A', body: 'B', charterAcknowledged: true });
  await api.editContent(group.publicId, 'post', post.id, { title: 'A2', body: 'B2', charterAcknowledged: true });
  const [shown] = (await api.listGroupPosts(group.publicId)).posts;
  assert.deepEqual([shown.title, shown.isMine, Boolean(shown.editedAt)], ['A2', true, true]);
  await api.deleteContent(group.publicId, 'post', post.id);
  assert.deepEqual((await api.listGroupPosts(group.publicId)).posts, []);
  const deleted = (await client.get(`/community/groups/${group.publicId}/moderation-queue`, { params: { view: 'deleted' } })).data.data;
  assert.deepEqual(deleted.items.map((item) => item.contentTitle), ['A2']);
});

test('a member is blocked with a reason, the owner lifts it, and an invited owner stays pending', async () => {
  const { api } = await signedIn();
  const { publicId } = await api.createGroup({ name: 'SQL', topic: 'SQL', visibility: 'public', charterAcknowledged: true });
  await api.transferOwnership(publicId, 'mock-member-1');
  assert.equal((await api.getGroup(publicId)).ownerOffer.toMe, false);
  await api.decideOwnerOffer(publicId, 'cancel');
  assert.equal((await api.getGroup(publicId)).ownerOffer, undefined);
  await assert.rejects(api.endMembership(publicId, 'mock-member-1', 'block', ' '), code('VALIDATION_ERROR'));
  await api.endMembership(publicId, 'mock-member-1', 'block', 'Spam');
  assert.deepEqual((await api.listBlockedMembers(publicId)).map((item) => item.reason), ['Spam']);
  await api.unblockMember(publicId, 'mock-member-1');
  assert.deepEqual(await api.listBlockedMembers(publicId), []);
  await api.archiveGroup(publicId);
  assert.equal((await api.listMyGroups()).find((item) => item.publicId === publicId).status, 'archived');
  await api.restoreGroup(publicId);
  assert.equal((await api.getGroup(publicId)).status, 'active');
});

test('the group page asks before acting, hides reporting of own content, and is read-only once archived', () => {
  const thread = source('features/community/GroupThread.jsx');
  assert.match(thread, /if \(!item\.isMine\) \{\s+return \(\s+<button/u);
  assert.match(thread, /const canWrite = active && status === 'authenticated'/u);
  const dialog = source('features/community/GroupActionDialog.jsx');
  for (const kind of ['leave', 'offer', 'archive', 'restore', 'remove', 'delete']) assert.match(dialog, new RegExp(`kind === '${kind}'`, 'u'), kind);
});
