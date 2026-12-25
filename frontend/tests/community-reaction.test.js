import test from 'node:test';
import assert from 'node:assert/strict';
import axios from 'axios';
import { createMockAdapter } from '../src/api/mock-adapter.js';
import {
  executePostReactionToggle,
  isReactionPressed,
  togglePostReaction,
} from '../src/api/community-reaction.js';

function req(adapter, method, url, data = undefined, headers = {}) {
  return adapter({ method, url, data, headers, baseURL: '/api/v1', withCredentials: true }).then((result) => result);
}

function makeApiClient(adapter, calls) {
  return {
    get: async (url) => {
      calls.push({ method: 'get', url });
      return adapter({ method: 'get', url, baseURL: '/api/v1', withCredentials: true });
    },
    put: async (url, data) => {
      calls.push({ method: 'put', url, data });
      return adapter({ method: 'put', url, data, baseURL: '/api/v1', withCredentials: true });
    },
    delete: async (url, config) => {
      calls.push({ method: 'delete', url, data: config?.data });
      return adapter({ method: 'delete', url, data: config?.data, baseURL: '/api/v1', withCredentials: true });
    },
  };
}

async function setupGroupWithPost() {
  const adapter = createMockAdapter(axios, { latencyMs: 0 });
  await req(adapter, 'post', '/auth/login', { email: 'learner@example.test', password: 'mock-password' });
  const group = (await req(adapter, 'post', '/community/groups', { name: 'Reaction Lab', topic: 'JS', visibility: 'public', charterAcknowledged: true })).data.data;
  const post = (await req(adapter, 'post', `/community/groups/${group.publicId}/posts`, { postType: 'discussion', title: 'Hello', body: 'Test body', charterAcknowledged: true })).data.data;
  return { adapter, groupId: group.publicId, postId: post.id };
}

test('(1) un-reacted post calls PUT even when reactionCounts.like > 0 from another user', async () => {
  const calls = [];
  const apiClient = {
    put: async (url, data) => { calls.push({ method: 'put', url, data }); return { status: 200 }; },
    delete: async (url, config) => { calls.push({ method: 'delete', url, config }); return { status: 204 }; },
  };
  const post = { id: 1, reactionCounts: { like: 1, helpful: 0, insightful: 0, thanks: 0 }, viewerReaction: null };
  const result = await togglePostReaction({
    apiClient,
    groupId: 'grp-1',
    post,
    reactionType: 'LIKE',
    reactionKey: 'like',
    authenticated: true,
    inFlightKeys: new Set(),
  });
  assert.deepEqual(result, { action: 'put', skipped: false });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'put');
  assert.deepEqual(calls[0].data, { reactionType: 'LIKE', charterAcknowledged: true });
});

test('(2) already-reacted post calls DELETE with charterAcknowledged payload', async () => {
  const calls = [];
  const apiClient = {
    put: async (url, data) => { calls.push({ method: 'put', url, data }); return { status: 200 }; },
    delete: async (url, config) => { calls.push({ method: 'delete', url, config }); return { status: 204 }; },
  };
  const post = { id: 1, reactionCounts: { like: 2, helpful: 0, insightful: 0, thanks: 0 }, viewerReaction: 'like' };
  const result = await togglePostReaction({
    apiClient,
    groupId: 'grp-1',
    post,
    reactionType: 'LIKE',
    reactionKey: 'like',
    authenticated: true,
    inFlightKeys: new Set(),
  });
  assert.deepEqual(result, { action: 'delete', skipped: false });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'delete');
  assert.deepEqual(calls[0].config, { data: { charterAcknowledged: true } });
});

test('(3)-(5) PUT and DELETE update mock server state and reload matches UI state', async () => {
  const { adapter, groupId } = await setupGroupWithPost();
  const calls = [];
  const apiClient = makeApiClient(adapter, calls);
  const inFlightKeys = new Set();

  let thread = (await apiClient.get(`/community/groups/${groupId}/posts`)).data.data;
  const reloadThread = async () => {
    thread = (await apiClient.get(`/community/groups/${groupId}/posts`)).data.data;
  };
  assert.equal(thread.posts[0].viewerReaction, null);
  assert.equal(thread.posts[0].reactionCounts.like, 0);

  // Toggle ON (PUT)
  const putRes = await executePostReactionToggle({
    apiClient,
    groupId,
    post: thread.posts[0],
    reactionType: 'LIKE',
    reactionKey: 'like',
    authenticated: true,
    inFlightKeys,
    reloadThread,
  });
  assert.equal(putRes.action, 'put');
  assert.equal(thread.posts[0].viewerReaction, 'like');
  assert.equal(thread.posts[0].reactionCounts.like, 1);
  assert.equal(isReactionPressed({ viewerReaction: thread.posts[0].viewerReaction, reactionKey: 'like', authenticated: true }), true);

  // Simulate page reload fetch
  await reloadThread();
  assert.equal(thread.posts[0].viewerReaction, 'like');
  assert.equal(thread.posts[0].reactionCounts.like, 1);

  // Toggle OFF (DELETE)
  const delRes = await executePostReactionToggle({
    apiClient,
    groupId,
    post: thread.posts[0],
    reactionType: 'LIKE',
    reactionKey: 'like',
    authenticated: true,
    inFlightKeys,
    reloadThread,
  });
  assert.equal(delRes.action, 'delete');
  assert.equal(thread.posts[0].viewerReaction, null);
  assert.equal(thread.posts[0].reactionCounts.like, 0);
  assert.equal(isReactionPressed({ viewerReaction: thread.posts[0].viewerReaction, reactionKey: 'like', authenticated: true }), false);

  // Simulate page reload fetch after DELETE
  await reloadThread();
  assert.equal(thread.posts[0].viewerReaction, null);
  assert.equal(thread.posts[0].reactionCounts.like, 0);
});

test('(6) request error preserves prior reaction state and surfaces error', async () => {
  const initialPost = { id: 7, reactionCounts: { like: 2, helpful: 0, insightful: 0, thanks: 0 }, viewerReaction: 'like' };
  let thread = { posts: [initialPost] };
  let capturedError = null;
  let reloadCount = 0;
  const apiError = Object.assign(new Error('Server error'), { response: { status: 500 } });
  const failingClient = {
    put: async () => { throw apiError; },
    delete: async () => { throw apiError; },
  };
  const result = await executePostReactionToggle({
    apiClient: failingClient,
    groupId: 'grp-1',
    post: thread.posts[0],
    reactionType: 'LIKE',
    reactionKey: 'like',
    authenticated: true,
    inFlightKeys: new Set(),
    reloadThread: async () => { reloadCount += 1; },
    setError: (err) => { capturedError = err; },
  });
  assert.equal(result.error, apiError);
  assert.equal(capturedError, apiError);
  assert.equal(reloadCount, 0);
  assert.equal(thread.posts[0].viewerReaction, 'like');
  assert.equal(thread.posts[0].reactionCounts.like, 2);
});

test('(7) rapid double-click prevents duplicate in-flight request on the same post', async () => {
  let resolvePut;
  let requestCount = 0;
  const apiClient = {
    put: () => new Promise((resolve) => {
      requestCount += 1;
      resolvePut = () => resolve({ status: 200 });
    }),
    delete: async () => ({ status: 204 }),
  };
  const inFlightKeys = new Set();
  const post = { id: 42, reactionCounts: { like: 0 }, viewerReaction: null };

  const firstPromise = togglePostReaction({
    apiClient,
    groupId: 'grp-1',
    post,
    reactionType: 'LIKE',
    reactionKey: 'like',
    authenticated: true,
    inFlightKeys,
  });
  const secondResult = await togglePostReaction({
    apiClient,
    groupId: 'grp-1',
    post,
    reactionType: 'LIKE',
    reactionKey: 'like',
    authenticated: true,
    inFlightKeys,
  });
  assert.deepEqual(secondResult, { action: null, skipped: true });
  assert.equal(requestCount, 1);

  resolvePut();
  const firstResult = await firstPromise;
  assert.deepEqual(firstResult, { action: 'put', skipped: false });
  assert.equal(inFlightKeys.size, 0);
});

test('(8) aria-pressed logic is true only for active authenticated reaction and false for unauthenticated', () => {
  assert.equal(isReactionPressed({ viewerReaction: 'like', reactionKey: 'like', authenticated: true }), true);
  assert.equal(isReactionPressed({ viewerReaction: 'LIKE', reactionKey: 'like', authenticated: true }), true);
  assert.equal(isReactionPressed({ viewerReaction: 'like', reactionKey: 'helpful', authenticated: true }), false);
  assert.equal(isReactionPressed({ viewerReaction: null, reactionKey: 'like', authenticated: true }), false);
  assert.equal(isReactionPressed({ viewerReaction: 'like', reactionKey: 'like', authenticated: false }), false);
});
