import { unicodeCodePointLength } from './input-validation.js';

// Mirrors Zod v4's practical email pattern used by normalizedEmailSchema; parity vectors live in shared/test-vectors.
const EMAIL_PATTERN = /^(?:[A-Za-z0-9_'+-]+\.)*[A-Za-z0-9_'+-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/u;
const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f-\u009f]/u;

function validateEmail(value, fieldName = 'email') {
  const email = typeof value === 'string' ? value.trim() : '';
  if (!email) return fieldName === 'email' ? 'Email is required.' : `${fieldName} is required.`;
  if (email.length > 255) return 'Email must be 255 characters or fewer.';
  if (!EMAIL_PATTERN.test(email)) return 'Enter a valid email address.';
  return null;
}

function validatePassword(value, { requiredMessage = 'Password is required.' } = {}) {
  const password = typeof value === 'string' ? value.normalize('NFC') : '';
  if (!password) return requiredMessage;
  if (CONTROL_CHARACTER_PATTERN.test(password)) return 'Password cannot contain control characters.';
  const length = unicodeCodePointLength(password);
  if (length < 15 || length > 128 || !password.trim()) {
    return 'Use 15 to 128 Unicode characters and do not use a whitespace-only password.';
  }
  return null;
}

function validateLoginPassword(value) {
  const password = typeof value === 'string' ? value.normalize('NFC') : '';
  if (!password) return 'Password is required.';
  if (CONTROL_CHARACTER_PATTERN.test(password)) return 'Password cannot contain control characters.';
  if (unicodeCodePointLength(password) > 128) return 'Password must be 128 Unicode characters or fewer.';
  return null;
}

export function validateLoginForm({ email = '', password = '' } = {}) {
  const errors = {};
  const emailError = validateEmail(email);
  const passwordError = validateLoginPassword(password);
  if (emailError) errors.email = emailError;
  if (passwordError) errors.password = passwordError;
  return errors;
}

export function validateRegistrationForm({ displayName = '', email = '', password = '', confirmPassword = '' } = {}) {
  const errors = {};
  const name = typeof displayName === 'string' ? displayName.trim() : '';
  if (!name) errors.displayName = 'Name is required.';
  else if (name.length > 120) errors.displayName = 'Name must be 120 characters or fewer.';

  const emailError = validateEmail(email);
  if (emailError) errors.email = emailError;

  const passwordError = validatePassword(password);
  if (passwordError) errors.password = passwordError;

  if (!confirmPassword) errors.confirmPassword = 'Confirm your password.';
  else if (password.normalize('NFC') !== confirmPassword.normalize('NFC')) errors.confirmPassword = 'The passwords do not match.';
  return errors;
}

export function validateEmailOnlyForm({ email = '' } = {}) {
  const error = validateEmail(email);
  return error ? { email: error } : {};
}

export function validatePasswordResetForm({ newPassword = '', confirmPassword = '' } = {}) {
  const errors = {};
  const passwordError = validatePassword(newPassword, { requiredMessage: 'New password is required.' });
  if (passwordError) errors.newPassword = passwordError;
  if (!confirmPassword) errors.confirmPassword = 'Confirm your new password.';
  else if (newPassword.normalize('NFC') !== confirmPassword.normalize('NFC')) errors.confirmPassword = 'The new passwords do not match.';
  return errors;
}

/** Changing a password while signed in: the current one, and a different new one typed twice. */
export function validatePasswordChangeForm({ currentPassword = '', newPassword = '', confirmPassword = '' } = {}) {
  const errors = {};
  if (!currentPassword) errors.currentPassword = 'Enter your current password.';
  Object.assign(errors, validatePasswordResetForm({ newPassword, confirmPassword }));
  if (currentPassword && !errors.newPassword && newPassword.normalize('NFC') === currentPassword.normalize('NFC')) errors.newPassword = 'The new password must be different from the current one.';
  return errors;
}

export function getValidationSummary(errors, { allRequiredEmpty = false } = {}) {
  if (Object.keys(errors).length === 0) return '';
  if (allRequiredEmpty) return 'Please complete all required fields.';
  return 'Please correct the highlighted fields.';
}

export function firstInvalidField(errors, order) {
  return order.find((field) => errors[field]) || null;
}
