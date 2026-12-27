import { randomUUID } from 'node:crypto';
import { policyParameters } from '../../config/policy-parameters.js';
import { AppError } from '../../shared/errors/app-error.js';
import { normalizeTokenVersionDecimal } from '../identity/jwt.service.js';
import { verifyTransactionalPasswordStepUp } from '../identity/transactional-password-step-up.js';
import { rejectAfterAuthorizedAudit } from './authz-tx.js';
import { activePlatformAdminIds, assertEligibleForPlatformRole, recusalRequired } from './role-policy.js';
import { createTrustGovernanceRepository } from './trust-governance.repository.js';
import { createNotificationWriter } from '../notifications/notification.writer.js';

const defaultRepository = createTrustGovernanceRepository();
const defaultNotifier = createNotificationWriter();

/**
 * Who holds platform power changes only through a request.
 *
 * Giving a platform role takes two approvals, each recorded on its own, from two people who are
 * neither the one who asked nor the one who receives it. When the application does not have that
 * many such Platform Admins, the request is refused: nothing else stands in for an approval.
 *
 * Taking power away (revoke, resign) takes one independent approval, and never removes the
 * last active Platform Admin. While there are only one or two Platform Admins, a further Platform
 * Admin cannot be appointed inside the application: the server operator approves that one request
 * from a terminal. An admin cannot
 * approve it, and the other of two can still reject it. From three admins on, two of them approve.
 */
export const REQUEST_TTL_DAYS = 7;
export const APPROVALS_REQUIRED = Object.freeze({ grant: 2, revoke: 1, resign: 1 });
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

async function loadActor(tx, userId, { lock = false } = {}, repository = defaultRepository) {
  const user = await repository.findUserAuthById(tx, userId, { lock: lock ? 'FOR SHARE' : null, includeLimit: false });
  if (!user) return null;
  const grants = await repository.findActivePlatformRoles(tx, userId, { orderBy: null });
  return { id: user.id, status: user.status, tokenVersion: normalizeTokenVersionDecimal(user.token_version), platformRoles: grants.map((row) => row.role_code) };
}

/** Writes the grant, or takes it back. Shared by the in-app approval and the operator command. */
export async function applyPlatformRole(tx, { targetUserId, roleCode, action, actorUserId }, repository = defaultRepository) {
  if (action === 'grant') {
    const active = await repository.findActivePlatformRoleGrantId(tx, targetUserId, roleCode, { lock: 'FOR UPDATE' });
    if (active.length > 0) throw fail(409, 'PLATFORM_ROLE_ALREADY_ACTIVE', 'The account already holds this platform role');
    await assertEligibleForPlatformRole(tx, targetUserId, roleCode, repository);
    await repository.insertPlatformRoleGrant(tx, { userId: targetUserId, roleCode, grantedByUserId: actorUserId });
    await repository.ensureOnboardingProgress(tx, { userId: targetUserId, programKey: `learnloop-core:platform:${roleCode}` });
  } else {
    const result = await repository.updatePlatformRoleGrantStatus(tx, {
      status: 'revoked',
      revokedByUserId: actorUserId,
      userId: targetUserId,
      roleCode,
    });
    if (result.affectedRows !== 1) throw fail(409, 'PLATFORM_ROLE_NOT_ACTIVE', 'The account does not hold this platform role');
  }
  await repository.incrementUserTokenVersion(tx, targetUserId);
}

export async function lockRequest(tx, publicId, repository = defaultRepository) {
  return repository.lockPlatformRoleRequestByPublicId(tx, publicId);
}

/** Recorded decisions, read with a lock so that two approvals arriving together both count. */
async function readDecisions(tx, requestId, repository = defaultRepository) {
  return repository.readPlatformRoleRequestDecisionsForShare(tx, requestId);
}

/** An admin does not decide about the person who gave them their own admin role. */
async function appointedByTarget(tx, approverId, targetUserId, repository = defaultRepository) {
  const rows = await repository.findPlatformAdminGrantedBy(tx, approverId);
  return rows.some((row) => row.granted_by_user_id != null && String(row.granted_by_user_id) === String(targetUserId));
}

/**
 * Where a request stands right now, computed from what is in the database at this moment:
 * an approval stops counting when its author is no longer an active Platform Admin.
 */
export async function requestState(tx, request, repository = defaultRepository) {
  const admins = await activePlatformAdminIds(tx, repository);
  const targetId = String(request.target_user_id);
  const requesterId = String(request.requested_by_user_id);
  const eligible = [];
  for (const id of admins) {
    if (id !== targetId && id !== requesterId && !(await appointedByTarget(tx, id, targetId, repository))) eligible.push(id);
  }
  const decisions = await readDecisions(tx, request.id, repository);
  const recused = new Set(decisions.filter((row) => row.decision === 'recuse' && row.approverId != null).map((row) => String(row.approverId)));
  const canStillDecide = eligible.filter((id) => !recused.has(id));
  // Below three admins a further admin is provisioned by the server operator, and only the operator's
  // approval counts. In every other case a request that cannot collect its approvals is locked.
  const recovery = request.action === 'grant' && request.role_code === 'platform_admin' && admins.length < 3;
  const approvals = decisions.filter((row) => row.decision === 'approve'
    && (recovery ? row.approverId == null : row.approverId == null || canStillDecide.includes(String(row.approverId))));
  // Requests to pause a role could be made before; one still waiting can only be rejected or cancelled.
  const retired = !Object.hasOwn(APPROVALS_REQUIRED, request.action);
  const required = recovery || retired ? 1 : APPROVALS_REQUIRED[request.action];
  const blocked = retired || (!recovery && canStillDecide.length < required);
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

/** The person who asked learns the outcome, except about their own role, which has its own notice. */
async function notifyRequester(tx, request, { status, actorUserId }, notifier) {
  if (status === 'approved' && String(request.requested_by_user_id) === String(request.target_user_id)) return;
  await notifier.notify(tx, {
    event: 'PLATFORM_ROLE_REQUEST_DECIDED',
    to: request.requested_by_user_id,
    actorUserId,
    params: { roleCode: request.role_code, action: request.action, status },
  });
}

/** Records nothing itself: applies the change once the request has all the approvals it needs. */
export async function completeIfApproved(tx, request, { actorUserId, operatorRef = null }, repository = defaultRepository, notifier = defaultNotifier) {
  const state = await requestState(tx, request, repository);
  if (state.blocked) throw quorum();
  if (state.received < state.required) return { ...state, status: 'pending' };
  if (request.action === 'grant') {
    const target = await repository.findUserStatusAndVerificationForUpdate(tx, request.target_user_id);
    if (target?.status !== 'active' || !target?.email_verified_at) throw fail(409, 'STATE_CONFLICT', 'The account is no longer eligible');
  } else if (request.role_code === 'platform_admin' && !state.admins.some((id) => id !== String(request.target_user_id))) {
    throw fail(409, 'LAST_PLATFORM_ADMIN_PROTECTED', 'The last active Platform Admin keeps the role');
  }
  await applyPlatformRole(tx, {
    targetUserId: request.target_user_id,
    roleCode: request.role_code,
    action: request.action,
    actorUserId: actorUserId ?? request.requested_by_user_id,
  }, repository);
  await repository.updatePlatformRoleRequestStatus(tx, {
    requestId: request.id,
    status: 'approved',
    decidedByUserId: actorUserId,
    operatorRef,
    includeOperatorRef: true,
  });
  await notifier.notify(tx, {
    event: request.action === 'grant' ? 'PLATFORM_ROLE_GRANTED' : 'PLATFORM_ROLE_REVOKED',
    to: request.target_user_id,
    actorUserId,
    params: { roleCode: request.role_code },
  });
  await notifyRequester(tx, request, { status: 'approved', actorUserId }, notifier);
  return { ...state, status: 'approved' };
}

export function createPlatformGovernanceService({
  coordinator,
  verifyStepUp = verifyTransactionalPasswordStepUp,
  repository = createTrustGovernanceRepository(),
  notifier = defaultNotifier,
} = {}) {
  if (!coordinator || typeof coordinator.runAuthorizedTransaction !== 'function') {
    throw new Error('createPlatformGovernanceService requires the shared authz transaction coordinator');
  }

  function asAdmin(authContext, { isMutation, action, auditEvent = null, retrySafe = false }) {
    if (!authContext?.userId) throw fail(401, 'UNAUTHORIZED', 'Authentication required');
    return coordinator.runAuthorizedTransaction({
      loadContext: async (tx) => ({ user: await loadActor(tx, authContext.userId, {}, repository), orgScope: null }),
      lockAuthorizedResources: async ({ tx }) => ({ user: await loadActor(tx, authContext.userId, { lock: isMutation }, repository), orgScope: null }),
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

  async function createRequest({ authContext, targetUserPublicId, roleCode, action = 'grant', reason, evidenceRef, stepUpPassword, requestId }) {
    const role = String(roleCode ?? '').toLowerCase();
    if (!UUID_PATTERN.test(String(targetUserPublicId ?? '')) || !ROLES.has(role) || !Object.hasOwn(APPROVALS_REQUIRED, action)) throw invalid();
    // Removing the moderator role reduces power and stays a one-person action on its own route.
    if ((action === 'revoke' || action === 'resign') && role !== 'platform_admin') throw invalid();
    const cleanReason = cleanText(reason, 500);
    const evidence = typeof evidenceRef === 'string' && evidenceRef.trim() ? cleanText(evidenceRef, 200) : null;
    return asAdmin(authContext, {
      isMutation: true,
      // Two people asking at the same moment can block each other; nothing is committed, so trying again is safe.
      retrySafe: true,
      action: async ({ tx, liveContext }) => {
        await stepUp(tx, liveContext.user.id, stepUpPassword);
        const target = await repository.findUserByPublicIdForUpdate(tx, targetUserPublicId);
        if (!target) throw missing();
        const self = String(target.id) === String(liveContext.user.id);
        if (self !== (action === 'resign')) {
          if (self) throw fail(403, 'SELF_ELEVATION_FORBIDDEN', 'Nobody asks for or removes their own platform role. Use resignation to leave the role.');
          throw invalid();
        }
        const admins = await activePlatformAdminIds(tx, repository);
        if (action === 'grant') {
          if (target.status !== 'active' || !target.email_verified_at) throw missing();
          if (admins.length < 2 && role !== 'platform_admin') throw quorum();
          await assertEligibleForPlatformRole(tx, target.id, role, repository);
        } else {
          const held = await repository.findActivePlatformRoleGrantId(tx, target.id, role);
          if (held.length === 0) throw fail(409, 'PLATFORM_ROLE_NOT_ACTIVE', 'The account does not hold this platform role');
          if (role === 'platform_admin' && !admins.some((id) => id !== String(target.id))) {
            throw fail(409, 'LAST_PLATFORM_ADMIN_PROTECTED', 'The last active Platform Admin keeps the role');
          }
        }
        // Refused here rather than left waiting for an approval nobody can give.
        const outlook = await requestState(tx, { id: 0, target_user_id: target.id, requested_by_user_id: liveContext.user.id, role_code: role, action }, repository);
        if (outlook.blocked) throw quorum();
        await repository.cancelExpiredPendingPlatformRoleRequests(tx, { targetUserId: target.id, roleCode: role });
        const publicId = randomUUID();
        try {
          await repository.insertPlatformRoleRequest(tx, {
            publicId,
            targetUserId: target.id,
            roleCode: role,
            action,
            requestedByUserId: liveContext.user.id,
            reason: cleanReason,
            evidenceRef: evidence,
            ttlDays: REQUEST_TTL_DAYS,
          });
        } catch (error) {
          if (error?.code === 'ER_DUP_ENTRY' || error?.errno === 1062) throw fail(409, 'STATE_CONFLICT', 'A request for this account and role is already waiting');
          throw error;
        }
        await notifier.notify(tx, { event: 'PLATFORM_ROLE_DECISION_WAITING', to: outlook.eligible, actorUserId: liveContext.user.id });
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
        const request = await lockRequest(tx, requestPublicId, repository);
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
          await repository.updatePlatformRoleRequestStatus(tx, {
            requestId: request.id,
            status: 'cancelled',
            decidedByUserId: liveContext.user.id,
          });
          return reply({ status: 'cancelled' });
        }
        const before = await requestState(tx, request, repository);
        if (before.decisions.some((row) => String(row.approverId) === actorId)) throw fail(409, 'ALREADY_DECIDED', 'You have already given your decision on this request');
        if (!before.eligible.includes(actorId)) return recused('Another Platform Admin has to decide this request');
        if (before.recovery && decision === 'approve') throw fail(409, 'OPERATOR_APPROVAL_REQUIRED', 'The server operator has to approve this request');
        if (before.blocked && decision === 'approve') throw quorum();
        await repository.insertPlatformRoleRequestApproval(tx, {
          requestId: request.id,
          approverUserId: liveContext.user.id,
          decision,
        });
        if (decision === 'reject') {
          await repository.updatePlatformRoleRequestStatus(tx, {
            requestId: request.id,
            status: 'rejected',
            decidedByUserId: liveContext.user.id,
          });
          await notifyRequester(tx, request, { status: 'rejected', actorUserId: liveContext.user.id }, notifier);
          return reply({ status: 'rejected' });
        }
        if (decision === 'recuse') return reply({ status: 'pending' });
        const after = await completeIfApproved(tx, request, { actorUserId: liveContext.user.id }, repository, notifier);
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
      retrySafe: true,
      action: async ({ tx, liveContext }) => {
        await stepUp(tx, liveContext.user.id, stepUpPassword);
        const incident = await repository.lockSecurityIncidentByPublicId(tx, incidentPublicId);
        if (!incident) throw missing();
        const actorId = String(liveContext.user.id);
        if (String(incident.opened_by_user_id) === actorId || String(incident.user_id) === actorId) {
          return rejectAfterAuthorizedAudit(recusalRequired('Someone who was not part of this incident has to review it'), { outcome: 'denied', targetType: 'account_security_incident', targetRef: incidentPublicId, reasonText: 'Recused from an incident review.' });
        }
        if (incident.reviewed_at) throw fail(409, 'STATE_CONFLICT', 'This incident has already been reviewed');
        await repository.markSecurityIncidentReviewed(tx, {
          incidentId: incident.id,
          reviewedByUserId: liveContext.user.id,
          reviewNote,
        });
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
        const counts = await repository.countActiveVerifiedPlatformRoleHolders(tx);
        const total = (role) => Number(counts.find((row) => row.role_code === role)?.total ?? 0);
        // Counts only: a Platform Admin learns that reports are waiting, never what they say.
        const reports = await repository.getEscalatedReportCounts(tx, {
          overdueHighHours: policyParameters.reportOverdueHighHours,
          overdueNormalHours: policyParameters.reportOverdueNormalHours,
        });
        const rows = await repository.listPendingPlatformRoleRequests(tx);
        const me = String(liveContext.user.id);
        const requests = [];
        for (const row of rows) {
          const state = await requestState(tx, row, repository);
          const approvals = await repository.listPlatformRoleRequestApprovals(tx, row.id);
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
        const incidents = await repository.listUnreviewedSecurityIncidents(tx);
        const activeAdmins = await repository.listActivePlatformAdminIds(tx);
        const closures = await repository.listPendingClosureRequests(tx);
        return {
          activeAdmins: total('platform_admin'),
          activeModerators: total('platform_moderator'),
          escalatedReportsWaiting: Number(reports?.escalated ?? 0),
          escalatedReportsHigh: Number(reports?.high ?? 0),
          escalatedReportsUnclaimed: Number(reports?.unclaimed ?? 0),
          escalatedReportsOverdue: Number(reports?.overdue ?? 0),
          requests,
          closureRequests: closures.map(({ target_user_id: target, requested_by_user_id: asker, ...item }) => ({
            ...item,
            mine: String(asker) === me,
            canDecide: String(asker) !== me && String(target) !== me,
            requesterLeft: !activeAdmins.includes(String(asker)),
          })),
          incidents: incidents.map(({ user_id: subject, opened_by_user_id: opener, ...item }) => ({ ...item, canReview: String(subject) !== me && String(opener) !== me })),
        };
      },
    });
  }

  return Object.freeze({ createRequest, decideRequest, reviewIncident, overview });
}
