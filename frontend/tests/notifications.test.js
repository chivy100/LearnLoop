import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import axios from 'axios';
import { NOTIFICATION_EVENTS } from '../../backend/src/modules/notifications/notification.catalog.js';
import { createApiClient } from '../src/api/client-core.js';
import { createMockAdapter } from '../src/api/mock-adapter.js';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('every notice the server can send has a text, and no text is for an unknown notice', () => {
  const source = read('../src/features/notifications/notification-text.js');
  const table = source.slice(source.indexOf('const DESCRIBE = '), source.indexOf('export const DESCRIBED_EVENTS'));
  const described = [...table.matchAll(/^ {2}([A-Z_]+): \(/gmu)].map((match) => match[1]);
  assert.deepEqual(described.sort(), Object.keys(NOTIFICATION_EVENTS).sort());
  for (const [event, { params }] of Object.entries(NOTIFICATION_EVENTS)) {
    const line = table.split('\n').find((text) => text.startsWith(`  ${event}: `));
    for (const [, name] of line.matchAll(/params\.([a-zA-Z]+)/gu)) assert.ok(params.includes(name), `${event} reads "${name}", which the server never sends`);
  }
});

test('addresses in notices are pages that exist', () => {
  const app = read('../src/App.jsx');
  const source = read('../src/features/notifications/notification-text.js');
  for (const [, page] of source.matchAll(/orgPage\(item, [`']([a-z/-]+)/gu)) assert.ok(app.includes(`path="/orgs/:orgId/${page.replace(/\/$/u, '')}`), page);
  for (const [, page] of source.matchAll(/page: '([a-z/-]+)'/gu)) assert.ok(app.includes(`path="/orgs/:orgId/${page}"`), page);
  for (const [, page] of source.matchAll(/['"](\/platform-admin\/[a-z/-]+)['"]/gu)) assert.ok(app.includes(`path="${page}"`), page);
  assert.ok(app.includes('path="/notifications"'));
});

test('a background check never refreshes, ends or changes the session', async () => {
  const touched = [];
  const calls = [];
  const adapter = async (config) => {
    calls.push(config.url);
    const error = new axios.AxiosError('no', 'ERR', config, null, { status: config.url.includes('suspended') ? 403 : 401, data: { error: { code: config.url.includes('suspended') ? 'ACCOUNT_SUSPENDED' : 'TOKEN_EXPIRED' } }, headers: {}, config });
    throw error;
  };
  const { client } = createApiClient({
    axios, adapter, getAccessToken: () => 'token', setAccessToken: () => touched.push('token'),
    onSessionExpired: () => touched.push('expired'), onSessionRecoveryNeeded: () => touched.push('recovery'), onOrganizationContextInvalid: () => touched.push('context'),
  });
  await assert.rejects(client.get('/me/notifications/summary', { background: true }));
  await assert.rejects(client.get('/suspended', { background: true }));
  assert.deepEqual([touched, calls], [[], ['/me/notifications/summary', '/suspended']]);
  await assert.rejects(client.get('/me/notifications'));
  assert.ok(calls.includes('/auth/refresh'), 'an ordinary request still refreshes');
});

test('sample data marks notices as read one by one or all at once', async () => {
  const client = axios.create({ baseURL: '/api/v1', adapter: createMockAdapter(axios, { latencyMs: 0 }) });
  await client.post('/auth/login', { email: 'learner@example.test', password: 'sample-password' });
  const before = (await client.get('/me/notifications/summary')).data.data;
  assert.equal(before.unread, 1);
  assert.equal((await client.get('/me/notifications', { params: { unread: 'true' } })).data.data.length, 1);
  assert.equal((await client.post('/me/notifications/read', { upToId: before.latestUnreadId })).data.data.unread, 0);
  assert.equal((await client.get('/me/notifications', { params: { unread: 'true' } })).data.data.length, 0);
});
