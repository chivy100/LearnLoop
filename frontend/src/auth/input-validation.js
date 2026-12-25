export function unicodeCodePointLength(value) {
  return Array.from(value).length;
}

export function validateNewPassword(value) {
  const length = unicodeCodePointLength(value);
  if (length < 15 || length > 128 || !value.trim()) {
    return 'Use 15 to 128 characters and do not use a whitespace-only password.';
  }
  return null;
}

export function validateLoginPassword(value) {
  const length = unicodeCodePointLength(value);
  if (length < 1 || length > 128) return 'Enter a valid email and password.';
  return null;
}
