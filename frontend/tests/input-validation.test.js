import assert from 'node:assert/strict';
import test from 'node:test';
import { unicodeCodePointLength, validateLoginPassword, validateNewPassword } from '../src/auth/input-validation.js';

test('password length checks use Unicode code points and preserve the separate legacy-login bound', () => {
  assert.equal(unicodeCodePointLength('12345678901234🟢'), 15);
  assert.equal(validateNewPassword('12345678901234🟢'), null);
  assert.match(validateNewPassword('12345678901234'), /15 to 128/);
  assert.match(validateNewPassword('               '), /whitespace-only/);
  assert.match(validateNewPassword('🟢'.repeat(129)), /15 to 128/);
  assert.equal(validateLoginPassword('legacy-pass'), null);
  assert.match(validateLoginPassword(''), /valid email and password/);
  assert.match(validateLoginPassword('x'.repeat(129)), /valid email and password/);
});
