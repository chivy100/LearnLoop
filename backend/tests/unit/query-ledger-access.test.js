import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = new URL('../../../', import.meta.url);
const rootDir = fileURLToPath(root);

function collectRouteAndControllerFiles(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectRouteAndControllerFiles(full, out);
    else if (entry.name.endsWith('.routes.js') || entry.name.endsWith('.controller.js')) out.push(full);
  }
  return out;
}

test('the runtime account cannot read scopes or rewrite ledger entries, and no route exposes them', () => {
  const grants = readFileSync(new URL('db/provision/03_app_grants.sql', root), 'utf8');
  const granted = (table) => grants.match(new RegExp(`GRANT ([A-Z, ]+) ON learnloop_dev\\.${table} TO`, 'u'))?.[1];
  assert.equal(granted('analytics_query_releases'), 'SELECT, INSERT, DELETE');
  assert.equal(granted('analytics_query_scopes'), 'INSERT, UPDATE');
  const targets = [
    ...collectRouteAndControllerFiles(path.join(rootDir, 'backend/src/modules')),
    ...collectRouteAndControllerFiles(path.join(rootDir, 'backend/src/http')),
  ];
  assert.ok(targets.length > 0, 'Expected module/http route and controller files to exist');
  for (const file of targets) {
    assert.doesNotMatch(readFileSync(file, 'utf8'), /analytics_query_/u, path.relative(rootDir, file));
  }
});
