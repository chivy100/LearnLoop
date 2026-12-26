/**
 * validate({ body, query, params }) with zod schemas, placed after authentication.
 *
 * The schemas check shape, types and accepted fields; business rules (lengths, states, ownership)
 * stay in the services. Nothing is rewritten on the request, so a service sees what the client sent.
 * Failures use the canonical envelope: 422 VALIDATION_ERROR with `details`.
 */
import { mapZodError } from '../../shared/errors/app-error.js';

export function validate(schemas = {}) {
  const targets = Object.entries(schemas);
  return function validateRequest(req, _res, next) {
    for (const [where, schema] of targets) {
      // A write route may accept an empty body; it is validated as an empty object.
      const result = schema.safeParse(req[where] ?? {});
      if (!result.success) return next(mapZodError(result.error));
    }
    return next();
  };
}
