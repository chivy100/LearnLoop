import assert from 'node:assert/strict';
import test from 'node:test';
import { createAuthService } from '../../src/modules/identity/auth.service.js';
import { hashNewPassword } from '../../src/modules/identity/password.service.js';
import { buildMailMessage } from '../../src/infra/mail-messages.js';

const CURRENT = 'Mat-khau-cu-2026';
const NEXT = 'Mot-cau-hoan-toan-moi-91';
const owner = { email: 'person@example.test', displayName: 'Người học' };
const storedHash = await hashNewPassword(CURRENT, owner);

function build({ status = 'active', mailer = { mode: 'disabled' } } = {}) {
  const calls = [];
  const authService = createAuthService({
    authRepository: {
      findPasswordContext: async () => ({ publicId: '11111111-1111-4111-8111-111111111111', emailNormalized: owner.email, displayName: owner.displayName, status, passwordHash: storedHash }),
      recordPasswordChangeRefused: async (input) => { calls.push(['refused', input]); },
      changePassword: async (input) => { calls.push(['changed', input]); return { userPublicId: '11111111-1111-4111-8111-111111111111', tokenVersion: '5' }; },
    },
    jwtService: { issueAccessToken: async (input) => { calls.push(['token', input]); return { accessToken: 'new-access', expiresInSeconds: 900 }; } },
    mailer,
    config: { REFRESH_IDLE_TTL_SECONDS: 3600, REFRESH_ABSOLUTE_TTL_SECONDS: 7200 },
  });
  const change = (payload) => authService.changePassword({ authContext: { userId: 7, tokenVersion: '4' }, payload, userAgent: 'test', ip: '127.0.0.1', requestId: null });
  return { calls, change };
}

test('changing the password asks for the old one, writes a refusal down, and keeps only this device signed in', async () => {
  const sent = [];
  const { calls, change } = build({ mailer: { mode: 'test', sendPasswordChangedEmail: async (message) => { sent.push(message); } } });
  await assert.rejects(change({ currentPassword: 'sai-hoan-toan-1', newPassword: NEXT }), (error) => error.statusCode === 401 && error.code === 'STEP_UP_REQUIRED');
  assert.deepEqual(calls.map(([name]) => name), ['refused']);
  assert.ok(!JSON.stringify(calls).includes('sai-hoan-toan-1'));

  const result = await change({ currentPassword: CURRENT, newPassword: NEXT });
  const [, stored] = calls.find(([name]) => name === 'changed');
  assert.equal(stored.expectedTokenVersion, '4');
  assert.equal(stored.verifiedPasswordHash, storedHash);
  assert.match(stored.newPasswordHash, /^\$argon2id\$/u);
  assert.ok(!JSON.stringify(stored).includes(NEXT));
  assert.equal(result.responseBody.accessToken, 'new-access');
  assert.equal(calls.at(-1)[1].tokenVersion, '5');
  assert.ok(result.refreshCookie.rawRefreshToken && !JSON.stringify(result.responseBody).includes(result.refreshCookie.rawRefreshToken));
  assert.deepEqual(sent.map((item) => item.toEmail), [owner.email]);
});

test('the email about a changed password carries no token and says what to do', () => {
  const { text, html, link } = buildMailMessage('password_changed', { publicAppUrl: 'https://app.example.com' });
  assert.equal(link, 'https://app.example.com/forgot-password');
  assert.match(text, /Nếu không phải bạn/u);
  assert.doesNotMatch(`${text}${html}`, /token|chỉ dùng được một lần/u);
});

test('a weak, equal or badly shaped new password is refused, and a locked account cannot change it', async () => {
  for (const [payload, code] of [
    [{ currentPassword: CURRENT, newPassword: 'ngan' }, 'WEAK_OR_BLOCKED_PASSWORD'],
    [{ currentPassword: CURRENT, newPassword: CURRENT }, 'PASSWORD_UNCHANGED'],
    [{ currentPassword: CURRENT }, 'VALIDATION_ERROR'],
    [{ currentPassword: CURRENT, newPassword: NEXT, userId: 1 }, 'VALIDATION_ERROR'],
  ]) {
    const { calls, change } = build();
    await assert.rejects(change(payload), (error) => error.statusCode === 422 && error.code === code, code);
    assert.equal(calls.some(([name]) => name === 'changed'), false);
  }
  await assert.rejects(build({ status: 'suspended' }).change({ currentPassword: CURRENT, newPassword: NEXT }), (error) => error.statusCode === 401);
});
