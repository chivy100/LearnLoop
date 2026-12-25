import { randomUUID } from 'node:crypto';
import { policyParameters } from '../../config/policy-parameters.js';
import { AppError } from '../../http/error-envelope.js';
import { normalizeTokenVersionDecimal } from '../identity/jwt.service.js';
import { verifyTransactionalPasswordStepUp } from '../identity/transactional-password-step-up.js';
import { rejectAfterAuthorizedAudit } from './authz-tx.js';
import { activePlatformAdminIds, assertEligibleForPlatformRole, recusalRequired } from './role-policy.js';

/**
 * Who holds platform power changes only through a request.
 *
 * Giving a platform role takes two approvals, each recorded on its own, from two people who are
 * neither the one who asked nor the one who receives it. When the application does not have that
 * many such Platform Admins, the request is refused: nothing else stands in for an approval.
 *
 * Taking power away (revoke, suspend, resign) takes one independent approval, and never removes the
 * last active Platform Admin. While there are only one or two Platform Admins, a further Platform
 * Admin cannot be appointed inside the application: the server operator approves that one request
 * from a terminal. An admin cannot
 * approve it, and the other of two can still reject it. From three admins on, two of them approve.
 */
export const REQUEST_TTL_DAYS = 7;
export const APPROVALS_REQUIRED = Object.freeze({ grant: 2, revoke: 1, suspend: 1, resign: 1 });
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ROLES = new Set(['platform_admin', 'platform_moderator']);
const DECISIONS = Object.freeze({
  approve: 'PLATFORM_ROLE_APPROVAL_RECORDED',
  reject: 'PLATFORM_ROLE_REQUEST_REJECTED',
  recuse: 'PLATFORM_ROLE_APPROVER_RECUSED',
  cancel: 'PLATFORM_ROLE_REQUEST_CANCELLED',
});

const fail = (statusCode, code, message) => new AppError({ statusCode, code, message });
const invalid = () => fail(422, 'VALIDATION_ERROR', 'Platform role request is invalid');
const missing = () => fail(404, 'RESOURCE_NOT_FOUND', 'Request or account not found');
const quorum = () => fail(409, 'QUORUM_UNAVAILABLE', 'There are not enough Platform Admins to decide this. The server operator has to provision another Platform Admin first.');

function cleanText(value, max) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || text.length > max || /[\u0000-\u001F\u007F]/u.test(text)) throw invalid();
  return text;
}

async function loadActor(tx, userId, { lock = false } = {}) {
  const [users] = await tx.execute(`SELECT id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ?${lock ? ' FOR SHARE' : ''}`, [userId]);
  if (!users[0]) return null;
  const [grants] = await tx.execute("SELECT role_code FROM platform_role_grants WHERE user_id = ? AND status = 'active'", [userId]);
  return { id: users[0].id, status: users[0].status, tokenVersion: normalizeTokenVersionDecimal(users[0].token_version), platformRoles: grants.map((row) => row.role_code) };
}

/** Writes the grant, or takes it back. Shared by the in-app approval and the operator command. */
export async function applyPlatformRole(tx, { targetUserId, roleCode, action, actorUserId }) {
  if (action === 'grant') {
    const [active] = await tx.execute("SELECT id FROM platform_role_grants WHERE user_id = ? AND role_code = ? AND status = 'active' FOR UPDATE", [targetUserId, roleCode]);
    if (active.length > 0) throw fail(409, 'PLATFORM_ROLE_ALREADY_ACTIVE', 'The account already holds this platform role');
    await assertEligibleForPlatformRole(tx, targetUserId, roleCode);
    await tx.execute(
      "INSERT INTO platform_role_grants (user_id, role_code, status, granted_by_user_id, granted_at) VALUES (?, ?, 'active', ?, UTC_TIMESTAMP(3))",
      [targetUserId, roleCode, actorUserId],
    );
    await tx.execute(
      `INSERT INTO user_onboarding_progress (user_id, program_key, latest_completed_version, dismissed_major_version, created_at, updated_at)
       VALUES (?, ?, NULL, NULL, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)) ON DUPLICATE KEY UPDATE updated_at = updated_at`,
      [targetUserId, `learnloop-core:platform:${roleCode}`],
    );
  } else {
    const [result] = await tx.execute(
      "UPDATE platform_role_grants SET status = ?, revoked_by_user_id = ?, revoked_at = UTC_TIMESTAMP(3) WHERE user_id = ? AND role_code = ? AND status = 'active'",
      [action === 'suspend' ? 'suspended' : 'revoked', actorUserId, targetUserId, roleCode],
    );
    if (result.affectedRows !== 1) throw fail(409, 'PLATFORM_ROLE_NOT_ACTIVE', 'The account does not hold this platform role');
  }
  await tx.execute('UPDATE users SET token_version = token_version + 1, updated_at = UTC_TIMESTAMP(3) WHERE id = ?', [targetUserId]);
}

export async function lockRequest(tx, publicId) {
  const [rows] = await tx.execute(
    `SELECT id, public_id, target_user_id, role_code, action, status, requested_by_user_id, expires_at <= UTC_TIMESTAMP(3) AS expired
       FROM platform_role_requests WHERE public_id = ? FOR UPDATE`,
    [publicId],
  );
  return rows[0] ?? null;
}

/** Recorded decisions, read with a lock so that two approvals arriving together both count. */
async function readDecisions(tx, requestId) {
  const [rows] = await tx.execute(
    'SELECT approver_user_id AS approverId, decision FROM platform_role_request_approvals WHERE request_id = ? FOR SHARE',
    [requestId],
  );
  return rows;
}

/** An admin does not decide about the person who gave them their own admin role. */
async function appointedByTarget(tx, approverId, targetUserId) {
  const [rows] = await tx.execute(
    "SELECT granted_by_user_id FROM platform_role_grants WHERE user_id = ? AND role_code = 'platform_admin' AND status = 'active'",
    [approverId],
  );
  return rows.some((row) => row.granted_by_user_id != null && String(row.granted_by_user_id) === String(targetUserId));
}

/**
 * Where a request stands right now, computed from what is in the database at this moment:
 * an approval stops counting when its author is no longer an active Platform Admin.
 */
export async function requestState(tx, request) {
  const admins = await activePlatformAdminIds(tx);
  const targetId = String(request.target_user_id);
  const requesterId = String(request.requested_by_user_id);
  const eligible = [];
  for (const id of admins) {
    if (id !== targetId && id !== requesterId && !(await appointedByTarget(tx, id, targetId))) eligible.push(id);
  }
  const decisions = await readDecisions(tx, request.id);
  const recused = new Set(decisions.filter((row) => row.decision === 'recuse' && row.approverId != null).map((row) => String(row.approverId)));
  const canStillDecide = eligible.filter((id) => !recused.has(id));
  // Below three admins a further admin is provisioned by the server operator, and only the operator's
  // approval counts. In every other case a request that cannot collect its approvals is locked.
  const recovery = request.action === 'grant' && request.role_code === 'platform_admin' && admins.length < 3;
  const approvals = decisions.filter((row) => row.decision === 'approve'
    && (recovery ? row.approverId == null : row.approverId == null || canStillDecide.includes(String(row.approverId))));
  const required = recovery ? 1 : APPROVALS_REQUIRED[request.action];
  const blocked = !recovery && canStillDecide.length < required;
  return {
    admins,
    eligible: canStillDecide,
    decisions,
    required,
    received: approvals.length,
    blocked,
    recovery,
    operatorMayApprove: recovery && !decisions.some((row) => row.approverId == null),
  };
}

/** Records nothing itself: applies the change once the request has all the approvals it needs. */
export async function completeIfApproved(tx, request, { actorUserId, operatorRef = null }) {
  const state = await requestState(tx, request);
  if (state.blocked) throw quorum();
  if (state.received < state.required) return { ...state, status: 'pending' };
  if (request.action === 'grant') {
    const [targets] = await tx.execute('SELECT status, email_verified_at FROM users WHERE id = ? FOR UPDATE', [request.target_user_id]);
    if (targets[0]?.status !== 'active' || !targets[0]?.email_verified_at) throw fail(409, 'STATE_CONFLICT', 'The account is no longer eligible');
  } else if (request.role_code === 'platform_admin' && !state.admins.some((id) => id !== String(request.target_user_id))) {
    throw fail(409, 'LAST_PLATFORM_ADMIN_PROTECTED', 'The last active Platform Admin keeps the role');
  }
  await applyPlatformRole(tx, {
    targetUserId: request.target_user_id,
    roleCode: request.role_code,
    action: request.action,
    actorUserId: actorUserId ?? request.requested_by_user_id,
  });
  await tx.execute(
    "UPDATE platform_role_requests SET status = 'approved', decided_by_user_id = ?, operator_ref = ?, decided_at = UTC_TIMESTAMP(3) WHERE id = ?",
    [actorUserId, operatorRef, request.id],
  );
  return { ...state, status: 'approved' };
}

export function createPlatformGovernanceService({ coordinator, verifyStepUp = verifyTransactionalPasswordStepUp } = {}) {
  if (!coordinator || typeof coordinator.runAuthorizedTransaction !== 'function') {
    throw new Error('createPlatformGovernanceService requires the shared authz transaction coordinator');
  }

  function asAdmin(authContext, { isMutation, action, auditEvent = null, retrySafe = false }) {
    if (!authContext?.userId) throw fail(401, 'UNAUTHORIZED', 'Authentication required');
    return coordinator.runAuthorizedTransaction({
      loadContext: async (tx) => ({ user: await loadActor(tx, authContext.userId), orgScope: null }),
      lockAuthorizedResources: async ({ tx }) => ({ user: await loadActor(tx, authContext.userId, { lock: isMutation }), orgScope: null }),
      authzCriteria: { expectedTokenVersion: authContext.tokenVersion, requiredPlatformRoles: ['platform_admin'], isMutation },
      action,
      auditEvent,
      retrySafe,
    });
  }

  async function stepUp(tx, userId, password) {
    if (typeof password !== 'string' || !password || await verifyStepUp({ tx, userId, password }) !== true) {
      throw fail(401, 'STEP_UP_REQUIRED', 'Password confirmation is required');
    }
  }

  async function lockTarget(tx, publicId) {
    const [rows] = await tx.execute('SELECT id, public_id, status, email_verified_at FROM users WHERE public_id = ? FOR UPDATE', [publicId]);
    return rows[0] ?? null;
  }

  async function createRequest({ authContext, targetUserPublicId, roleCode, action = 'grant', reason, evidenceRef, stepUpPassword, requestId }) {
    const role = String(roleCode ?? '').toLowerCase();
    if (!UUID_PATTERN.test(String(targetUserPublicId ?? '')) || !ROLES.has(role) || !Object.hasOwn(APPROVALS_REQUIRED, action)) throw invalid();
    // Removing the moderator role reduces power and stays a one-person action on its own route.
    if ((action === 'revoke' || action === 'resign') && role !== 'platform_admin') throw invalid();
    const cleanReason = cleanText(reason, 500);
    const evidence = cleanText(evidenceRef, 200);
    return asAdmin(authContext, {
      isMutation: true,
      action: async ({ tx, liveContext }) => {
        await stepUp(tx, liveContext.user.id, stepUpPassword);
        const target = await lockTarget(tx, targetUserPublicId);
        if (!target) throw missing();
        const self = String(target.id) === String(liveContext.user.id);
        if (self !== (action === 'resign')) {
          if (self) throw fail(403, 'SELF_ELEVATION_FORBIDDEN', 'Nobody asks for, suspends or removes their own platform role. Use resignation to leave the role.');
          throw invalid();
        }
        const admins = await activePlatformAdminIds(tx);
        if (action === 'grant') {
          if (target.status !== 'active' || !target.email_verified_at) throw missing();
          if (admins.length < 2 && role !== 'platform_admin') throw quorum();
          await assertEligibleForPlatformRole(tx, target.id, role);
        } else {
          const [held] = await tx.execute("SELECT id FROM platform_role_grants WHERE user_id = ? AND role_code = ? AND status = 'active'", [target.id, role]);
          if (held.length === 0) throw fail(409, 'PLATFORM_ROLE_NOT_ACTIVE', 'The account does not hold this platform role');
          if (role === 'platform_admin' && !admins.some((id) => id !== String(target.id))) {
            throw fail(409, 'LAST_PLATFORM_ADMIN_PROTECTED', 'The last active Platform Admin keeps the role');
          }
        }
        // Refused here rather than left waiting for an approval nobody can give.
        const outlook = await requestState(tx, { id: 0, target_user_id: target.id, requested_by_user_id: liveContext.user.id, role_code: role, action });
        if (outlook.blocked) throw quorum();
        await tx.execute("UPDATE platform_role_requests SET status = 'cancelled', decided_at = UTC_TIMESTAMP(3) WHERE target_user_id = ? AND role_code = ? AND status = 'pending' AND expires_at <= UTC_TIMESTAMP(3)", [target.id, role]);
        const publicId = randomUUID();
        try {
          await tx.execute(
            `INSERT INTO platform_role_requests (public_id, target_user_id, role_code, action, status, requested_by_user_id, reason, evidence_ref, requested_at, expires_at)
             VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, UTC_TIMESTAMP(3), DATE_ADD(UTC_TIMESTAMP(3), INTERVAL ${REQUEST_TTL_DAYS} DAY))`,
            [publicId, target.id, role, action, liveContext.user.id, cleanReason, evidence],
          );
        } catch (error) {
          if (error?.code === 'ER_DUP_ENTRY' || error?.errno === 1062) throw fail(409, 'STATE_CONFLICT', 'A request for this account and role is already waiting');
          throw error;
        }
        return {
          statusCode: 201,
          data: { requestId: publicId, status: 'pending' },
          auditOverrides: { targetType: 'platform_role_request', targetRef: publicId, reasonText: cleanReason, metadata: { roleCode: role, action, targetUserPublicId: target.public_id } },
        };
      },
      auditEvent: { requestId: requestId ?? null, actionCode: 'PLATFORM_ROLE_REQUESTED', targetType: 'platform_role_request', targetRef: targetUserPublicId, outcome: 'success', reasonText: cleanReason },
    });
  }

  async function decideRequest({ authContext, requestPublicId, decision, stepUpPassword, requestId }) {
    if (!UUID_PATTERN.test(String(requestPublicId ?? '')) || !Object.hasOwn(DECISIONS, decision)) throw invalid();
    return asAdmin(authContext, {
      isMutation: true,
      // Two approvers can deadlock on each other's rows; nothing is committed, so trying again is safe.
      retrySafe: true,
      action: async ({ tx, liveContext }) => {
        await stepUp(tx, liveContext.user.id, stepUpPassword);
        const request = await lockRequest(tx, requestPublicId);
        if (!request) throw missing();
        const actorId = String(liveContext.user.id);
        const isRequester = String(request.requested_by_user_id) === actorId;
        const metadata = { roleCode: request.role_code, action: request.action, decision };
        const recused = (message) => rejectAfterAuthorizedAudit(recusalRequired(message), { outcome: 'denied', targetType: 'platform_role_request', targetRef: requestPublicId, reasonText: 'Recused from a platform role request.', metadata });
        if (decision === 'cancel' && !isRequester) return recused('Only the person who asked can cancel this request');
        if (decision !== 'cancel' && isRequester) return recused('The person who asked does not decide this request');
        if (decision !== 'cancel' && String(request.target_user_id) === actorId) return recused('You cannot decide a request about your own account');
        if (request.status !== 'pending' || Number(request.expired) === 1) throw fail(409, 'STATE_CONFLICT', 'This request is no longer waiting');

        const reply = (data, extra = {}) => ({
          statusCode: 200,
          data: { requestId: requestPublicId, ...data },
          auditOverrides: { targetType: 'platform_role_request', targetRef: requestPublicId, metadata: { ...metadata, ...extra } },
        });
        if (decision === 'cancel') {
          await tx.execute("UPDATE platform_role_requests SET status = 'cancelled', decided_by_user_id = ?, decided_at = UTC_TIMESTAMP(3) WHERE id = ?", [liveContext.user.id, request.id]);
          return reply({ status: 'cancelled' });
        }
        const before = await requestState(tx, request);
        if (before.decisions.some((row) => String(row.approverId) === actorId)) throw fail(409, 'ALREADY_DECIDED', 'You have already given your decision on this request');
        if (!before.eligible.includes(actorId)) return recused('Another Platform Admin has to decide this request');
        if (before.recovery && decision === 'approve') throw fail(409, 'OPERATOR_APPROVAL_REQUIRED', 'The server operator has to approve this request');
        if (before.blocked && decision === 'approve') throw quorum();
        await tx.execute(
          'INSERT INTO platform_role_request_approvals (request_id, approver_user_id, decision, decided_at) VALUES (?, ?, ?, UTC_TIMESTAMP(3))',
          [request.id, liveContext.user.id, decision],
        );
        if (decision === 'reject') {
          await tx.execute("UPDATE platform_role_requests SET status = 'rejected', decided_by_user_id = ?, decided_at = UTC_TIMESTAMP(3) WHERE id = ?", [liveContext.user.id, request.id]);
          return reply({ status: 'rejected' });
        }
        if (decision === 'recuse') return reply({ status: 'pending' });
        const after = await completeIfApproved(tx, request, { actorUserId: liveContext.user.id });
        return reply(
          { status: after.status, approvalsReceived: after.received, approvalsRequired: after.required },
          { approvalNumber: after.received, approvalsRequired: after.required, completed: after.status === 'approved' },
        );
      },
      auditEvent: { requestId: requestId ?? null, actionCode: DECISIONS[decision], targetType: 'platform_role_request', targetRef: requestPublicId, outcome: 'success' },
    });
  }

  /** Someone else looks back at an account that was locked for a security incident. */
  async function reviewIncident({ authContext, incidentPublicId, note, stepUpPassword, requestId }) {
    if (!UUID_PATTERN.test(String(incidentPublicId ?? ''))) throw invalid();
    const reviewNote = cleanText(note, 500);
    return asAdmin(authContext, {
      isMutation: true,
      action: async ({ tx, liveContext }) => {
        await stepUp(tx, liveContext.user.id, stepUpPassword);
        const [rows] = await tx.execute('SELECT id, user_id, opened_by_user_id, reviewed_at FROM account_security_incidents WHERE public_id = ? FOR UPDATE', [incidentPublicId]);
        const incident = rows[0];
        if (!incident) throw missing();
        const actorId = String(liveContext.user.id);
        if (String(incident.opened_by_user_id) === actorId || String(incident.user_id) === actorId) {
          return rejectAfterAuthorizedAudit(recusalRequired('Someone who was not part of this incident has to review it'), { outcome: 'denied', targetType: 'account_security_incident', targetRef: incidentPublicId, reasonText: 'Recused from an incident review.' });
        }
        if (incident.reviewed_at) throw fail(409, 'STATE_CONFLICT', 'This incident has already been reviewed');
        await tx.execute('UPDATE account_security_incidents SET reviewed_by_user_id = ?, review_note = ?, reviewed_at = UTC_TIMESTAMP(3) WHERE id = ?', [liveContext.user.id, reviewNote, incident.id]);
        return { statusCode: 200, data: { incidentId: incidentPublicId, status: 'reviewed' }, auditOverrides: { targetType: 'account_security_incident', targetRef: incidentPublicId, reasonText: reviewNote } };
      },
      auditEvent: { requestId: requestId ?? null, actionCode: 'ACCOUNT_SECURITY_INCIDENT_REVIEWED', targetType: 'account_security_incident', targetRef: incidentPublicId, outcome: 'success' },
    });
  }

  /** What a Platform Admin must see: requests and incidents waiting, who holds roles, reports left unhandled. */
  async function overview({ authContext }) {
    return asAdmin(authContext, {
      isMutation: false,
      action: async ({ tx, liveContext }) => {
        const [counts] = await tx.execute(
          `SELECT g.role_code, COUNT(*) AS total FROM platform_role_grants g
           JOIN users u ON u.id = g.user_id AND u.status = 'active' AND u.email_verified_at IS NOT NULL
           WHERE g.status = 'active' AND g.role_code IN ('platform_admin', 'platform_moderator') GROUP BY g.role_code`,
        );
        const total = (role) => Number(counts.find((row) => row.role_code === role)?.total ?? 0);
        // Counts only: a Platform Admin learns that reports are waiting, never what they say.
        const [reports] = await tx.execute(
          `SELECT COUNT(*) AS escalated,
                  COALESCE(SUM(severity = 'high'), 0) AS high,
                  COALESCE(SUM(assigned_to_user_id IS NULL), 0) AS unclaimed,
                  COALESCE(SUM(COALESCE(escalated_at, created_at) <= DATE_SUB(UTC_TIMESTAMP(3), INTERVAL IF(severity = 'high', ${policyParameters.reportOverdueHighHours}, ${policyParameters.reportOverdueNormalHours}) HOUR)), 0) AS overdue
             FROM content_reports WHERE status = 'escalated'`,
        );
        const [rows] = await tx.execute(
          `SELECT r.id, r.public_id, r.role_code, r.action, r.reason, r.evidence_ref, r.requested_at, r.expires_at,
                  r.requested_by_user_id, r.target_user_id,
                  target.display_name AS targetName, target.email_display AS targetEmail, asker.display_name AS requesterName
             FROM platform_role_requests r
             JOIN users target ON target.id = r.target_user_id
             JOIN users asker ON asker.id = r.requested_by_user_id
            WHERE r.status = 'pending' AND r.expires_at > UTC_TIMESTAMP(3)
            ORDER BY r.requested_at ASC`,
        );
        const me = String(liveContext.user.id);
        const requests = [];
        for (const row of rows) {
          const state = await requestState(tx, row);
          const [approvals] = await tx.execute(
            `SELECT a.decision, a.decided_at AS decidedAt, u.display_name AS approverName, a.operator_ref IS NOT NULL AS byOperator
               FROM platform_role_request_approvals a LEFT JOIN users u ON u.id = a.approver_user_id
              WHERE a.request_id = ? ORDER BY a.decided_at ASC, a.id ASC`,
            [row.id],
          );
          requests.push({
            requestId: row.public_id,
            roleCode: row.role_code,
            action: row.action,
            reason: row.reason,
            evidenceRef: row.evidence_ref,
            requestedAt: row.requested_at,
            expiresAt: row.expires_at,
            targetName: row.targetName,
            targetEmail: row.targetEmail,
            requesterName: row.requesterName,
            approvals: approvals.map((item) => ({ ...item, byOperator: Boolean(Number(item.byOperator)) })),
            approvalsReceived: state.received,
            approvalsRequired: state.required,
            needsOperator: state.operatorMayApprove,
            blocked: state.blocked,
            mine: String(row.requested_by_user_id) === me,
            canDecide: state.eligible.includes(me) && !state.decisions.some((item) => String(item.approverId) === me),
          });
        }
        const [incidents] = await tx.execute(
          `SELECT i.public_id AS incidentId, i.incident_ref AS incidentRef, i.reason, i.opened_at AS openedAt,
                  i.user_id, i.opened_by_user_id, u.display_name AS accountName, o.display_name AS openedByName
             FROM account_security_incidents i
             JOIN users u ON u.id = i.user_id JOIN users o ON o.id = i.opened_by_user_id
            WHERE i.reviewed_at IS NULL ORDER BY i.opened_at ASC`,
        );
        return {
          activeAdmins: total('platform_admin'),
          activeModerators: total('platform_moderator'),
          escalatedReportsWaiting: Number(reports[0]?.escalated ?? 0),
          escalatedReportsHigh: Number(reports[0]?.high ?? 0),
          escalatedReportsUnclaimed: Number(reports[0]?.unclaimed ?? 0),
          escalatedReportsOverdue: Number(reports[0]?.overdue ?? 0),
          requests,
          incidents: incidents.map(({ user_id: subject, opened_by_user_id: opener, ...item }) => ({ ...item, canReview: String(subject) !== me && String(opener) !== me })),
        };
      },
    });
  }

  return Object.freeze({ createRequest, decideRequest, reviewIncident, overview });
}
