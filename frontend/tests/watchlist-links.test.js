import assert from 'node:assert/strict';
import test from 'node:test';
import { readIdParam, watchlistEntryPath } from '../src/features/market/watchlist-links.js';

test('a saved role or skill opens the filtered job list', () => {
  assert.equal(watchlistEntryPath({ canonicalRoleId: '3' }), '/market/jobs?roleId=3&datasetType=all');
  assert.equal(watchlistEntryPath({ canonicalSkillId: '1' }), '/market/jobs?skillId=1&datasetType=all');
});

test('a saved posting opens its detail only while it can still be read', () => {
  assert.equal(watchlistEntryPath({ jobPostingId: '42' }, { id: '42' }), '/market/jobs/42');
  assert.equal(watchlistEntryPath({ jobPostingId: '42' }, null), null);
});

test('the job page ignores a filter id that is not a positive integer', () => {
  assert.equal(readIdParam(new URLSearchParams('skillId=12'), 'skillId'), '12');
  for (const bad of ['skillId=0', 'skillId=abc', 'skillId=1%20OR%201', '']) {
    assert.equal(readIdParam(new URLSearchParams(bad), 'skillId'), '');
  }
});
