import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canonicalizeMarketImportTarget,
  mapMarketImportRows,
  normalizeMarketImportMapping,
} from '../../src/modules/market/import-mapping.js';

test('maps the documented CSV fields and aliases to canonical targets', () => {
  const headers = ['title', 'role', 'level', 'location', 'skills', 'ingested', 'posted', 'source_url', 'description'];
  const mapping = {
    title: 'title', role: 'role', level: 'level', location: 'location', skills: 'skills_raw',
    ingested: 'ingested_at', posted: 'posted_at', source_url: 'provenance_url', description: 'description',
  };
  assert.deepEqual({ ...normalizeMarketImportMapping({ headers, mapping }) }, {
    title: 'title', role: 'role', level: 'level', location: 'location', skills: 'skills_raw',
    ingested: 'collected_at', posted: 'source_published_at', source_url: 'external_ref', description: 'description',
  });
});

test('maps logical rows without changing cell content or array order', () => {
  const rows = mapMarketImportRows({
    headers: ['job title', 'published'],
    mapping: { 'job title': 'title', published: 'posted_at' },
    rows: [[' Engineer ', '2026-12-01'], ['Analyst', '']],
  });
  assert.deepEqual(rows.map((row) => ({ ...row })), [
    { title: ' Engineer ', source_published_at: '2026-12-01' },
    { title: 'Analyst', source_published_at: '' },
  ]);
  assert.equal(Object.isFrozen(rows), true);
  assert.equal(Object.isFrozen(rows[0]), true);
});

test('requires complete exact-header mapping and rejects extra or missing headers', () => {
  assert.throws(
    () => normalizeMarketImportMapping({ headers: ['title', 'role'], mapping: { title: 'title' } }),
    (error) => error.code === 'CSV_MAPPING_INVALID',
  );
  assert.throws(
    () => normalizeMarketImportMapping({ headers: ['title'], mapping: { title: 'title', extra: 'role' } }),
    (error) => error.code === 'CSV_MAPPING_INVALID',
  );
  assert.throws(
    () => normalizeMarketImportMapping({ headers: ['Title', 'title'], mapping: { Title: 'title', title: 'role' } }),
    (error) => error.code === 'CSV_MAPPING_INVALID',
  );
});

test('rejects unsupported, duplicate-target, and malformed field mappings', () => {
  assert.throws(() => canonicalizeMarketImportTarget('password'), (error) => error.code === 'CSV_MAPPING_INVALID');
  assert.throws(
    () => normalizeMarketImportMapping({ headers: ['a', 'b'], mapping: { a: 'title', b: 'title' } }),
    (error) => error.code === 'CSV_MAPPING_INVALID',
  );
  assert.throws(
    () => normalizeMarketImportMapping({ headers: ['a'], mapping: ['title'] }),
    (error) => error.code === 'CSV_MAPPING_INVALID',
  );
});

test('rejects rows that do not match the header width', () => {
  assert.throws(
    () => mapMarketImportRows({ headers: ['a', 'b'], mapping: { a: 'title', b: 'role' }, rows: [['one']] }),
    (error) => error.code === 'CSV_MAPPING_INVALID',
  );
});
