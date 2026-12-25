import assert from 'node:assert/strict';
import test from 'node:test';
import { createOnboardingApi } from '../src/api/onboarding-api-core.js';

test('onboarding API uses the shared authenticated API client and optional organization scope', async () => {
  const calls = [];
  const api = createOnboardingApi({
    get: (...args) => { calls.push(['get', ...args]); return Promise.resolve({ data: { data: { programVersion: '1.0' } } }); },
    patch: (...args) => { calls.push(['patch', ...args]); return Promise.resolve({ data: { data: { action: 'complete_step' } } }); },
    post: (...args) => { calls.push(['post', ...args]); return Promise.resolve({ data: { data: { contextKey: 'workspace.home', dismissed: true } } }); },
  });
  assert.deepEqual(await api.active(), { programVersion: '1.0' });
  await api.active('org-public-id');
  await api.update({ programVersion: '1.0', action: 'complete_step', stepKey: 'tour.home' }, 'org-public-id');
  await api.dismissHint('workspace.home', 'org-public-id');
  assert.deepEqual(calls, [
    ['get', '/onboarding/active', { params: undefined }],
    ['get', '/onboarding/active', { params: { orgId: 'org-public-id' } }],
    ['patch', '/onboarding/progress', { programVersion: '1.0', action: 'complete_step', stepKey: 'tour.home' }, { params: { orgId: 'org-public-id' } }],
    ['post', '/onboarding/contextual-dismissals', { contextKey: 'workspace.home' }, { params: { orgId: 'org-public-id' } }],
  ]);
});

test('onboarding API rejects clients without shared GET and PATCH methods', () => {
  assert.throws(() => createOnboardingApi({ get() {} }), /shared API client/u);
});
