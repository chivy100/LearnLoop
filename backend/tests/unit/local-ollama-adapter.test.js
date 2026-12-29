import assert from 'node:assert/strict';
import test from 'node:test';
import { AiAdapterErrorCodes } from '../../src/modules/ai-governance-gateway/ai-adapter-errors.js';
import {
  AiAdapterError,
  DEFAULT_OLLAMA_MIN_FREE_RAM_BYTES,
  createBoundedExecutionQueue,
  createLocalOllamaClient,
  validateLoopbackBaseUrl,
} from '../../src/modules/ai-governance-gateway/local-ollama-client.js';
import { EventEmitter } from 'node:events';
import { createDisconnectAbortController } from '../../src/http/middleware/disconnect-abort.js';
import { createLogger, redactValue } from '../../src/infra/logger.js';

function jsonResponse(body, { status = 200, headers = {} } = {}) {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

test('validateLoopbackBaseUrl allows loopback HTTP origins and rejects remote, LAN, creds, path, query, and hash', () => {
  assert.equal(validateLoopbackBaseUrl('http://127.0.0.1:11434'), 'http://127.0.0.1:11434');
  assert.equal(validateLoopbackBaseUrl('http://localhost:11434/'), 'http://localhost:11434');
  assert.equal(validateLoopbackBaseUrl('http://[::1]:11434'), 'http://[::1]:11434');

  const invalidUrls = [
    '',
    'not-a-url',
    'https://127.0.0.1:11434',
    'http://192.168.1.10:11434',
    'http://0.0.0.0:11434',
    'http://10.0.0.2:11434',
    'http://ollama.example.com:11434',
    'http://user:pass@127.0.0.1:11434',
    'http://:@127.0.0.1:11434',
    'http://@127.0.0.1:11434',
    'http://127.0.0.1',
    'http://127.0.0.1:3306',
    'http://127.0.0.1:3307',
    'http://127.0.0.1:11434/api/chat',
    'http://127.0.0.1:11434?x=1',
    'http://127.0.0.1:11434#frag',
  ];
  for (const url of invalidUrls) {
    assert.throws(
      () => validateLoopbackBaseUrl(url),
      (err) => err instanceof AiAdapterError && err.code === AiAdapterErrorCodes.INVALID_BASE_URL,
      `Expected rejection for ${url}`,
    );
  }
});

test('createBoundedExecutionQueue enforces concurrency=1, rejects overflow with AI_BUSY, and cancels queued callers', async () => {
  const queue = createBoundedExecutionQueue({ maxConcurrent: 1, maxWaiting: 1 });
  let releaseFirst;
  const firstStarted = new Promise((resolve) => {
    void queue.run(async () => {
      resolve();
      await new Promise((done) => { releaseFirst = done; });
      return 'first';
    });
  });
  await firstStarted;
  assert.equal(queue.getStats().active, 1);

  const ac = new AbortController();
  const second = queue.run(async () => 'second', { signal: ac.signal });
  assert.equal(queue.getStats().waiting, 1);

  await assert.rejects(
    queue.run(async () => 'third'),
    (err) => err instanceof AiAdapterError && err.code === AiAdapterErrorCodes.AI_BUSY && err.statusCode === 503,
  );

  ac.abort();
  await assert.rejects(
    second,
    (err) => err instanceof AiAdapterError && err.code === AiAdapterErrorCodes.CLIENT_CANCELLED,
  );
  assert.equal(queue.getStats().waiting, 0);

  releaseFirst();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(queue.getStats().active, 0);
  queue.close();
  await assert.rejects(
    queue.run(async () => 'after-close'),
    (err) => err instanceof AiAdapterError && err.code === AiAdapterErrorCodes.LOCAL_RUNTIME_UNAVAILABLE,
  );
});

test('local Ollama client normalizes JSON, enforces redirect:error, handles fences, tokens, and error codes', async () => {
  const calls = [];
  const client = createLocalOllamaClient({
    baseUrl: 'http://127.0.0.1:11434',
    defaultModel: 'gemma3:1b-it-qat',
    maxResponseBytes: 4096,
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      assert.equal(init.redirect, 'error');
      return jsonResponse({
        model: 'gemma3:1b-it-qat',
        message: { content: '```json\n{"ok":true}\n```' },
        prompt_eval_count: 112,
        eval_count: 24,
        load_duration: 1000,
        eval_duration: 2000,
      });
    },
  });

  const ok = await client.generateJson({ systemPrompt: 'sys', userPrompt: 'usr', formatSchema: { type: 'object' } });
  assert.deepEqual(ok.json, { ok: true });
  assert.equal(ok.provider, 'ollama');
  assert.equal(ok.model, 'gemma3:1b-it-qat');
  assert.equal(ok.promptTokens, 112);
  assert.equal(ok.completionTokens, 24);
  assert.equal(calls[0].url, 'http://127.0.0.1:11434/api/chat');
  assert.equal(JSON.parse(calls[0].init.body).stream, false);

  const missingModelClient = createLocalOllamaClient({
    fetchImpl: async () => jsonResponse({ error: "model 'gemma4:e2b' not found" }, { status: 404 }),
  });
  await assert.rejects(
    missingModelClient.generateJson({ model: 'gemma4:e2b', systemPrompt: 's', userPrompt: 'u' }),
    (err) => err instanceof AiAdapterError && err.code === AiAdapterErrorCodes.MODEL_MISSING,
  );

  const invalidJsonClient = createLocalOllamaClient({
    fetchImpl: async () => jsonResponse({ model: 'gemma3:1b-it-qat', message: { content: 'not json {' } }),
  });
  await assert.rejects(
    invalidJsonClient.generateJson({ systemPrompt: 's', userPrompt: 'u' }),
    (err) => err instanceof AiAdapterError && err.code === AiAdapterErrorCodes.INVALID_JSON,
  );

  const emptyClient = createLocalOllamaClient({
    fetchImpl: async () => jsonResponse({ model: 'gemma3:1b-it-qat', message: { content: '   ' } }),
  });
  await assert.rejects(
    emptyClient.generateJson({ systemPrompt: 's', userPrompt: 'u' }),
    (err) => err instanceof AiAdapterError && err.code === AiAdapterErrorCodes.EMPTY_OUTPUT,
  );

  const oversizeClient = createLocalOllamaClient({
    maxResponseBytes: 4096,
    fetchImpl: async () => jsonResponse('x'.repeat(5000)),
  });
  await assert.rejects(
    oversizeClient.generateJson({ systemPrompt: 's', userPrompt: 'u' }),
    (err) => err instanceof AiAdapterError && err.code === AiAdapterErrorCodes.RESPONSE_TOO_LARGE,
  );

  const offlineClient = createLocalOllamaClient({
    fetchImpl: async () => { throw new TypeError('fetch failed'); },
  });
  await assert.rejects(
    offlineClient.generateJson({ systemPrompt: 's', userPrompt: 'u' }),
    (err) => err instanceof AiAdapterError && err.code === AiAdapterErrorCodes.LOCAL_RUNTIME_UNAVAILABLE,
  );

  const timeoutClient = createLocalOllamaClient({
    timeoutMs: 1000,
    fetchImpl: async () => {
      const err = new Error('timed out');
      err.name = 'TimeoutError';
      throw err;
    },
  });
  await assert.rejects(
    timeoutClient.generateJson({ systemPrompt: 's', userPrompt: 'u' }),
    (err) => err instanceof AiAdapterError && err.code === AiAdapterErrorCodes.TIMEOUT,
  );
});

test('local Ollama client propagates in-flight AbortSignal cancellation as CLIENT_CANCELLED', async () => {
  const ac = new AbortController();
  const client = createLocalOllamaClient({
    fetchImpl: async (_url, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => {
        const err = new Error('aborted');
        err.name = 'AbortError';
        reject(err);
      }, { once: true });
    }),
  });
  const pending = client.generateJson({ systemPrompt: 's', userPrompt: 'u', signal: ac.signal });
  setTimeout(() => ac.abort(), 15);
  await assert.rejects(
    pending,
    (err) => err instanceof AiAdapterError && err.code === AiAdapterErrorCodes.CLIENT_CANCELLED,
  );
});

test('checkReadiness distinguishes available, model_missing, timeout, and unavailable without throwing', async () => {
  const avail = createLocalOllamaClient({
    defaultModel: 'gemma3:1b-it-qat',
    fetchImpl: async () => jsonResponse({ models: [{ name: 'gemma3:1b-it-qat' }] }),
  });
  assert.deepEqual(await avail.checkReadiness(), { state: 'available', model: 'gemma3:1b-it-qat' });

  const missing = createLocalOllamaClient({
    defaultModel: 'gemma4:e2b',
    fetchImpl: async () => jsonResponse({ models: [{ name: 'gemma3:1b-it-qat' }] }),
  });
  assert.deepEqual(await missing.checkReadiness(), { state: 'model_missing', model: 'gemma4:e2b' });

  const timedOut = createLocalOllamaClient({
    defaultModel: 'gemma3:1b-it-qat',
    fetchImpl: async () => {
      const err = new Error('timeout');
      err.name = 'TimeoutError';
      throw err;
    },
  });
  assert.deepEqual(await timedOut.checkReadiness(), { state: 'timeout', model: 'gemma3:1b-it-qat' });

  const offline = createLocalOllamaClient({
    defaultModel: 'gemma3:1b-it-qat',
    fetchImpl: async () => { throw new TypeError('ECONNREFUSED'); },
  });
  assert.deepEqual(await offline.checkReadiness(), { state: 'unavailable', model: 'gemma3:1b-it-qat' });
});

test('logger redacts prompt, systemPrompt, rawPrompt, and ollamaUrl keys', () => {
  const lines = [];
  const logger = createLogger({ level: 'info', sink: (line) => lines.push(JSON.parse(line)) });
  logger.warn('ai call', {
    prompt: 'secret user prompt',
    systemPrompt: 'internal instructions',
    rawPrompt: 'raw input',
    ollamaUrl: 'http://127.0.0.1:11434',
    safeCode: 'TIMEOUT',
  });
  assert.equal(lines.length, 1);
  assert.equal(lines[0].context.prompt, '[REDACTED]');
  assert.equal(lines[0].context.systemPrompt, '[REDACTED]');
  assert.equal(lines[0].context.rawPrompt, '[REDACTED]');
  assert.equal(lines[0].context.ollamaUrl, '[REDACTED]');
  assert.equal(lines[0].context.safeCode, 'TIMEOUT');
  assert.equal(redactValue({ prompt: 'abc' }).prompt, '[REDACTED]');
});

test('client.close classifies in-flight abort as LOCAL_RUNTIME_UNAVAILABLE (503), not CLIENT_CANCELLED', async () => {
  const client = createLocalOllamaClient({
    fetchImpl: async (_url, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => {
        const err = new Error('aborted');
        err.name = 'AbortError';
        reject(err);
      }, { once: true });
    }),
  });
  const pending = client.generateJson({ systemPrompt: 's', userPrompt: 'u' });
  setTimeout(() => client.close(), 15);
  await assert.rejects(
    pending,
    (err) => err instanceof AiAdapterError
      && err.code === AiAdapterErrorCodes.LOCAL_RUNTIME_UNAVAILABLE
      && err.statusCode === 503,
  );
});

test('localhost DNS rebinding to non-loopback IP is rejected before fetch', async () => {
  let fetchCalled = false;
  const rebindingClient = createLocalOllamaClient({
    baseUrl: 'http://localhost:11434',
    lookupImpl: async () => [{ address: '169.254.169.254', family: 4 }],
    fetchImpl: async () => {
      fetchCalled = true;
      return jsonResponse({ models: [] });
    },
  });
  await assert.rejects(
    rebindingClient.generateJson({ systemPrompt: 's', userPrompt: 'u' }),
    (err) => err instanceof AiAdapterError && err.code === AiAdapterErrorCodes.INVALID_BASE_URL,
  );
  assert.equal(fetchCalled, false);

  const readyCheck = await rebindingClient.checkReadiness();
  assert.equal(readyCheck.state, 'unavailable');
  assert.equal(fetchCalled, false);

  const fetchedUrls = [];
  const validLoopbackClient = createLocalOllamaClient({
    baseUrl: 'http://localhost:11434',
    lookupImpl: async () => [{ address: '127.0.0.1', family: 4 }, { address: '::1', family: 6 }],
    fetchImpl: async (url) => {
      fetchedUrls.push(url);
      if (url.endsWith('/api/tags')) return jsonResponse({ models: [{ name: 'gemma3:1b-it-qat' }] });
      return jsonResponse({ model: 'gemma3:1b-it-qat', message: { content: '{"ok":true}' } });
    },
  });
  assert.deepEqual(await validLoopbackClient.checkReadiness(), { state: 'available', model: 'gemma3:1b-it-qat' });
  await validLoopbackClient.generateJson({ systemPrompt: 's', userPrompt: 'u' });
  assert.deepEqual(fetchedUrls, ['http://127.0.0.1:11434/api/tags', 'http://127.0.0.1:11434/api/chat']);

  const ipv6Urls = [];
  const ipv6OnlyClient = createLocalOllamaClient({
    baseUrl: 'http://localhost:11434',
    lookupImpl: async () => [{ address: '::1', family: 6 }],
    fetchImpl: async (url) => {
      ipv6Urls.push(url);
      return jsonResponse({ model: 'gemma3:1b-it-qat', message: { content: '{"ok":true}' } });
    },
  });
  await ipv6OnlyClient.generateJson({ systemPrompt: 's', userPrompt: 'u' });
  assert.deepEqual(ipv6Urls, ['http://[::1]:11434/api/chat']);

  const mappedUrls = [];
  const mappedClient = createLocalOllamaClient({
    baseUrl: 'http://localhost:11434',
    lookupImpl: async () => [{ address: '::ffff:127.0.0.1', family: 6 }],
    fetchImpl: async (url) => {
      mappedUrls.push(url);
      return jsonResponse({ model: 'gemma3:1b-it-qat', message: { content: '{"ok":true}' } });
    },
  });
  await mappedClient.generateJson({ systemPrompt: 's', userPrompt: 'u' });
  assert.deepEqual(mappedUrls, ['http://127.0.0.1:11434/api/chat']);

  const invalidOctetClient = createLocalOllamaClient({
    baseUrl: 'http://localhost:11434',
    lookupImpl: async () => [{ address: '127.999.0.1', family: 4 }],
    fetchImpl: async () => { fetchCalled = true; return jsonResponse({ models: [] }); },
  });
  await assert.rejects(
    invalidOctetClient.generateJson({ systemPrompt: 's', userPrompt: 'u' }),
    (err) => err instanceof AiAdapterError && err.code === AiAdapterErrorCodes.INVALID_BASE_URL,
  );
  assert.equal(fetchCalled, false);

  const mixedClient = createLocalOllamaClient({
    baseUrl: 'http://localhost:11434',
    lookupImpl: async () => [{ address: '127.0.0.1', family: 4 }, { address: '10.0.0.5', family: 4 }],
    fetchImpl: async () => { fetchCalled = true; return jsonResponse({ models: [] }); },
  });
  await assert.rejects(
    mixedClient.generateJson({ systemPrompt: 's', userPrompt: 'u' }),
    (err) => err instanceof AiAdapterError && err.code === AiAdapterErrorCodes.INVALID_BASE_URL,
  );
  assert.equal(fetchCalled, false);

  const emptyDnsClient = createLocalOllamaClient({
    baseUrl: 'http://localhost:11434',
    lookupImpl: async () => [],
    fetchImpl: async () => { fetchCalled = true; return jsonResponse({ models: [] }); },
  });
  assert.equal((await emptyDnsClient.checkReadiness()).state, 'unavailable');
  assert.equal(fetchCalled, false);

  const throwingDnsClient = createLocalOllamaClient({
    baseUrl: 'http://localhost:11434',
    lookupImpl: async () => { throw new Error('ENOTFOUND'); },
    fetchImpl: async () => { fetchCalled = true; return jsonResponse({ models: [] }); },
  });
  assert.equal((await throwingDnsClient.checkReadiness()).state, 'unavailable');
  assert.equal(fetchCalled, false);
});

test('slow DNS lookup rejecting after close or caller abort maps to 503/499 instead of INVALID_BASE_URL', async () => {
  let rejectCloseLookup;
  let markCloseLookupStarted;
  const closeLookupStarted = new Promise((resolve) => { markCloseLookupStarted = resolve; });
  const closeDnsClient = createLocalOllamaClient({
    baseUrl: 'http://localhost:11434',
    lookupImpl: () => {
      markCloseLookupStarted();
      return new Promise((_resolve, reject) => { rejectCloseLookup = reject; });
    },
    fetchImpl: async () => jsonResponse({ models: [] }),
  });
  const pendingClose = closeDnsClient.generateJson({ systemPrompt: 's', userPrompt: 'u' });
  await closeLookupStarted;
  closeDnsClient.close();
  rejectCloseLookup(new Error('DNS aborted during shutdown'));
  await assert.rejects(
    pendingClose,
    (err) => err instanceof AiAdapterError
      && err.code === AiAdapterErrorCodes.LOCAL_RUNTIME_UNAVAILABLE
      && err.statusCode === 503,
  );

  let rejectAbortLookup;
  let markAbortLookupStarted;
  const abortLookupStarted = new Promise((resolve) => { markAbortLookupStarted = resolve; });
  const ac = new AbortController();
  const abortDnsClient = createLocalOllamaClient({
    baseUrl: 'http://localhost:11434',
    lookupImpl: () => {
      markAbortLookupStarted();
      return new Promise((_resolve, reject) => { rejectAbortLookup = reject; });
    },
    fetchImpl: async () => jsonResponse({ models: [] }),
  });
  const pendingAbort = abortDnsClient.generateJson({ systemPrompt: 's', userPrompt: 'u', signal: ac.signal });
  await abortLookupStarted;
  ac.abort();
  rejectAbortLookup(new Error('DNS aborted by caller'));
  await assert.rejects(
    pendingAbort,
    (err) => err instanceof AiAdapterError
      && err.code === AiAdapterErrorCodes.CLIENT_CANCELLED
      && err.statusCode === 499,
  );

  // Concurrent non-loopback DNS rebinding result + caller abort must preserve INVALID_BASE_URL (SSRF observability).
  let resolveRebindLookup;
  let markRebindLookupStarted;
  const rebindLookupStarted = new Promise((resolve) => { markRebindLookupStarted = resolve; });
  const rebindAc = new AbortController();
  let fetchCalled = false;
  const rebindRaceClient = createLocalOllamaClient({
    baseUrl: 'http://localhost:11434',
    lookupImpl: () => {
      markRebindLookupStarted();
      return new Promise((resolve) => { resolveRebindLookup = resolve; });
    },
    fetchImpl: async () => { fetchCalled = true; return jsonResponse({ models: [] }); },
  });
  const pendingRebind = rebindRaceClient.generateJson({ systemPrompt: 's', userPrompt: 'u', signal: rebindAc.signal });
  await rebindLookupStarted;
  rebindAc.abort();
  resolveRebindLookup([{ address: '169.254.169.254', family: 4 }]);
  await assert.rejects(
    pendingRebind,
    (err) => err instanceof AiAdapterError && err.code === AiAdapterErrorCodes.INVALID_BASE_URL,
  );
  assert.equal(fetchCalled, false);
});

test('minFreeRamBytes low-memory guard fails closed with AI_BUSY (503) before calling fetch', async () => {
  assert.equal(DEFAULT_OLLAMA_MIN_FREE_RAM_BYTES, 1_536 * 1024 * 1024);

  let fetchCalls = 0;
  const lowRamClient = createLocalOllamaClient({
    minFreeRamBytes: DEFAULT_OLLAMA_MIN_FREE_RAM_BYTES,
    getFreeRamBytes: () => 512 * 1024 * 1024,
    fetchImpl: async () => {
      fetchCalls += 1;
      return jsonResponse({ model: 'gemma3:1b-it-qat', message: { content: '{"ok":true}' } });
    },
  });
  await assert.rejects(
    lowRamClient.generateJson({ systemPrompt: 's', userPrompt: 'u' }),
    (err) => err instanceof AiAdapterError && err.code === AiAdapterErrorCodes.AI_BUSY && err.statusCode === 503,
  );
  assert.equal(fetchCalls, 0);

  const probeErrorClient = createLocalOllamaClient({
    minFreeRamBytes: DEFAULT_OLLAMA_MIN_FREE_RAM_BYTES,
    getFreeRamBytes: () => { throw new Error('probe failed'); },
    fetchImpl: async () => {
      fetchCalls += 1;
      return jsonResponse({ model: 'gemma3:1b-it-qat', message: { content: '{"ok":true}' } });
    },
  });
  await assert.rejects(
    probeErrorClient.generateJson({ systemPrompt: 's', userPrompt: 'u' }),
    (err) => err instanceof AiAdapterError
      && err.code === AiAdapterErrorCodes.AI_BUSY
      && err.statusCode === 503
      && err.readinessState === 'overloaded',
  );
  assert.equal(fetchCalls, 0);

  for (const badValue of [NaN, Infinity, -1]) {
    const badProbeClient = createLocalOllamaClient({
      minFreeRamBytes: DEFAULT_OLLAMA_MIN_FREE_RAM_BYTES,
      getFreeRamBytes: () => badValue,
      fetchImpl: async () => { fetchCalls += 1; return jsonResponse({ models: [] }); },
    });
    await assert.rejects(
      badProbeClient.generateJson({ systemPrompt: 's', userPrompt: 'u' }),
      (err) => err instanceof AiAdapterError && err.code === AiAdapterErrorCodes.AI_BUSY,
    );
    assert.equal(fetchCalls, 0);
  }
  assert.throws(() => createLocalOllamaClient({ minFreeRamBytes: -1 }), RangeError);
  assert.throws(() => createLocalOllamaClient({ minFreeRamBytes: 1.5 }), RangeError);

  const okRamClient = createLocalOllamaClient({
    minFreeRamBytes: DEFAULT_OLLAMA_MIN_FREE_RAM_BYTES,
    getFreeRamBytes: () => DEFAULT_OLLAMA_MIN_FREE_RAM_BYTES + 1,
    fetchImpl: async () => {
      fetchCalls += 1;
      return jsonResponse({ model: 'gemma3:1b-it-qat', message: { content: '{"ok":true}' } });
    },
  });
  const ok = await okRamClient.generateJson({ systemPrompt: 's', userPrompt: 'u' });
  assert.deepEqual(ok.json, { ok: true });
  assert.equal(fetchCalls, 1);
});

test('a model already in memory needs less free RAM than loading it does', async () => {
  const MB = 1024 * 1024;
  const attempt = async (freeMb, loaded) => {
    const calls = [];
    const client = createLocalOllamaClient({
      minFreeRamBytes: DEFAULT_OLLAMA_MIN_FREE_RAM_BYTES,
      minFreeRamBytesWhenLoaded: 512 * MB,
      getFreeRamBytes: () => freeMb * MB,
      fetchImpl: async (url) => {
        const path = new URL(url).pathname;
        calls.push(path);
        if (path === '/api/ps') return jsonResponse({ models: loaded ? [{ name: 'gemma3:1b-it-qat' }] : [] });
        return jsonResponse({ model: 'gemma3:1b-it-qat', message: { content: '{"ok":true}' } });
      },
    });
    const error = await client.generateJson({ systemPrompt: 's', userPrompt: 'u' }).then(() => null, (err) => err);
    return { code: error?.code ?? null, calls };
  };

  assert.deepEqual(await attempt(900, true), { code: null, calls: ['/api/ps', '/api/chat'] });
  assert.deepEqual(await attempt(900, false), { code: AiAdapterErrorCodes.AI_BUSY, calls: ['/api/ps'] });
  assert.deepEqual(await attempt(100, true), { code: AiAdapterErrorCodes.AI_BUSY, calls: [] });
  assert.deepEqual(await attempt(2000, false), { code: null, calls: ['/api/chat'] });
  assert.throws(() => createLocalOllamaClient({ minFreeRamBytesWhenLoaded: 1 }), RangeError);
});

test('abort/shutdown/timeout during response body streaming map to AiAdapterError', async () => {
  const streamingResponse = (signal, kind) => new Response(new ReadableStream({
    start(controller) {
      signal.addEventListener('abort', () => {
        const err = new Error(kind);
        err.name = kind === 'timeout' ? 'TimeoutError' : 'AbortError';
        controller.error(err);
      }, { once: true });
    },
  }), { status: 200, headers: { 'content-type': 'application/json' } });

  const ac = new AbortController();
  const callerClient = createLocalOllamaClient({
    fetchImpl: async (_url, init) => streamingResponse(init.signal, 'abort'),
  });
  const pCaller = callerClient.generateJson({ systemPrompt: 's', userPrompt: 'u', signal: ac.signal });
  setTimeout(() => ac.abort(), 15);
  await assert.rejects(
    pCaller,
    (err) => err instanceof AiAdapterError && err.code === AiAdapterErrorCodes.CLIENT_CANCELLED,
  );

  const shutdownClient = createLocalOllamaClient({
    fetchImpl: async (_url, init) => streamingResponse(init.signal, 'abort'),
  });
  const pShutdown = shutdownClient.generateJson({ systemPrompt: 's', userPrompt: 'u' });
  setTimeout(() => shutdownClient.close(), 15);
  await assert.rejects(
    pShutdown,
    (err) => err instanceof AiAdapterError
      && err.code === AiAdapterErrorCodes.LOCAL_RUNTIME_UNAVAILABLE
      && err.statusCode === 503,
  );

  const timeoutStreamClient = createLocalOllamaClient({
    timeoutMs: 1000,
    fetchImpl: async () => new Response(new ReadableStream({
      start(controller) {
        const err = new Error('body timeout');
        err.name = 'TimeoutError';
        controller.error(err);
      },
    }), { status: 200, headers: { 'content-type': 'application/json' } }),
  });
  await assert.rejects(
    timeoutStreamClient.generateJson({ systemPrompt: 's', userPrompt: 'u' }),
    (err) => err instanceof AiAdapterError && err.code === AiAdapterErrorCodes.TIMEOUT,
  );
});

test('createDisconnectAbortController handles pre-destroyed sockets, premature close, and finished responses', () => {
  const preDestroyed = Object.assign(new EventEmitter(), { destroyed: true, writableEnded: false });
  const c1 = createDisconnectAbortController(preDestroyed);
  assert.equal(c1.signal.aborted, true);
  assert.equal(preDestroyed.listenerCount('close'), 0);
  c1.cleanup();
  assert.equal(preDestroyed.listenerCount('close'), 0);

  const premature = Object.assign(new EventEmitter(), { destroyed: false, writableEnded: false });
  const c2 = createDisconnectAbortController(premature);
  assert.equal(c2.signal.aborted, false);
  assert.equal(premature.listenerCount('close'), 1);
  premature.emit('close');
  assert.equal(c2.signal.aborted, true);
  c2.cleanup();
  assert.equal(premature.listenerCount('close'), 0);

  const ended = Object.assign(new EventEmitter(), { destroyed: false, writableEnded: true });
  const c3 = createDisconnectAbortController(ended);
  ended.emit('close');
  assert.equal(c3.signal.aborted, false);
  c3.cleanup();
  assert.equal(ended.listenerCount('close'), 0);
});
