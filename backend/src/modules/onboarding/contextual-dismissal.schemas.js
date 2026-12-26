import { AppError } from '../../shared/errors/app-error.js';

export function parseContextualDismissalBody(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'A contextual dismissal object is required' });
  }
  const keys = Object.keys(input);
  if (keys.length !== 1 || keys[0] !== 'contextKey') {
    throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'Only contextKey is supported' });
  }
  const { contextKey } = input;
  if (typeof contextKey !== 'string'
    || contextKey.length < 1
    || contextKey.length > 100
    || contextKey.trim().length === 0
    || !/^[\x20-\x7e]+$/u.test(contextKey)) {
    throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'contextKey must be 1 to 100 printable ASCII characters' });
  }
  return Object.freeze({ contextKey });
}
