import assert from 'node:assert/strict';
import test from 'node:test';
import { initialResendRequestState, resendRequestReducer } from '../src/auth/resend-request-state.js';

test('resend success is cleared by the next attempt and a failure owns the visible state', () => {
  const success = resendRequestReducer(
    resendRequestReducer(
      resendRequestReducer(initialResendRequestState, { type: 'attempt', requestId: 1 }),
      { type: 'pending', requestId: 1 },
    ),
    { type: 'succeeded', requestId: 1, message: 'Neutral success.' },
  );
  assert.equal(success.status, 'success');

  const retryStarted = resendRequestReducer(success, { type: 'attempt', requestId: 2 });
  assert.deepEqual(retryStarted, { requestId: 2, status: 'idle', message: '', error: null });
  const retryPending = resendRequestReducer(retryStarted, { type: 'pending', requestId: 2 });
  const retryFailed = resendRequestReducer(retryPending, { type: 'failed', requestId: 2, error: { code: 'NETWORK_ERROR' } });

  assert.equal(retryFailed.status, 'error');
  assert.equal(retryFailed.message, '');
  assert.deepEqual(retryFailed.error, { code: 'NETWORK_ERROR' });
});

test('late resend responses cannot overwrite a newer attempt or an email-change reset', () => {
  const firstPending = resendRequestReducer(
    resendRequestReducer(initialResendRequestState, { type: 'attempt', requestId: 1 }),
    { type: 'pending', requestId: 1 },
  );
  const secondPending = resendRequestReducer(
    resendRequestReducer(firstPending, { type: 'attempt', requestId: 2 }),
    { type: 'pending', requestId: 2 },
  );
  assert.equal(resendRequestReducer(secondPending, { type: 'succeeded', requestId: 1, message: 'Stale.' }), secondPending);

  const reset = resendRequestReducer(secondPending, { type: 'attempt', requestId: 3 });
  assert.equal(resendRequestReducer(reset, { type: 'failed', requestId: 2, error: new Error('stale') }), reset);
  assert.equal(reset.status, 'idle');
  assert.equal(reset.error, null);
});
