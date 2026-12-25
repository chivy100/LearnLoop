import test from 'node:test';
import assert from 'node:assert/strict';
import axios from 'axios';
import { createMockAdapter } from '../src/api/mock-adapter.js';

function request(adapter, method, url, data = undefined, headers = {}) {
  return adapter({ method, url, data, headers, baseURL: '/api/v1', withCredentials: true }).then((result) => result.data);
}

test('Community mock exposes Charter and public groups without authentication', async () => {
  const adapter = createMockAdapter(axios, { latencyMs: 0 });
  const charter = await request(adapter, 'get', '/community/charter');
  const groups = await request(adapter, 'get', '/community/groups');
  assert.equal(charter.data.principles.length, 4);
  // Exact public list contract (CommunityService.listGroups), including the seeded demo group.
  assert.deepEqual(groups.data, [{
    publicId: '99999999-9999-4999-8999-999999999999',
    name: 'Nhóm học tập JavaScript',
    topic: 'JavaScript',
    description: 'Nhóm trao đổi thực hành JavaScript và kiểm thử.',
    visibility: 'public',
    createdAt: '2026-12-01T08:00:00.000Z',
    memberCount: 3,
  }]);
});

test('Community mock never lists non-public groups in public discovery', async () => {
  const adapter = createMockAdapter(axios, { latencyMs: 0 });
  await request(adapter, 'post', '/auth/login', { email: 'learner@example.test', password: 'mock-password' });
  const hidden = await request(adapter, 'post', '/community/groups', { name: 'Private', topic: 'AI', visibility: 'restricted', charterAcknowledged: true });
  const groups = await request(adapter, 'get', '/community/groups');
  assert.ok(groups.data.every((group) => group.visibility === 'public'));
  assert.ok(!groups.data.some((group) => group.publicId === hidden.data.publicId));
});

test('Community mock requires sign-in and Charter acknowledgement for group creation', async () => {
  const adapter = createMockAdapter(axios, { latencyMs: 0 });
  await assert.rejects(request(adapter, 'post', '/community/groups', { name: 'Study', topic: 'AI', visibility: 'public', charterAcknowledged: true }), (error) => error.response?.status === 401);
  await request(adapter, 'post', '/auth/login', { email: 'learner@example.test', password: 'mock-password' });
  await assert.rejects(request(adapter, 'post', '/community/groups', { name: 'Study', topic: 'AI', visibility: 'public', charterAcknowledged: false }), (error) => error.response?.status === 422);
});

test('Community mock supports a group, discussion, comment and positive reaction using in-memory fixtures', async () => {
  const adapter = createMockAdapter(axios, { latencyMs: 0 });
  await request(adapter, 'post', '/auth/login', { email: 'learner@example.test', password: 'mock-password' });
  const created = await request(adapter, 'post', '/community/groups', { name: 'Study', topic: 'AI', visibility: 'public', charterAcknowledged: true });
  const groupId = created.data.publicId;
  const group = await request(adapter, 'get', `/community/groups/${groupId}`);
  assert.equal(group.data.viewerRoleCode, 'group_owner');
  const members = await request(adapter, 'get', `/community/groups/${groupId}/members`);
  assert.equal(members.data[0].roleCode, 'member');
  const assigned = await request(adapter, 'patch', `/community/groups/${groupId}/members/mock-member-1/role`, { roleCode: 'group_moderator', charterAcknowledged: true });
  assert.equal(assigned.data.roleCode, 'group_moderator');
  const post = await request(adapter, 'post', `/community/groups/${groupId}/posts`, { postType: 'discussion', title: 'Question', body: 'Help?', charterAcknowledged: true });
  assert.equal(post.data.postType, 'discussion');
  const comment = await request(adapter, 'post', `/community/groups/${groupId}/posts/${post.data.id}/comments`, { body: 'Sure', charterAcknowledged: true });
  assert.equal(comment.data.depth, 1);
  const reaction = await request(adapter, 'put', `/community/groups/${groupId}/items/post/${post.data.id}/reaction`, { reactionType: 'LIKE', charterAcknowledged: true });
  assert.equal(reaction.data.reactionType, 'like');
  const thread = await request(adapter, 'get', `/community/groups/${groupId}/posts`);
  assert.equal(thread.data.posts.length, 1);
  const report = await request(adapter, 'post', '/community/reports', { groupId, postId: post.data.id, reasonCategory: 'spam', details: 'Repeated spam' });
  const queue = await request(adapter, 'get', `/community/groups/${groupId}/moderation-queue`);
  assert.equal(queue.data.items[0].reportId, report.data.reportId);
  assert.equal(Object.hasOwn(queue.data.items[0], 'reporterUserId'), false);
  assert.deepEqual(queue.data.pagination, { limit: 20, offset: 0, hasMore: false });
  const action = await request(adapter, 'post', `/community/groups/${groupId}/reports/${report.data.reportId}/action`, { action: 'hide', moderatorReason: 'Violates group rules' });
  assert.equal(action.data.visibilityStatus, 'hidden_by_mod');
  await assert.rejects(request(adapter, 'post', '/admin/reports/1/action', { action: 'dismiss', moderatorReason: 'No platform role' }), (error) => error.response?.status === 403);
});
