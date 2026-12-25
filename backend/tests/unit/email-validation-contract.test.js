import assert from 'node:assert/strict';
import test from 'node:test';
import {
  loginBodySchema,
  passwordResetRequestBodySchema,
  registerBodySchema,
  verifyEmailResendBodySchema,
} from '../../src/modules/identity/auth.schemas.js';
import { emailValidationVectors } from '../../../shared/test-vectors/email-validation-vectors.js';

test('backend email endpoints match shared acceptance vectors and normalization', () => {
  const schemas = [
    (email) => registerBodySchema.safeParse({ email, password: 'AmberRiver-Garden-2026', displayName: 'Learner' }),
    (email) => loginBodySchema.safeParse({ email, password: 'legacy-password' }),
    (email) => passwordResetRequestBodySchema.safeParse({ email }),
    (email) => verifyEmailResendBodySchema.safeParse({ email }),
  ];

  for (const vector of emailValidationVectors) {
    for (const parse of schemas) {
      const result = parse(vector.value);
      assert.equal(result.success, vector.accepted, `unexpected backend result for ${JSON.stringify(vector.value)}`);
      if (result.success) assert.equal(result.data.email, vector.normalized);
    }
  }
});
