import assert from 'node:assert/strict';
import test from 'node:test';
import {
  advanceAccessTokenSessionGeneration,
  getAccessToken,
  getAccessTokenSessionGeneration,
  setAccessToken,
} from '../src/api/session-token.js';

test('access token API holds only an in-memory value and clears empty values', () => {
  setAccessToken('ephemeral-test-token');
  assert.equal(getAccessToken(), 'ephemeral-test-token');
  setAccessToken('');
  assert.equal(getAccessToken(), null);
  setAccessToken(null);
  assert.equal(getAccessToken(), null);
});

test('new login and logout boundaries can invalidate requests from an older session generation', () => {
  const before = getAccessTokenSessionGeneration();
  assert.equal(advanceAccessTokenSessionGeneration(), before + 1);
  assert.equal(getAccessTokenSessionGeneration(), before + 1);
});
