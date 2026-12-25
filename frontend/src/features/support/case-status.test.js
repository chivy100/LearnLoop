import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { CASE_STATUS_LABELS } from './case-status.js';

test('every stored support case status has a label', () => {
  const sql = fs.readFileSync(new URL('../../../../db/migrations/006_learning_support_core.sql', import.meta.url), 'utf8');
  const table = sql.slice(sql.indexOf('CREATE TABLE support_cases'));
  const stored = [...table.match(/status ENUM\(([^)]+)\)/)[1].matchAll(/'([a-z_]+)'/g)].map((match) => match[1]);
  assert.deepEqual(Object.keys(CASE_STATUS_LABELS).sort(), stored.sort());
});
