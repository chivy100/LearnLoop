import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canonicalizeImportPostingUrl,
  classifyInFileImportRows,
  parseImportTimestampToMysqlUtc3,
  validateMarketImportRow,
} from '../../src/modules/market/import-row-validation.js';

function validRow(overrides = {}) {
  const mapped = {
    title: 'Platform Engineer',
    external_ref: 'https://Jobs.example.test/opening?id=42&utm_source=newsletter',
    location: 'Hanoi',
    description: 'Build platform services',
    ...overrides,
  };
  const validation = validateMarketImportRow(mapped);
  return { raw: [], mapped, validation, status: validation.valid ? 'new_eligible' : 'invalid', errors: [...validation.errors] };
}

test('canonical source URL preserves identity query values while removing only known tracking data', () => {
  assert.equal(
    canonicalizeImportPostingUrl('HTTPS://JOBS.EXAMPLE.TEST:443/opening?id=42&utm_campaign=weekly#details'),
    'https://jobs.example.test/opening?id=42',
  );
  assert.equal(canonicalizeImportPostingUrl('https://jobs.example.test/opening?job_id=42'), 'https://jobs.example.test/opening?job_id=42');
  assert.equal(canonicalizeImportPostingUrl('javascript:alert(1)'), null);
  assert.equal(canonicalizeImportPostingUrl('https://user:pass@jobs.example.test/1'), null);
});

test('stable identity is required and title is independently validated', () => {
  const invalid = validateMarketImportRow({ title: '', external_ref: '' });
  assert.equal(invalid.valid, false);
  assert.deepEqual(invalid.errors.map((error) => error.field), ['title', 'external_ref']);
  assert.equal(validateMarketImportRow({ title: 'X', external_ref: 'https://jobs.example.test/1' }).valid, true);
});

test('equivalent same-file identities keep one eligible row and mark later rows duplicate', () => {
  const rows = classifyInFileImportRows([
    validRow(),
    validRow({ external_ref: 'https://jobs.example.test/opening?utm_medium=email&id=42' }),
  ]);
  assert.deepEqual(rows.map((row) => row.status), ['new_eligible', 'duplicate_in_file']);
});

test('same identity with conflicting content marks every row and chooses no winner', () => {
  const rows = classifyInFileImportRows([validRow(), validRow({ title: 'Different title' })]);
  assert.deepEqual(rows.map((row) => row.status), ['duplicate_conflict', 'duplicate_conflict']);
});

test('import timestamp validation preserves valid dates/UTC offsets and rejects rollover or ambiguous values', () => {
  assert.equal(parseImportTimestampToMysqlUtc3('2026-12-20'), '2026-12-20 00:00:00.000');
  assert.equal(parseImportTimestampToMysqlUtc3('2026-12-20T08:15:30.25Z'), '2026-12-20 08:15:30.250');
  assert.equal(parseImportTimestampToMysqlUtc3('2026-12-20T15:15:30+07:00'), '2026-12-20 08:15:30.000');

  for (const invalid of [
    '2026-02-29',
    '2026-02-30',
    '2026-04-31',
    '2026-02-30T10:00:00Z',
    '12/20/2026',
    '2026-12-20T10:00:00',
    '   ',
  ]) {
    assert.equal(parseImportTimestampToMysqlUtc3(invalid), null, `expected rejected: ${invalid}`);
    const result = validateMarketImportRow({
      title: 'Platform Engineer',
      external_ref: 'https://jobs.example.test/1',
      collected_at: invalid,
      source_published_at: invalid,
    });
    assert.equal(result.valid, false, `expected invalid row for ${invalid}`);
    assert.deepEqual(result.errors.map((error) => error.field), ['collected_at', 'source_published_at']);
    assert.deepEqual(result.errors.map((error) => error.code), ['INVALID_TIMESTAMP', 'INVALID_TIMESTAMP']);
  }
});
