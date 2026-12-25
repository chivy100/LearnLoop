import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { DEMO_TEXT_RENAMES, localizeDemoText } from '../../../db/seeds/demo/demo-text.js';

const grants = readFileSync(new URL('../../../db/provision/03_app_grants.sql', import.meta.url), 'utf8');

test('rewording older demo sentences only updates tables the runtime account may update', async () => {
  const calls = [];
  await localizeDemoText({ execute: async (sql, params) => { calls.push([sql, params]); return [{ affectedRows: 0 }]; } });
  assert.equal(calls.length, DEMO_TEXT_RENAMES.length);
  for (const [table, , from, to] of DEMO_TEXT_RENAMES) {
    assert.match(grants, new RegExp(`GRANT [A-Z, ]*UPDATE[A-Z, ]* ON learnloop_dev\\.${table} `, 'u'), table);
    assert.notEqual(from, to);
  }
  // Every value travels as a parameter.
  assert.ok(calls.every(([sql, params]) => !sql.includes("'") && params.length === 2));
});
