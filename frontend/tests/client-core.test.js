import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import axios from 'axios';
import { createApiClient, oneTabAtATime, refreshInTurn } from '../src/api/client-core.js';

function getHeader(config, name) {
  return config.headers?.get?.(name) ?? config.headers?.[name] ?? config.headers?.[name.toLowerCase()];
}

function pathOf(config) {
  return new URL(config.url || '', 'http://learnloop.test').pathname;
}

function success(config, data = {}) {
  return { config, data: { data, meta: { requestId: 'test-request' } }, headers: {}, status: 200, statusText: 'OK' };
}

function failure(config, status, code) {
  const response = {
    config,
    data: { error: { code, message: 'Test error' } },
    headers: {},
    status,
    statusText: 'Test error',
  };
  return Promise.reject(new axios.AxiosError(`HTTP ${status}`, axios.AxiosError.ERR_BAD_RESPONSE, config, null, response));
}

function harness(adapter, callbacks = {}) {
  let token = 'old-access-token';
  let sessionGeneration = 0;
  const lifecycle = { expired: [], recovery: [], context: [], ...callbacks };
  const api = createApiClient({
    axios,
    adapter,
    getAccessToken: () => token,
    setAccessToken: (value) => { token = value; },
    getSessionGeneration: () => sessionGeneration,
    onSessionExpired: (error) => lifecycle.expired.push(error),
    onSessionRecoveryNeeded: (error) => lifecycle.recovery.push(error),
    onOrganizationContextInvalid: (code) => lifecycle.context.push(code),
  });
  return {
    ...api,
    lifecycle,
    getToken: () => token,
    setToken: (value) => { token = value; },
    advanceSessionGeneration: () => { sessionGeneration += 1; },
  };
}

test('cookie auth endpoints use CSRF and credentials without leaking Bearer tokens to public or refresh routes', async () => {
  const observed = [];
  const clientHarness = harness(async (config) => {
    observed.push(config);
    return success(config);
  });

  await clientHarness.client.post('/auth/login', { email: 'learner@example.test', password: 'not-a-real-secret' });
  await clientHarness.client.post('/auth/password-reset/request', { email: 'learner@example.test' });
  await clientHarness.client.post('/auth/refresh', {});
  await clientHarness.client.post('/auth/logout', {});
  await clientHarness.client.post('/auth/logout-all', {});
  await clientHarness.client.post('/users/me/delete-request', { confirmation: true, currentPassword: 'not-a-real-secret' });
  await clientHarness.client.get('/me/contexts');

  const byPath = new Map(observed.map((config) => [pathOf(config), config]));
  for (const route of ['/auth/login', '/auth/refresh', '/auth/logout', '/auth/logout-all', '/users/me/delete-request']) {
    assert.equal(getHeader(byPath.get(route), 'X-CSRF-Protection'), '1', `${route} CSRF header`);
    assert.equal(byPath.get(route).withCredentials, true, `${route} cookie credentials`);
  }
  assert.equal(getHeader(byPath.get('/auth/password-reset/request'), 'Authorization'), undefined);
  assert.equal(getHeader(byPath.get('/auth/password-reset/request'), 'X-CSRF-Protection'), undefined);
  assert.equal(getHeader(byPath.get('/auth/refresh'), 'Authorization'), undefined);
  assert.equal(getHeader(byPath.get('/auth/logout'), 'Authorization'), undefined);
  assert.equal(getHeader(byPath.get('/auth/logout-all'), 'Authorization'), 'Bearer old-access-token');
  assert.equal(getHeader(byPath.get('/users/me/delete-request'), 'Authorization'), 'Bearer old-access-token');
  assert.equal(getHeader(byPath.get('/users/me/delete-request'), 'Content-Type'), 'application/json');
  assert.equal(getHeader(byPath.get('/me/contexts'), 'Authorization'), 'Bearer old-access-token');
  assert.equal(getHeader(byPath.get('/auth/login'), 'Content-Type'), 'application/json');
});

test('parallel expired safe requests share one refresh and replay once with the new in-memory token', async () => {
  let refreshCalls = 0;
  const adapter = async (config) => {
    const path = pathOf(config);
    if (path.endsWith('/auth/refresh')) {
      refreshCalls += 1;
      await new Promise((resolve) => setTimeout(resolve, 15));
      return success(config, { accessToken: 'new-access-token' });
    }
    if (getHeader(config, 'Authorization') === 'Bearer old-access-token') return failure(config, 401, 'TOKEN_EXPIRED');
    return success(config, { path });
  };
  const clientHarness = harness(adapter);

  const [first, second] = await Promise.all([
    clientHarness.client.get('/items/first'),
    clientHarness.client.get('/items/second'),
  ]);

  assert.equal(refreshCalls, 1);
  assert.equal(first.data.data.path.endsWith('/items/first'), true);
  assert.equal(second.data.data.path.endsWith('/items/second'), true);
  assert.equal(clientHarness.getToken(), 'new-access-token');
});

test('late stale 401 reuses the completed refresh token instead of starting another refresh', async () => {
  let refreshCalls = 0;
  let releaseSlowRequest;
  let slowRequestStarted;
  const slowStarted = new Promise((resolve) => { slowRequestStarted = resolve; });
  const slowGate = new Promise((resolve) => { releaseSlowRequest = resolve; });
  const adapter = async (config) => {
    const path = pathOf(config);
    if (path.endsWith('/auth/refresh')) {
      refreshCalls += 1;
      return success(config, { accessToken: 'new-access-token' });
    }
    if (path.endsWith('/slow') && getHeader(config, 'Authorization') === 'Bearer old-access-token') {
      slowRequestStarted();
      await slowGate;
      return failure(config, 401, 'TOKEN_EXPIRED');
    }
    if (getHeader(config, 'Authorization') === 'Bearer old-access-token') {
      return failure(config, 401, 'TOKEN_EXPIRED');
    }
    return success(config, { path });
  };
  const clientHarness = harness(adapter);

  const slowRequest = clientHarness.client.get('/slow');
  await slowStarted;
  const fastResult = await clientHarness.client.get('/fast');
  releaseSlowRequest();
  const slowResult = await slowRequest;

  assert.equal(refreshCalls, 1);
  assert.equal(fastResult.data.data.path.endsWith('/fast'), true);
  assert.equal(slowResult.data.data.path.endsWith('/slow'), true);
  assert.equal(clientHarness.getToken(), 'new-access-token');
});

test('late stale mutation is not refreshed again or replayed after the session token rotates', async () => {
  let refreshCalls = 0;
  let writeCalls = 0;
  let releaseWrite;
  let writeStarted;
  const writeStartedPromise = new Promise((resolve) => { writeStarted = resolve; });
  const writeGate = new Promise((resolve) => { releaseWrite = resolve; });
  const adapter = async (config) => {
    const path = pathOf(config);
    if (path.endsWith('/auth/refresh')) {
      refreshCalls += 1;
      return success(config, { accessToken: 'new-access-token' });
    }
    if (path.endsWith('/write')) {
      writeCalls += 1;
      if (getHeader(config, 'Authorization') === 'Bearer old-access-token') {
        writeStarted();
        await writeGate;
        return failure(config, 401, 'TOKEN_EXPIRED');
      }
    }
    if (getHeader(config, 'Authorization') === 'Bearer old-access-token') {
      return failure(config, 401, 'TOKEN_EXPIRED');
    }
    return success(config, { path });
  };
  const clientHarness = harness(adapter);

  const writeRequest = clientHarness.client.post('/write', { value: 'once' });
  await writeStartedPromise;
  await clientHarness.client.get('/fast');
  releaseWrite();

  await assert.rejects(writeRequest, (error) => error.response.status === 401);
  assert.equal(refreshCalls, 1);
  assert.equal(writeCalls, 1);
});

test('responses from a prior login generation do not refresh or replay into the new session', async () => {
  let refreshCalls = 0;
  let releaseOldRequest;
  let oldRequestStarted;
  const oldStarted = new Promise((resolve) => { oldRequestStarted = resolve; });
  const oldGate = new Promise((resolve) => { releaseOldRequest = resolve; });
  const adapter = async (config) => {
    const path = pathOf(config);
    if (path.endsWith('/auth/refresh')) {
      refreshCalls += 1;
      return success(config, { accessToken: 'unexpected-refresh-token' });
    }
    if (path.endsWith('/old-session')) {
      oldRequestStarted();
      await oldGate;
      return failure(config, 401, 'TOKEN_EXPIRED');
    }
    return success(config);
  };
  const clientHarness = harness(adapter);

  const oldRequest = clientHarness.client.get('/old-session');
  await oldStarted;
  clientHarness.advanceSessionGeneration();
  clientHarness.setToken('new-login-token');
  releaseOldRequest();

  await assert.rejects(oldRequest, (error) => error.response.status === 401);
  assert.equal(refreshCalls, 0);
  assert.equal(clientHarness.getToken(), 'new-login-token');
});

test('403 and 409 keep their status and never trigger refresh', async () => {
  let refreshCalls = 0;
  const adapter = async (config) => {
    if (pathOf(config).endsWith('/auth/refresh')) refreshCalls += 1;
    if (pathOf(config).endsWith('/forbidden')) return failure(config, 403, 'FORBIDDEN');
    if (pathOf(config).endsWith('/conflict')) return failure(config, 409, 'CONCURRENT_REFRESH_RETRY');
    return failure(config, 503, 'SERVICE_UNAVAILABLE');
  };
  const clientHarness = harness(adapter);

  await assert.rejects(clientHarness.client.get('/forbidden'), (error) => error.response.status === 403);
  await assert.rejects(clientHarness.client.get('/conflict'), (error) => error.response.status === 409);
  await assert.rejects(clientHarness.client.get('/unavailable'), (error) => error.response.status === 503);
  assert.equal(refreshCalls, 0);
});

test('a protected request is replayed at most once after refresh', async () => {
  let protectedCalls = 0;
  let refreshCalls = 0;
  const adapter = async (config) => {
    if (pathOf(config).endsWith('/auth/refresh')) {
      refreshCalls += 1;
      return success(config, { accessToken: 'new-access-token' });
    }
    protectedCalls += 1;
    return failure(config, 401, 'TOKEN_EXPIRED');
  };
  const clientHarness = harness(adapter);

  await assert.rejects(clientHarness.client.get('/always-expired'), (error) => error.response.status === 401);
  assert.equal(protectedCalls, 2);
  assert.equal(refreshCalls, 1);
});

test('context invalidation notifies the session provider and does not refresh a 403', async () => {
  let refreshCalls = 0;
  const adapter = async (config) => {
    if (pathOf(config).endsWith('/auth/refresh')) refreshCalls += 1;
    return failure(config, 403, 'ORG_SUSPENDED');
  };
  const clientHarness = harness(adapter);

  await assert.rejects(clientHarness.client.get('/orgs/org-1/records'), (error) => error.response.status === 403);
  assert.deepEqual(clientHarness.lifecycle.context, ['ORG_SUSPENDED']);
  assert.equal(refreshCalls, 0);
});

test('account suspension and terminal token failures clear the in-memory token without refresh', async () => {
  const observedPaths = [];
  const adapter = async (config) => {
    observedPaths.push(pathOf(config));
    if (pathOf(config).endsWith('/suspended')) return failure(config, 403, 'ACCOUNT_SUSPENDED');
    if (pathOf(config).endsWith('/expired-session')) return failure(config, 401, 'SESSION_EXPIRED');
    return failure(config, 401, 'TOKEN_VERSION_STALE');
  };
  const clientHarness = harness(adapter);

  await assert.rejects(clientHarness.client.get('/suspended'), (error) => error.response.status === 403);
  assert.equal(clientHarness.lifecycle.expired.length, 1);
  assert.equal(clientHarness.getToken(), null);
  clientHarness.setToken('new-access-token');
  await assert.rejects(clientHarness.client.get('/stale-token-version'), (error) => error.response.status === 401);
  assert.equal(clientHarness.lifecycle.expired.length, 2);
  clientHarness.setToken('another-token');
  await assert.rejects(clientHarness.client.get('/expired-session'), (error) => error.response.status === 401);
  assert.equal(clientHarness.lifecycle.expired.length, 3);
  assert.equal(observedPaths.some((path) => path.endsWith('/auth/refresh')), false);
});

test('unsafe requests refresh the token but are not replayed without an idempotency contract', async () => {
  let writes = 0;
  let refreshCalls = 0;
  const adapter = async (config) => {
    const path = pathOf(config);
    if (path.endsWith('/auth/refresh')) {
      refreshCalls += 1;
      return success(config, { accessToken: 'new-access-token' });
    }
    writes += 1;
    return failure(config, 401, 'TOKEN_EXPIRED');
  };
  const clientHarness = harness(adapter);

  await assert.rejects(clientHarness.client.post('/records', { value: 'write' }), (error) => error.response.status === 401);
  assert.equal(writes, 1);
  assert.equal(refreshCalls, 1);
  assert.equal(clientHarness.getToken(), 'new-access-token');
});

test('failed refresh clears the token and reports one terminal session event without looping', async () => {
  let protectedCalls = 0;
  let refreshCalls = 0;
  const adapter = async (config) => {
    if (pathOf(config).endsWith('/auth/refresh')) {
      refreshCalls += 1;
      return failure(config, 401, 'SESSION_EXPIRED');
    }
    protectedCalls += 1;
    return failure(config, 401, 'TOKEN_EXPIRED');
  };
  const clientHarness = harness(adapter);

  await assert.rejects(clientHarness.client.get('/private'), (error) => error.response.status === 401);
  assert.equal(protectedCalls, 1);
  assert.equal(refreshCalls, 1);
  assert.equal(clientHarness.getToken(), null);
  assert.equal(clientHarness.lifecycle.expired.length, 1);
  assert.equal(clientHarness.lifecycle.recovery.length, 0);
});

test('a CSRF 403 during refresh enters recovery instead of being treated as an expired account', async () => {
  const adapter = async (config) => {
    if (pathOf(config).endsWith('/auth/refresh')) return failure(config, 403, 'CSRF_ORIGIN_MISMATCH');
    return failure(config, 401, 'TOKEN_EXPIRED');
  };
  const clientHarness = harness(adapter);

  await assert.rejects(clientHarness.client.get('/csrf-failure'), (error) => error.response.status === 401);
  assert.equal(clientHarness.getToken(), null);
  assert.equal(clientHarness.lifecycle.expired.length, 0);
  assert.equal(clientHarness.lifecycle.recovery.length, 1);
});

test('FormData uploads transmit multipart/form-data with a boundary over HTTP without application/json override', async (t) => {
  let receivedHeaders = null;
  const server = http.createServer((req, res) => {
    receivedHeaders = req.headers;
    req.resume();
    req.once('end', () => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: { ok: true }, meta: { requestId: 'req-1' } }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const api = createApiClient({
    axios,
    baseURL: `http://127.0.0.1:${server.address().port}/api/v1`,
    getAccessToken: () => 'old-access-token',
    setAccessToken: () => {},
  });
  const formData = new FormData();
  formData.append('file', new Blob(['title\nEngineer\n'], { type: 'text/csv' }), 'jobs.csv');

  await api.client.post('/admin/market/import-batches/1/preview', formData, {
    headers: { 'Idempotency-Key': 'key-1' },
  });

  assert.match(String(receivedHeaders['content-type']), /^multipart\/form-data;\s*boundary=/i);
  assert.equal(receivedHeaders['idempotency-key'], 'key-1');
  assert.equal(receivedHeaders.authorization, 'Bearer old-access-token');
});

function tabLocks() {
  let last = Promise.resolve();
  return {
    request(name, { signal }, run) {
      const turn = last.then(() => { signal.throwIfAborted(); return run(); });
      last = turn.catch(() => {});
      return Promise.race([turn, new Promise((_, reject) => { signal.addEventListener('abort', () => reject(signal.reason)); })]);
    },
  };
}

test('tabs opened together refresh the session one after another', async () => {
  const locks = tabLocks();
  let active = 0;
  let most = 0;
  const refresh = async () => {
    active += 1;
    most = Math.max(most, active);
    await new Promise((resolve) => setTimeout(resolve, 5));
    active -= 1;
    return 'token';
  };
  assert.deepEqual(await Promise.all([1, 2, 3, 4, 5].map(() => oneTabAtATime(refresh, { locks }))), Array(5).fill('token'));
  assert.equal(most, 1);
});

test('a stuck tab, a refused refresh, and a browser without locks never block signing in again', async () => {
  const locks = tabLocks();
  let release;
  const stuck = oneTabAtATime(() => new Promise((resolve) => { release = resolve; }), { locks });
  assert.equal(await oneTabAtATime(async () => 'own turn', { locks, waitMs: 20 }), 'own turn');
  release('late');
  assert.equal(await stuck, 'late');
  let calls = 0;
  await assert.rejects(oneTabAtATime(async () => { calls += 1; throw new Error('refused'); }, { locks: tabLocks() }), /refused/u);
  assert.equal(calls, 1);
  assert.equal(await oneTabAtATime(async () => 'direct', { locks: undefined }), 'direct');
});

test('every refresh of the session goes through the shared queue and repeats only for another tab', async () => {
  const refused = (status, code) => Object.assign(new Error(code), { response: { status, headers: { 'retry-after': '0.01' }, data: { error: { code } } } });
  let calls = 0;
  assert.equal(await refreshInTurn(async () => { calls += 1; if (calls === 1) throw refused(409, 'CONCURRENT_REFRESH_RETRY'); return 'ok'; }, { locks: tabLocks() }), 'ok');
  assert.equal(calls, 2);
  calls = 0;
  await assert.rejects(refreshInTurn(async () => { calls += 1; throw refused(401, 'SESSION_REVOKED'); }, { locks: tabLocks() }), /SESSION_REVOKED/u);
  assert.equal(calls, 1);
  const { readFileSync, readdirSync } = await import('node:fs');
  const src = new URL('../src/', import.meta.url);
  for (const name of readdirSync(src, { recursive: true }).filter((file) => /\.jsx?$/u.test(file) && !file.endsWith('mock-adapter.js'))) {
    for (const line of readFileSync(new URL(name.replaceAll('\\', '/'), src), 'utf8').split('\n')) {
      if (/post\('\/auth\/refresh'/u.test(line)) assert.match(line, /refreshInTurn\(/u, name);
    }
  }
});
