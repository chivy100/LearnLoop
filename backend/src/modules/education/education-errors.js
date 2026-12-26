import { AppError } from '../../shared/errors/app-error.js';

export { sanitizeDetails } from '../../shared/errors/app-error.js';

/**
 * Education domain error extending shared AppError (zero HTTP layer dependency).
 */
export class EducationError extends AppError {
  constructor(options = {}) {
    super(options);
    this.name = 'EducationError';
  }
}

export function fail(statusCode, code, message, details = undefined, ErrorClass = EducationError) {
  throw new ErrorClass({ statusCode, code, message, details });
}

export function createErrorFactory(ErrorClass = EducationError) {
  return function throwError(statusCode, code, message, details = undefined, headers = undefined) {
    throw new ErrorClass({ statusCode, code, message, details, headers });
  };
}
