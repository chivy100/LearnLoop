import assert from 'node:assert/strict';
import test from 'node:test';
import {
  firstInvalidField,
  getValidationSummary,
  validateEmailOnlyForm,
  validateLoginForm,
  validatePasswordResetForm,
  validateRegistrationForm,
} from '../src/auth/form-validation.js';
import { emailValidationVectors } from '../../shared/test-vectors/email-validation-vectors.js';

const validPassword = 'AmberRiver-Garden-2026';

test('registration validation reports all missing fields and focuses in the agreed order', () => {
  const errors = validateRegistrationForm();
  assert.deepEqual(Object.keys(errors), ['displayName', 'email', 'password', 'confirmPassword']);
  assert.equal(errors.displayName, 'Name is required.');
  assert.equal(errors.email, 'Email is required.');
  assert.equal(errors.password, 'Password is required.');
  assert.equal(errors.confirmPassword, 'Confirm your password.');
  assert.equal(firstInvalidField(errors, ['displayName', 'email', 'password', 'confirmPassword']), 'displayName');
  assert.equal(getValidationSummary(errors, { allRequiredEmpty: true }), 'Please complete all required fields.');
});

test('registration validation maps name, email, password and confirmation issues to their own fields', () => {
  assert.deepEqual(validateRegistrationForm({ displayName: '', email: 'learner@example.com', password: validPassword, confirmPassword: validPassword }), {
    displayName: 'Name is required.',
  });
  assert.deepEqual(validateRegistrationForm({ displayName: 'Learner', email: '', password: validPassword, confirmPassword: validPassword }), {
    email: 'Email is required.',
  });
  assert.deepEqual(validateRegistrationForm({ displayName: 'Learner', email: 'bad-email', password: validPassword, confirmPassword: validPassword }), {
    email: 'Enter a valid email address.',
  });
  assert.match(validateRegistrationForm({ displayName: 'Learner', email: 'learner@example.com', password: 'short', confirmPassword: 'short' }).password, /15 to 128/);
  assert.equal(validateRegistrationForm({ displayName: 'Learner', email: 'learner@example.com', password: validPassword, confirmPassword: 'different' }).confirmPassword, 'The passwords do not match.');
  assert.deepEqual(validateRegistrationForm({ displayName: 'Learner', email: 'learner@example.com', password: validPassword, confirmPassword: validPassword }), {});
});

test('login preserves legacy password length while validating email, empty password and control characters', () => {
  assert.equal(validateLoginForm({ email: 'learner@example.com', password: 'legacy' }).password, undefined);
  assert.equal(validateLoginForm({ email: '', password: '' }).email, 'Email is required.');
  assert.equal(validateLoginForm({ email: '', password: '' }).password, 'Password is required.');
  assert.equal(validateLoginForm({ email: 'bad', password: 'ok' }).email, 'Enter a valid email address.');
  assert.match(validateLoginForm({ email: 'learner@example.com', password: 'x'.repeat(129) }).password, /128/);
  assert.match(validateLoginForm({ email: 'learner@example.com', password: `valid\u0000password` }).password, /control/);
});

test('resend and forgot-password share field-specific email validation', () => {
  assert.deepEqual(validateEmailOnlyForm(), { email: 'Email is required.' });
  assert.deepEqual(validateEmailOnlyForm({ email: 'invalid' }), { email: 'Enter a valid email address.' });
  assert.deepEqual(validateEmailOnlyForm({ email: 'learner@example.com' }), {});
});

test('frontend email validation matches the shared backend Zod contract vectors', () => {
  for (const vector of emailValidationVectors) {
    const errors = validateEmailOnlyForm({ email: vector.value });
    assert.equal(Object.keys(errors).length === 0, vector.accepted, `unexpected frontend result for ${JSON.stringify(vector.value)}`);
  }
});

test('reset password requires policy-compliant matching values and reports the confirmation field', () => {
  assert.deepEqual(validatePasswordResetForm(), {
    newPassword: 'New password is required.',
    confirmPassword: 'Confirm your new password.',
  });
  assert.match(validatePasswordResetForm({ newPassword: '               ', confirmPassword: '               ' }).newPassword, /whitespace-only/);
  assert.equal(validatePasswordResetForm({ newPassword: validPassword, confirmPassword: 'different' }).confirmPassword, 'The new passwords do not match.');
  assert.deepEqual(validatePasswordResetForm({ newPassword: `e\u0301${'x'.repeat(14)}`, confirmPassword: `é${'x'.repeat(14)}` }), {});
  assert.deepEqual(validatePasswordResetForm({ newPassword: validPassword, confirmPassword: validPassword }), {});
});

test('password policy counts normalized Unicode code points and enforces the maximum', () => {
  const exactlyFifteen = '12345678901234😀';
  assert.deepEqual(validatePasswordResetForm({ newPassword: exactlyFifteen, confirmPassword: exactlyFifteen }), {});
  const tooLong = '😀'.repeat(129);
  assert.match(validatePasswordResetForm({ newPassword: tooLong, confirmPassword: tooLong }).newPassword, /15 to 128/);
});
