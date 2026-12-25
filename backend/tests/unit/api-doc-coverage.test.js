/**
 * Keeps the endpoint index at the end of docs/api.md equal to the routes the application registers.
 * After changing routes run: UPDATE_API_INDEX=1 node --test tests/unit/api-doc-coverage.test.js
 */
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import test from 'node:test';
import express from 'express';

const proto = express.Router.prototype;
const routes = [];
const mounts = [];
const { route, use } = proto;
proto.route = function record(path) {
  const created = route.call(this, path);
  for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
    const register = created[method];
    created[method] = (...handlers) => { routes.push({ router: this, method: method.toUpperCase(), path }); return register.apply(created, handlers); };
  }
  return created;
};
proto.use = function recordMount(...args) {
  const prefix = typeof args[0] === 'string' || Array.isArray(args[0]) ? [args[0]].flat()[0] : '/';
  for (const child of args.flat()) if (typeof child === 'function' && child.stack) mounts.push({ parent: this, child, prefix });
  return use.apply(this, args);
};

const START = '## Danh sách đầy đủ endpoint (sinh tự động)';
const docUrl = new URL('../../../docs/api.md', import.meta.url);

function registeredEndpoints(root) {
  const prefixes = (router, seen = new Set()) => {
    if (router === root) return [''];
    if (seen.has(router)) return [];
    seen.add(router);
    return mounts.filter((mount) => mount.child === router)
      .flatMap((mount) => prefixes(mount.parent, seen).map((prefix) => prefix + (mount.prefix === '/' ? '' : mount.prefix)));
  };
  const found = new Set();
  for (const item of routes) {
    for (const prefix of prefixes(item.router)) {
      for (const path of [item.path].flat()) found.add(`${(prefix + (path === '/' ? '' : path)).replace(/\/$/, '')} ${item.method}`);
    }
  }
  // Method guards registered with app.all are not endpoints of their own.
  return [...found].filter((line) => !/^\/api\/v1\/auth\/(login|logout|logout-all|refresh) (?!POST)/.test(line))
    .sort().map((line) => line.split(' ').reverse());
}

test('docs/api.md lists every registered endpoint', async () => {
  const { createServerRuntime } = await import('../../src/server.js');
  const runtime = createServerRuntime({
    rawEnv: {
      NODE_ENV: 'development', APP_ENV: 'development', HOST: '127.0.0.1', PORT: '3000', TRUST_PROXY: 'false',
      CORS_ALLOWED_ORIGINS: 'http://localhost:5173', MYSQL_CONNECTION_LIMIT: '10', ACCESS_JWT_TTL_SECONDS: '900',
      REFRESH_IDLE_TTL_SECONDS: '604800', REFRESH_ABSOLUTE_TTL_SECONDS: '2592000', AI_PROVIDER_MODE: 'mock_deterministic',
      AI_UC_03_ENABLED: 'false', HTTP_DEFAULT_PAGE_SIZE: '20', HTTP_MAX_PAGE_SIZE: '100', JSON_BODY_LIMIT_BYTES: '262144',
      MYSQL_HOST: '127.0.0.1', MYSQL_PORT: '3306', MYSQL_USER: 'app', MYSQL_PASSWORD: 'local-synthetic-dev-password',
      MYSQL_DATABASE: 'learnloop_dev', MYSQL_SSL_CA: 'C:/certs/ca.pem', MYSQL_TLS_SERVER_NAME: 'db.local',
      JWT_SIGNING_SECRET: 'ERERERERERERERERERERERERERERERERERERERERERE', MAIL_TRANSPORT_MODE: 'disabled', LOG_LEVEL: 'error',
    },
  });
  const index = `${START}\n\n\`:tên\` là tham số đường dẫn. Quyền và hợp đồng chi tiết xem các mục ở trên.\n\n| Method | Đường dẫn |\n|---|---|\n${
    registeredEndpoints(runtime.app.router).map(([method, path]) => `| ${method} | \`${path}\` |`).join('\n')}\n`;
  const doc = readFileSync(docUrl, 'utf8').replaceAll('\r\n', '\n');
  const at = doc.indexOf(START);
  if (process.env.UPDATE_API_INDEX === '1') {
    writeFileSync(docUrl, `${(at < 0 ? doc : doc.slice(0, at)).trimEnd()}\n\n---\n\n${index}`.replace(/\n---\n\n---\n/g, '\n---\n'));
  } else {
    assert.equal(at < 0 ? '' : doc.slice(at), index, 'routes changed: regenerate the index (see the header of this test)');
  }
  await runtime.shutdown?.().catch(() => {});
});
