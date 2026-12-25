import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AUDIENCE_RANK,
  AUDIENCE_SCOPES,
  describeExceptionalAccessError,
  formatIdentityRevealDto,
  getAllowedNarrowingTargets,
  hasPlatformAdminRole,
  isAudienceNarrowing,
  isValidCaseRef,
  validateAudienceNarrowingForm,
  validateExceptionalAccessForm,
} from '../src/api/exceptional-access-model.js';

const CASE_REF = '55555555-5555-4555-8555-555555555555';
const VALID_REASON = 'Escalated legal review approved under case governance policy';

test('audience rank and narrowing helpers enforce strict monotonic order', () => {
  assert.deepEqual(AUDIENCE_SCOPES, ['public_in_group', 'private_to_recipient', 'anonymous_mode']);
  assert.equal(AUDIENCE_RANK.public_in_group < AUDIENCE_RANK.private_to_recipient, true);
  assert.equal(AUDIENCE_RANK.private_to_recipient < AUDIENCE_RANK.anonymous_mode, true);

  assert.equal(isAudienceNarrowing('public_in_group', 'private_to_recipient'), true);
  assert.equal(isAudienceNarrowing('public_in_group', 'anonymous_mode'), true);
  assert.equal(isAudienceNarrowing('private_to_recipient', 'anonymous_mode'), true);
  assert.equal(isAudienceNarrowing('anonymous_mode', 'private_to_recipient'), false);
  assert.equal(isAudienceNarrowing('anonymous_mode', 'anonymous_mode'), false);

  assert.deepEqual(getAllowedNarrowingTargets('public_in_group'), ['private_to_recipient', 'anonymous_mode']);
  assert.deepEqual(getAllowedNarrowingTargets('private_to_recipient'), ['anonymous_mode']);
  assert.deepEqual(getAllowedNarrowingTargets('anonymous_mode'), []);
  assert.deepEqual(getAllowedNarrowingTargets(null), [...AUDIENCE_SCOPES]);
});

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

test('validateAudienceNarrowingForm rejects widening and same-scope transitions', () => {
  const widened = validateAudienceNarrowingForm({
    caseRef: CASE_REF,
    currentAudience: 'anonymous_mode',
    targetAudience: 'public_in_group',
    reason: VALID_REASON,
    currentPassword: 'pw',
  });
  assert.equal(widened.valid, false);
  assert.match(widened.errors.targetAudience, /Không thể mở rộng phạm vi/u);

  const same = validateAudienceNarrowingForm({
    caseRef: CASE_REF,
    currentAudience: 'private_to_recipient',
    targetAudience: 'private_to_recipient',
    reason: VALID_REASON,
    currentPassword: 'pw',
  });
  assert.equal(same.valid, false);
  assert.match(same.errors.targetAudience, /phạm vi hẹp hơn/u);

  const valid = validateAudienceNarrowingForm({
    caseRef: CASE_REF,
    currentAudience: 'private_to_recipient',
    targetAudience: 'anonymous_mode',
    reason: VALID_REASON,
    currentPassword: 'pw',
  });
  assert.equal(valid.valid, true);
  assert.deepEqual(valid.payload.body, {
    targetAudience: 'anonymous_mode',
    reason: VALID_REASON,
    currentPassword: 'pw',
  });
});

test('describeExceptionalAccessError flags 503 store unavailable and maps known codes', () => {
  const unavailable = describeExceptionalAccessError({
    response: { status: 503, data: { error: { code: 'APPROVAL_STORE_NOT_CONFIGURED' } } },
  });
  assert.equal(unavailable.isStoreUnavailable, true);
  assert.match(unavailable.message, /503/u);

  const used = describeExceptionalAccessError({
    response: { status: 409, data: { error: { code: 'APPROVAL_REF_ALREADY_USED' } } },
  });
  assert.equal(used.isStoreUnavailable, false);
  assert.match(used.message, /đã được sử dụng/u);

  const widening = describeExceptionalAccessError({
    response: { status: 403, data: { error: { code: 'AUDIENCE_WIDENING_FORBIDDEN' } } },
  });
  assert.match(widening.message, /Không thể mở rộng phạm vi/u);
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
