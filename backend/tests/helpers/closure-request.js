/** A stored request to close an account, made by another Platform Admin and waiting for a decision. */
export const CLOSURE_REQUEST_ID = 'c0c0c0c0-c0c0-4c0c-8c0c-c0c0c0c0c0c0';
export const REQUESTER_ID = '900';

/**
 * Answers the closure-request queries for a mocked `execute` and adds the admin who asked to the locked
 * accounts, so a test can go straight to the confirmation. `request` can override any stored field.
 */
export function withClosureRequest(execute, { targetUserId, successors = [], reason = 'Account closure', requesterActive = true, targetPublicId = '44444444-4444-4444-8444-444444444444', request = {} }) {
  const stored = {
    id: '1', public_id: CLOSURE_REQUEST_ID, target_user_id: String(targetUserId), requested_by_user_id: REQUESTER_ID,
    reason, successors_json: JSON.stringify(successors), status: 'pending', expired: 0, ...request,
  };
  const requester = { id: REQUESTER_ID, public_id: '99999999-9999-4999-8999-999999999999', status: requesterActive ? 'active' : 'suspended', token_version: '1', email_verified_at: new Date('2026-01-01T00:00:00Z') };
  return async (sql, params = []) => {
    const q = sql.replace(/\s+/gu, ' ').trim();
    if (q.includes('FROM account_closure_requests WHERE public_id = ?')) return [params[0] === CLOSURE_REQUEST_ID ? [{ ...stored }] : []];
    if (q.includes('FROM account_closure_requests r')) return [[]];
    if (q.startsWith('SELECT') && q.includes('FROM user_notifications')) return [[]];
    const result = await execute(sql, params);
    if (q.startsWith('SELECT id, public_id FROM users WHERE id = ?') && !Array.isArray(result[0])) return [[{ id: params[0], public_id: targetPublicId }]];
    if (q.startsWith('SELECT DISTINCT user_id FROM platform_role_grants')) return [[...result[0], { user_id: REQUESTER_ID }]];
    if (q.startsWith('SELECT id, user_id, role_code, status FROM platform_role_grants WHERE role_code')) {
      return [[...result[0], { id: '900', user_id: REQUESTER_ID, role_code: 'platform_admin', status: 'active' }]];
    }
    if (q.startsWith('SELECT id, public_id, status, email_verified_at, CAST(token_version AS CHAR) AS token_version FROM users WHERE id IN (') && params.map(String).includes(REQUESTER_ID)) {
      return [[...result[0], requester]];
    }
    return result;
  };
}

/** The second Platform Admin confirms the stored request. */
export const confirmClosure = (service, authContext, extra = {}) => service.decideClosure({
  authContext, requestPublicId: CLOSURE_REQUEST_ID, decision: 'approve', stepUpPassword: 'test-only-password', ...extra,
});
