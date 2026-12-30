import assert from 'node:assert/strict';
import test from 'node:test';
import { sendOnce } from '../src/api/client-core.js';

function fake() {
  const sent = [];
  const finish = [];
  const send = (method) => (url, ...rest) => {
    sent.push([method, url, rest]);
    return new Promise((resolve, reject) => finish.push({ resolve, reject }));
  };
  return { sent, finish, client: { post: send('post'), put: send('put'), patch: send('patch'), delete: send('delete') } };
}

test('a repeated write is sent once while it runs and just after it succeeds', async () => {
  const { sent, finish, client } = fake();
  let clock = 0;
  sendOnce(client, () => 0, { now: () => clock });
  const first = client.post('/things', { name: 'a' });
  const second = client.post('/things', { name: 'a' });
  assert.equal(second, first);
  assert.equal(sent.length, 1);
  finish[0].resolve('ok');
  assert.equal(await second, 'ok');
  clock = 200;
  client.post('/things', { name: 'a' });
  assert.equal(sent.length, 1, 'a second press just after the answer is still the same press');
  clock = 600;
  client.post('/things', { name: 'a' });
  assert.equal(sent.length, 2, 'later, the same write can be made again');
});

test('on, off, on is sent in full', async () => {
  const { sent, finish, client } = fake();
  sendOnce(client, () => 0, { now: () => 0 });
  for (const [index, on] of [true, false, true].entries()) {
    const request = client.put('/follow/1', { on });
    finish[index].resolve('ok');
    await request;
  }
  assert.equal(sent.length, 3);
});

test('different writes are all sent', () => {
  const { sent, client } = fake();
  sendOnce(client);
  client.post('/things', { name: 'a' });
  client.post('/things', { name: 'b' });
  client.patch('/things', { name: 'a' });
  client.delete('/things/1');
  client.delete('/things/2');
  assert.equal(sent.length, 5);
});

test('a failed write can be retried', async () => {
  const { sent, finish, client } = fake();
  sendOnce(client);
  const first = client.put('/things/1', { name: 'a' });
  finish[0].reject(new Error('offline'));
  await assert.rejects(first, /offline/);
  client.put('/things/1', { name: 'a' });
  assert.equal(sent.length, 2);
});

test('uploads, cancelled writes and a new session are never shared', () => {
  const { sent, client } = fake();
  let session = 1;
  sendOnce(client, () => session);
  const body = new (class Upload {})();
  client.post('/files', body);
  client.post('/files', body);
  const stop = new AbortController();
  client.post('/things', { a: 1 }, { signal: stop.signal });
  stop.abort();
  client.post('/things', { a: 1 }, { signal: stop.signal });
  client.post('/notes', { a: 1 });
  session = 2;
  client.post('/notes', { a: 1 });
  assert.equal(sent.length, 6);
});
