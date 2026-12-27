import assert from 'node:assert/strict';
import test from 'node:test';
import {
  describeExceptionalAccessError,
  formatIdentityRevealDto,
  hasPlatformAdminRole,
  isValidCaseRef,
  validateExceptionalAccessForm,
} from '../src/api/exceptional-access-model.js';

const CASE_REF = '55555555-5555-4555-8555-555555555555';
const VALID_REASON = 'Escalated legal review approved under case governance policy';

test('validateExceptionalAccessForm enforces UUID, approvalRef, reason bounds, and password', () => {
  assert.equal(isValidCaseRef(CASE_REF), true);
  assert.equal(isValidCaseRef('invalid'), false);

  const ok = validateExceptionalAccessForm({
    caseRef: `  ${CASE_REF.toUpperCase()} `,
    approvalRef: ' APR-100 ',
    reason: `  ${VALID_REASON}  `,
    currentPassword: 'secret-password-value',
  });
  assert.equal(ok.valid, true);
  assert.equal(ok.payload.caseRef, CASE_REF);
  assert.equal(ok.payload.body.approvalRef, 'APR-100');
  assert.equal(ok.payload.body.reason, VALID_REASON);

  const bad = validateExceptionalAccessForm({
    caseRef: 'bad',
    approvalRef: ' ',
    reason: 'too short',
    currentPassword: '',
  });
  assert.equal(bad.valid, false);
  assert.equal(bad.payload, null);
  assert.ok(bad.errors.caseRef);
  assert.ok(bad.errors.approvalRef);
  assert.ok(bad.errors.reason);
  assert.ok(bad.errors.currentPassword);
});

test('describeExceptionalAccessError flags 503 store unavailable and maps known codes', () => {
  const unavailable = describeExceptionalAccessError({
    response: { status: 503, data: { error: { code: 'APPROVAL_STORE_NOT_CONFIGURED' } } },
  });
  assert.equal(unavailable.isStoreUnavailable, true);
  assert.match(unavailable.message, /chưa bật nơi kiểm tra mã phê duyệt/u);

  const used = describeExceptionalAccessError({
    response: { status: 409, data: { error: { code: 'APPROVAL_REF_ALREADY_USED' } } },
  });
  assert.equal(used.isStoreUnavailable, false);
  assert.match(used.message, /đã được sử dụng/u);

  const answered = describeExceptionalAccessError({
    response: { status: 409, data: { error: { code: 'INVALID_STATE_TRANSITION' } } },
  });
  assert.match(answered.message, /đã được trả lời/u);
});

test('formatIdentityRevealDto and hasPlatformAdminRole allowlist expected fields', () => {
  assert.equal(hasPlatformAdminRole(['platform_admin']), true);
  assert.equal(hasPlatformAdminRole(['PLATFORM_ADMIN']), true);
  assert.equal(hasPlatformAdminRole(['platform_moderator']), false);
  assert.equal(hasPlatformAdminRole([]), false);

  const formatted = formatIdentityRevealDto({
    caseRef: CASE_REF,
    linkageStatus: 'active',
    internalId: 99,
    sender: {
      publicId: 'p-1',
      displayName: 'Alex',
      email: 'alex@example.test',
      status: 'active',
      passwordHash: '$argon2id$secret',
    },
  });
  assert.deepEqual(formatted, {
    caseRef: CASE_REF,
    linkageStatus: 'active',
    sender: {
      publicId: 'p-1',
      displayName: 'Alex',
      email: 'alex@example.test',
      status: 'active',
    },
  });
});
