import assert from 'node:assert/strict';
import test from 'node:test';
import { getCanonicalErrorMessage } from '../src/components/canonical-error-message.js';

test('an absent error does not render a false network-failure message', () => {
  assert.equal(getCanonicalErrorMessage(null), null);
  assert.equal(getCanonicalErrorMessage(undefined), null);
});

test('canonical and local validation errors keep their intended user messages', () => {
  assert.equal(getCanonicalErrorMessage('Enter a valid email address.'), 'Enter a valid email address.');
  assert.equal(
    getCanonicalErrorMessage({ response: { data: { error: { code: 'INVALID_CREDENTIALS' } } } }),
    'Email or password is incorrect.',
  );
  assert.equal(
    getCanonicalErrorMessage({ code: 'ERR_NETWORK' }),
    'Could not reach LearnLoop. Check your connection and try again.',
  );
  assert.equal(
    getCanonicalErrorMessage({ response: { data: { error: { code: 'LAST_ADMIN_PROTECTED' } } } }),
    'This account cannot be closed because it is the last active administrator.',
  );
  assert.equal(
    getCanonicalErrorMessage({ response: { data: { error: { code: 'ORG_ADMIN_REQUIRED' } } } }),
    'Assign at least one active, verified Organization Admin before approving this organization.',
  );
  assert.equal(
    getCanonicalErrorMessage({ response: { data: { error: { code: 'STEP_UP_REQUIRED' } } } }),
    'Password confirmation failed. Check your current password and try again.',
  );
  assert.equal(
    getCanonicalErrorMessage({ response: { data: { error: { code: 'SELF_ELEVATION_FORBIDDEN' } } } }),
    'You cannot change your own platform role.',
  );
});
