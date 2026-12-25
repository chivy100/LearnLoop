import assert from 'node:assert/strict';
import test from 'node:test';
import { safeInternalDestination } from '../src/auth/safe-destination.js';

test('post-login destinations stay on LearnLoop and preserve safe internal paths', () => {
  assert.equal(safeInternalDestination('/app?tab=home#today'), '/app?tab=home#today');
  assert.equal(safeInternalDestination('https://outside.test/'), '/app');
  assert.equal(safeInternalDestination('//outside.test/'), '/app');
  assert.equal(safeInternalDestination('/\\outside.test/'), '/app');
});
