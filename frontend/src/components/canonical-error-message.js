const FRIENDLY_MESSAGES = Object.freeze({
  INVALID_CREDENTIALS: 'Email or password is incorrect.',
  TOKEN_EXPIRED: 'Your session was refreshed. Please review and submit again.',
  VALIDATION_ERROR: 'Check the fields marked below.',
  WEAK_OR_BLOCKED_PASSWORD: 'Choose a password that meets the requirements.',
  ACCOUNT_PENDING_VERIFICATION: 'Verify your email before signing in.',
  ACCOUNT_SUSPENDED: 'This account cannot access LearnLoop right now.',
  RATE_LIMIT_EXCEEDED: 'Too many attempts. Wait a little and try again.',
  CONCURRENT_REFRESH_RETRY: 'Another tab is refreshing this session. Wait briefly, then try again.',
  STEP_UP_REQUIRED: 'Password confirmation failed. Check your current password and try again.',
  LAST_ADMIN_PROTECTED: 'This account cannot be closed because it is the last active administrator.',
  LAST_ORG_ADMIN_PROTECTED: 'Assign another active, verified Organization Admin before suspending or closing this account.',
  LAST_PLATFORM_ADMIN_PROTECTED: 'Another active Platform Admin is required before suspending or closing this account.',
  DUPLICATE_MEMBERSHIP: 'This person already has exactly the selected roles in the organization.',
  DUPLICATE_RESOURCE: 'This record already exists and cannot be added again.',
  GROUP_OWNER_SUCCESSOR_REQUIRED: 'Assign a new Group Owner before closing this account.',
  INVALID_GROUP_OWNER_SUCCESSOR: 'The selected Group Owner successor is not eligible.',
  TAXONOMY_CONFLICT: 'This term, alias, or pending proposal already exists.',
  ORG_ADMIN_REQUIRED: 'Assign at least one active, verified Organization Admin before approving this organization.',
  INVALID_STATE_TRANSITION: 'That status change is not allowed from the current state.',
  SELF_ELEVATION_FORBIDDEN: 'You cannot change your own platform role.',
  RECUSAL_REQUIRED: 'You are involved in this, so someone else has to decide it.',
  APPROVAL_REQUIRED: 'Granting a platform role needs a request with two approvals.',
  QUORUM_UNAVAILABLE: 'There are not enough Platform Admins to decide this. The server operator has to provision another Platform Admin first.',
  OPERATOR_APPROVAL_REQUIRED: 'The server operator has to approve this request.',
  ALREADY_DECIDED: 'You have already recorded your decision.',
  SECURITY_INCIDENT_REQUIRED: 'A security incident number is required to lock a Platform Admin.',
  PLATFORM_ROLE_MUST_BE_REVOKED: 'Revoke or resign the Platform Admin role before closing the account.',
  TWO_REVIEWS_REQUIRED: 'This proposal has no recorded author and needs two independent reviews.',
  QUERY_BUDGET_EXCEEDED: 'Too many different report views recently. Try again later.',
  PLATFORM_ROLE_CONFLICT: 'This account holds a role that cannot sit beside this one.',
  ROLE_REPLACEMENT_REQUIRED: 'This person holds other roles in the organization. Confirm that they are replaced.',
  REPORT_ALREADY_CLAIMED: 'Another moderator has taken this report.',
  REPORT_NOT_SHARED: 'The organization has not shared this with you. Ask an Organization Admin.',
  SELF_VERIFY_FORBIDDEN: 'You cannot review your own evidence submission.',
  PRIVATE_JOURNAL_FORBIDDEN: 'You do not have permission to view this shared journal.',
  CONSENT_REVOKED: 'Consent to view this shared item has been revoked.',
  MEMBERSHIP_REVOKED: 'Your membership in this organization is no longer active.',
  ROLE_CONTEXT_STALE: 'Your organization role context changed. Please refresh.',
  FORBIDDEN: 'You do not have permission to perform this action.',
  RESOURCE_NOT_FOUND: 'The requested item was not found or is unavailable.',
  PLATFORM_ROLE_ALREADY_ACTIVE: 'This user already holds that platform role.',
  PLATFORM_ROLE_NOT_ACTIVE: 'This user does not currently hold that platform role.',
  SELF_ASSIGNMENT_FORBIDDEN: 'You cannot grant yourself this role.',
  DUPLICATE_ORG_ADMIN: 'This user is already an active Organization Admin for this organization.',
  ORG_SUSPENDED: 'This organization is suspended. Switch back to Personal Workspace to continue.',
  CSRF_HEADER_MISSING: 'Security verification header was missing. Refresh the page and try again.',
  CSRF_ORIGIN_MISMATCH: 'Request origin is not allowed for this operation.',
  CSV_FILE_TOO_LARGE: 'CSV file exceeds the 5,000,000 byte limit.',
  CSV_ROW_LIMIT_EXCEEDED: 'CSV file exceeds the 5,000 data row limit.',
  CSV_MAPPING_INVALID: 'Check the CSV headers and make sure every column maps to a unique field.',
  DATA_SOURCE_NOT_IMPORTABLE: 'Only a verified active market data source can accept CSV imports.',
  IDEMPOTENCY_CONFLICT: 'This batch key is already bound to a different request or file. Start a new batch.',
  BATCH_NOT_CONFIRMABLE: 'This import batch is not ready to confirm.',
  BATCH_NOT_CANCELLABLE: 'This import batch cannot be cancelled in its current state.',
  BATCH_ALREADY_COMMITTED: 'A committed import batch cannot be cancelled.',
  BATCH_STATE_CHANGED: 'The import batch changed before your action completed. Refresh and review its status.',
  BATCH_NOT_PREVIEWABLE: 'This import batch has already been staged.',
  INVALID_MULTIPART_SYNTAX: 'The CSV upload request was malformed. Please reselect the file and try again.',
  PAYLOAD_TOO_LARGE: 'The upload request exceeds the supported size limit.',
  SERVICE_UNAVAILABLE: 'This service is temporarily unavailable. Try again later.',
  NETWORK_ERROR: 'Could not reach LearnLoop. Check your connection and try again.',
});

export function getFriendlyApiMessage(error, fallback = 'Something went wrong. Try again.') {
  const code = error?.response?.data?.error?.code;
  if (code && FRIENDLY_MESSAGES[code]) return FRIENDLY_MESSAGES[code];
  if (!error?.response) return FRIENDLY_MESSAGES.NETWORK_ERROR;
  return fallback;
}

export function getCanonicalErrorMessage(error, message) {
  if (typeof message === 'string' && message.length > 0) return message;
  if (error == null) return null;
  if (typeof error === 'string') return error;
  return getFriendlyApiMessage(error);
}
