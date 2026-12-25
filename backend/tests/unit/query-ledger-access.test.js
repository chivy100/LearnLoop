import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';

const root = new URL('../../../', import.meta.url);

test('the runtime account cannot read scopes or rewrite ledger entries, and no route exposes them', () => {
  const grants = readFileSync(new URL('db/provision/03_app_grants.sql', root), 'utf8');
  const granted = (table) => grants.match(new RegExp(`GRANT ([A-Z, ]+) ON learnloop_dev\\.${table} TO`, 'u'))?.[1];
  assert.equal(granted('analytics_query_releases'), 'SELECT, INSERT, DELETE');
  assert.equal(granted('analytics_query_scopes'), 'INSERT, UPDATE');
  const routes = new URL('backend/src/http/routes/', root);
  for (const file of readdirSync(routes)) assert.doesNotMatch(readFileSync(new URL(file, routes), 'utf8'), /analytics_query_/u, file);
});
