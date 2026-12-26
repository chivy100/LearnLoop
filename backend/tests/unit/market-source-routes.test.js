import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { AppError } from '../../src/shared/errors/app-error.js';
import { createFoundationApp } from '../../src/http/app.js';
import { createMarketSourceRouter } from '../../src/modules/market/market-source.routes.js';

test('source route factory requires auth and denies anonymous requests before service access', async (t) => {
  let serviceCalls = 0;
  const service = {
    async list() { serviceCalls += 1; return { data: [], nextAfter: null }; },
    async get() { serviceCalls += 1; return null; },
    async create() { serviceCalls += 1; return null; },
    async update() { serviceCalls += 1; return null; },
    async transition() { serviceCalls += 1; return null; },
  };
  const app = createFoundationApp({
    config: { APP_ENV: 'test', TRUST_PROXY: false },
    registerRoutes(application) {
      application.use('/api/v1/admin/market/data-sources', createMarketSourceRouter({
        service,
        authenticateMiddleware(_req, _res, next) {
          next(new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication is required' }));
        },
      }));
    },
  });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const address = server.address();
  const response = await fetch(`http://127.0.0.1:${address.port}/api/v1/admin/market/data-sources`);
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error.code, 'UNAUTHORIZED');
  assert.equal(serviceCalls, 0);
});
