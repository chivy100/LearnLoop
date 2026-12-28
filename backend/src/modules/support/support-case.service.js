import { parseListQuery } from '../../shared/list-query.js';
import { AppError } from '../../shared/errors/app-error.js';
import { normalizeTokenVersionDecimal } from '../identity/jwt.service.js';
import { createSupportRepository } from './support.repository.js';
import { createNotificationWriter } from '../notifications/notification.writer.js';

const HANDLER_ROLES = ['instructor', 'mentor', 'org_admin'];
// Instructor and Mentor may be held together; the history then names both.
const handlerRoleLabel = (roles) => (roles.includes('org_admin') ? 'org_admin' : HANDLER_ROLES.filter((role) => roles.includes(role)).join('+'));
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const ASSIGNABLE_STATUSES = ['received', 'classified', 'assigned', 'in_progress'];
const TRANSITIONS = Object.freeze({
  // 'classified' is no longer set; cases left in it by earlier versions can still be taken.
  received: ['assigned', 'rejected'],
  classified: ['assigned', 'rejected'],
  assigned: ['in_progress', 'rejected', 'closed'],
  in_progress: ['rejected', 'closed'],
  responded: ['closed'],
  verified: [], rejected: [], closed: [],
});

function fail(statusCode, code, message) { return new AppError({ statusCode, code, message }); }
function notFound() { return fail(404, 'RESOURCE_NOT_FOUND', 'Support case not found'); }
function invalid(message) { return fail(422, 'VALIDATION_ERROR', message); }
function safeText(value, field, max = 500) {
  if (typeof value !== 'string' || value.trim().length === 0 || [...value.trim()].length > max) throw invalid(`${field} is required and must be ${max} characters or fewer`);
  return value.trim();
}
function safeBody(value, field) {
  if (typeof value !== 'string' || value.trim().length === 0 || Buffer.byteLength(value, 'utf8') > 65_535) throw invalid(`${field} is required and must fit the supported text size`);
  return value;
}

// A note is optional; when written it is for staff only.
function optionalNote(value, field) {
  return value === undefined || value === null || (typeof value === 'string' && value.trim() === '') ? null : safeText(value, field);
}
const IDENTITY_REASON_MIN = 20;

const QUEUE_LIST = Object.freeze({ search: ['caseRef', 'topic', 'body'], sorts: { createdAt: 'createdAt', topic: 'topic', status: 'status' }, filters: { status: 'status' }, defaultSort: 'createdAt', defaultOrder: 'desc', tiebreak: 'id', ownsPaging: false });
const SENDER_LIST = Object.freeze({ search: ['caseRef', 'topic', 'body'], sorts: { submittedAt: 'submittedAt', topic: 'topic', status: 'status' }, filters: { status: 'status' }, defaultSort: 'submittedAt', defaultOrder: 'desc', tiebreak: 'id' });

export function createSupportCaseService({
  coordinator,
  makeUuid,
  senderRef = null,
  repository = createSupportRepository(),
  notifier = createNotificationWriter(),
} = {}) {
  if (!coordinator?.runAuthorizedTransaction) throw new Error('createSupportCaseService requires the shared authorization coordinator');
  if (!repository || typeof repository.listHandlerCases !== 'function') throw new Error('createSupportCaseService requires a repository');

  async function loadOrgContext(tx, auth, orgPublicId) {
    const org = await repository.findOrganizationByPublicId(tx, orgPublicId);
    const user = await repository.findUserById(tx, auth.userId);
    if (!org) return { user: user ? { ...user, tokenVersion: normalizeTokenVersionDecimal(user.token_version) } : null, orgScope: { requestedOrgId: null, organization: null, membership: null, organizationPublicId: orgPublicId } };
    const membership = user ? await repository.findOrgMembership(tx, org.id, auth.userId) : null;
    const roles = membership ? await repository.findActiveOrgRoles(tx, membership.id) : [];
    return {
      user: user ? { ...user, tokenVersion: normalizeTokenVersionDecimal(user.token_version) } : null,
      orgScope: {
        requestedOrgId: org.id,
        organization: { id: org.id, status: org.status },
        membership: membership ? { organizationId: membership.organization_id, userId: membership.user_id, status: membership.status, permissionVersion: normalizeTokenVersionDecimal(membership.permission_version), roles } : null,
        organizationPublicId: orgPublicId,
      },
    };
  }

  async function lockOrgContext(tx, auth, orgPublicId, initial) {
    const orgId = initial.orgScope?.requestedOrgId;
    const org = await repository.findOrganizationByIdAndPublicIdForShare(tx, orgId, orgPublicId);
    if (!org) return { user: null, orgScope: { requestedOrgId: null, organization: null, membership: null, organizationPublicId: orgPublicId } };
    const user = await repository.findUserById(tx, auth.userId, { lock: true, limit: false });
    const membership = user ? await repository.findOrgMembership(tx, org.id, auth.userId, { lock: true, limit: false }) : null;
    const roles = membership ? await repository.findActiveOrgRoles(tx, membership.id, { lock: true }) : [];
    return {
      user: user ? { ...user, tokenVersion: normalizeTokenVersionDecimal(user.token_version) } : null,
      orgScope: {
        requestedOrgId: org.id, organization: { id: org.id, status: org.status },
        membership: membership ? { organizationId: membership.organization_id, userId: membership.user_id, status: membership.status, permissionVersion: normalizeTokenVersionDecimal(membership.permission_version), roles } : null,
        organizationPublicId: orgPublicId,
      },
    };
  }

  function authorizeHandler(auth, orgPublicId, action, resolveCase = null, lockCase = null) {
    return {
      loadContext: (tx) => loadOrgContext(tx, auth, orgPublicId),
      resolveAuthorizedResources: resolveCase,
      lockAuthorizedResources: lockCase || (({ tx, liveContext }) => lockOrgContext(tx, auth, orgPublicId, liveContext)),
      authzCriteria: { expectedTokenVersion: auth.tokenVersion, requiredOrgRoles: HANDLER_ROLES, isMutation: action !== 'read' },
    };
  }

  async function assertNotOwnCase(tx, caseId, userId) {
    if (!senderRef) return;
    if (await repository.hasOwnCaseSenderRef(tx, { caseId, senderRef: senderRef(userId) })) {
      throw fail(403, 'RECUSAL_REQUIRED', 'You cannot handle feedback that you sent yourself');
    }
  }

  return Object.freeze({
    async list({ authContext: auth, organizationPublicId, requestId, cursor = null, limit = 25, query = undefined }) {
      const list = parseListQuery(query, QUEUE_LIST);
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw invalid('Page size must be from 1 to 100');
      return coordinator.runAuthorizedTransaction({
        ...authorizeHandler(auth, organizationPublicId, 'read'),
        action: async ({ tx, liveContext }) => {
          const roles = liveContext.orgScope.membership.roles;
          const isAdmin = roles.includes('org_admin');
          let cursorRow = null;
          if (cursor !== null) {
            cursorRow = await repository.findCaseCursor(tx, { caseRef: cursor, organizationId: liveContext.orgScope.requestedOrgId });
            if (!cursorRow) throw invalid('Queue cursor is invalid for this organization');
          }
          const toCase = ({ caseRef, status, topic, body, displayPeriodBucket, withdrawn, reopened, assignedHandlerPublicId, assignedHandlerDisplayName }) => ({
            caseRef,
            status,
            topic,
            body,
            displayPeriodBucket,
            withdrawn: Boolean(Number(withdrawn ?? 0)),
            reopened: Boolean(Number(reopened ?? 0)),
            ...(isAdmin ? {
              assignedHandlerPublicId: assignedHandlerPublicId ?? null,
              assignedHandlerDisplayName: assignedHandlerDisplayName ?? null,
            } : {}),
          });
          const { rows, pagination } = await repository.listHandlerCases(tx, {
            organizationId: liveContext.orgScope.requestedOrgId,
            cursorRow,
            isAdmin,
            userId: auth.userId,
            list,
            limit,
          });
          if (list) {
            return { statusCode: 200, data: rows.map(toCase), pagination };
          }
          const hasMore = rows.length > limit;
          const page = rows.slice(0, limit).map(toCase);
          return { statusCode: 200, data: page, pagination: { nextCursor: hasMore ? page.at(-1)?.caseRef ?? null : null, hasMore, limit } };
        },
        auditEvent: { requestId: requestId ?? null, actionCode: 'SUPPORT_CASE_QUEUE_VIEW', targetType: 'organization', targetRef: organizationPublicId, outcome: 'success', metadata: { view: 'handler_queue' } },
      });
    },
    async detail({ authContext: auth, organizationPublicId, caseRef, requestId }) {
      return coordinator.runAuthorizedTransaction({
        ...authorizeHandler(auth, organizationPublicId, 'read'),
        action: async ({ tx, liveContext }) => {
          const item = await repository.findHandlerCaseDetail(tx, { caseRef, organizationId: liveContext.orgScope.requestedOrgId });
          if (!item) throw notFound();
          const roles = liveContext.orgScope.membership.roles;
          if (!roles.includes('org_admin') && (item.assignedHandlerUserId !== null
            ? String(item.assignedHandlerUserId) !== String(auth.userId)
            : String(item.targetRecipientUserId) !== String(auth.userId))) throw notFound();
          // Someone who sent this feedback and also works here reads it as its sender does: no staff notes,
          // and no sign that anyone has asked who wrote it.
          const ownCase = Boolean(senderRef) && await repository.hasOwnCaseSenderRef(tx, { caseId: item.id, senderRef: senderRef(auth.userId) });
          const history = (await repository.listCaseHistoryForHandler(tx, item.id))
            .map(({ internalNote, ...entry }) => (ownCase || !internalNote ? entry : { ...entry, internalNote }));
          const responses = await repository.listCaseResponsesForHandler(tx, item.id);
          const identityRequest = ownCase ? null : await repository.findLatestIdentityRequest(tx, item.id);
          const { id, assignedHandlerUserId, targetRecipientUserId, withdrawn, reopened, ...safeItem } = item;
          return {
            statusCode: 200,
            data: {
              ...safeItem,
              withdrawn: Boolean(Number(withdrawn ?? 0)),
              reopened: Boolean(Number(reopened ?? 0)),
              identityRequest,
              ...(roles.includes('org_admin') ? {
                assignedHandlerPublicId: item.assignedHandlerPublicId ?? null,
                assignedHandlerDisplayName: item.assignedHandlerDisplayName ?? null,
              } : {}),
              history,
              responses,
            },
          };
        },
        auditEvent: { requestId: requestId ?? null, actionCode: 'SUPPORT_CASE_DETAIL_VIEW', targetType: 'support_case', targetRef: caseRef, outcome: 'success', metadata: { view: 'case_detail' } },
      });
    },
    async assignHandler({ authContext: auth, organizationPublicId, caseRef, assigneePublicId, reason, requestId }) {
      const cleanAssigneePublicId = typeof assigneePublicId === 'string' ? assigneePublicId.trim() : '';
      if (!UUID_REGEX.test(cleanAssigneePublicId)) throw invalid('Target handler identifier must be a valid UUID');
      const normalizedReason = safeText(reason, 'Reason');
      return coordinator.runAuthorizedTransaction({
        loadContext: (tx) => loadOrgContext(tx, auth, organizationPublicId),
        resolveAuthorizedResources: async ({ tx, liveContext }) => {
          const caseId = await repository.findCaseIdByRefAndOrg(tx, { caseRef, organizationId: liveContext.orgScope.requestedOrgId });
          return { caseId };
        },
        lockAuthorizedResources: async ({ tx, liveContext, authorizedResources }) => {
          const fresh = await lockOrgContext(tx, auth, organizationPublicId, liveContext);
          if (!authorizedResources?.caseId || !fresh.orgScope?.requestedOrgId) return { ...fresh, supportCase: null, targetHandler: null, targetHandlerRoles: [], previousHandler: null };
          const targetUser = await repository.findUserByPublicIdForShare(tx, cleanAssigneePublicId);
          const targetMembership = targetUser
            ? await repository.findOrgMembership(tx, fresh.orgScope.requestedOrgId, targetUser.id, { lock: true, limit: false })
            : null;
          const targetHandlerRoles = targetMembership && targetMembership.status === 'active'
            ? await repository.findActiveOrgRoles(tx, targetMembership.id, { lock: true })
            : [];
          const supportCase = await repository.lockHandlerCaseForUpdate(tx, {
            caseId: authorizedResources.caseId,
            organizationId: fresh.orgScope.requestedOrgId,
          });
          const previousHandler = supportCase?.assigned_handler_user_id != null
            ? await repository.findUserPublicIdById(tx, supportCase.assigned_handler_user_id)
            : null;
          return { ...fresh, supportCase, targetHandler: targetUser, targetMembership, targetHandlerRoles, previousHandler };
        },
        authzCriteria: { expectedTokenVersion: auth.tokenVersion, requiredOrgRoles: ['org_admin'], isMutation: true },
        action: async ({ tx, liveContext }) => {
          const item = liveContext.supportCase;
          if (!item) throw notFound();
          if (!ASSIGNABLE_STATUSES.includes(item.status)) {
            throw fail(409, 'INVALID_STATE_TRANSITION', 'The case cannot be reassigned in its current status');
          }
          const target = liveContext.targetHandler;
          const membership = liveContext.targetMembership;
          const roles = liveContext.targetHandlerRoles || [];
          const eligible = Boolean(
            target
            && target.status === 'active'
            && target.email_verified_at !== null
            && target.email_verified_at !== undefined
            && membership
            && membership.status === 'active'
            && roles.some((role) => HANDLER_ROLES.includes(role)),
          );
          if (!eligible) {
            throw fail(422, 'INVALID_REFERENCE', 'Selected handler is not an active eligible member of this organization');
          }
          // The sender may be chosen here on purpose: refusing one otherwise eligible person would tell the
          // admin who wrote the feedback. The sender is stopped when they try to act on the case.
          if (item.assigned_handler_user_id !== null && String(item.assigned_handler_user_id) === String(target.id)) {
            throw fail(409, 'INVALID_STATE_TRANSITION', 'This handler is already assigned to the case');
          }
          const previousStatus = item.status;
          const nextStatus = item.status === 'in_progress' ? 'in_progress' : 'assigned';
          const previousHandlerPublicId = liveContext.previousHandler?.public_id ?? null;
          await repository.updateCaseStatusAndAssignee(tx, {
            caseId: item.id,
            status: nextStatus,
            assignedHandlerUserId: target.id,
          });
          await repository.insertCaseStatusHistory(tx, {
            supportCaseId: item.id,
            fromStatus: previousStatus,
            toStatus: nextStatus,
            changedByUserId: auth.userId,
            actorRoleLabel: 'org_admin',
            internalNote: normalizedReason,
          });
          const notice = { actorUserId: auth.userId, organizationId: liveContext.orgScope.requestedOrgId };
          await notifier.notify(tx, { ...notice, event: 'SUPPORT_CASE_ASSIGNED', to: target.id, subjectRef: caseRef, params: { caseRef } });
          await notifier.notify(tx, { ...notice, event: 'SUPPORT_CASE_REASSIGNED', to: item.assigned_handler_user_id });
          return {
            statusCode: 200,
            data: {
              caseRef,
              status: nextStatus,
              assignedHandlerPublicId: target.public_id,
              assignedHandlerDisplayName: target.display_name,
              previousHandlerPublicId,
              reassigned: previousHandlerPublicId !== null,
            },
            auditOverrides: {
              targetType: 'support_case',
              targetRef: caseRef,
              outcome: 'success',
              reasonText: null,
              metadata: {
                fromStatus: previousStatus,
                toStatus: nextStatus,
                previousHandlerPublicId,
                newHandlerPublicId: target.public_id,
                reassigned: previousHandlerPublicId !== null,
              },
            },
          };
        },
        auditEvent: {
          requestId: requestId ?? null,
          actionCode: 'SUPPORT_CASE_REASSIGNED',
          targetType: 'support_case',
          targetRef: caseRef,
          outcome: 'success',
          metadata: { transition: 'reassign' },
        },
        retrySafe: true,
      });
    },
    async transition({ authContext: auth, organizationPublicId, caseRef, nextStatus, reason, internalNote, requestId }) {
      if (!['assigned', 'in_progress', 'rejected', 'closed'].includes(nextStatus)) throw invalid('Unsupported handler transition');
      const ending = ['rejected', 'closed'].includes(nextStatus);
      // Ending a case always tells the sender why.
      const messageToSender = ending ? safeText(reason, 'Message to the sender') : null;
      const note = ending ? optionalNote(internalNote, 'Internal note') : null;
      return coordinator.runAuthorizedTransaction({
        ...authorizeHandler(auth, organizationPublicId, 'write', async ({ tx, liveContext }) => {
          const caseId = await repository.findCaseIdByRefAndOrg(tx, { caseRef, organizationId: liveContext.orgScope.requestedOrgId });
          return { caseId };
        }, async ({ tx, liveContext, authorizedResources }) => {
          const fresh = await lockOrgContext(tx, auth, organizationPublicId, liveContext);
          if (!authorizedResources?.caseId) return { ...fresh, supportCase: null };
          const supportCase = await repository.lockHandlerCaseWithRecipientForUpdate(tx, { caseId: authorizedResources.caseId, organizationId: fresh.orgScope.requestedOrgId });
          return { ...fresh, supportCase };
        }),
        action: async ({ tx, liveContext }) => {
          const item = liveContext.supportCase;
          if (!item) throw notFound();
          const roles = liveContext.orgScope.membership.roles;
          if (!roles.includes('org_admin') && (item.assigned_handler_user_id !== null
            ? String(item.assigned_handler_user_id) !== String(auth.userId)
            : String(item.target_recipient_user_id) !== String(auth.userId))) throw notFound();
          await assertNotOwnCase(tx, item.id, auth.userId);
          if (!TRANSITIONS[item.status]?.includes(nextStatus)) throw fail(409, 'INVALID_STATE_TRANSITION', 'The case cannot move to the requested status');
          let assignedId = item.assigned_handler_user_id;
          if (nextStatus === 'assigned') assignedId = auth.userId;
          if (nextStatus === 'in_progress' && !roles.includes('org_admin') && String(assignedId) !== String(auth.userId)) throw fail(403, 'FORBIDDEN', 'Only the assigned handler can work on this case');
          await repository.updateCaseStatusAndAssignee(tx, { caseId: item.id, status: nextStatus, assignedHandlerUserId: assignedId });
          await repository.insertCaseStatusHistory(tx, {
            supportCaseId: item.id,
            fromStatus: item.status,
            toStatus: nextStatus,
            changedByUserId: auth.userId,
            actorRoleLabel: handlerRoleLabel(roles),
            reasonText: messageToSender,
            internalNote: note,
          });
          if (ending) {
            await notifier.notify(tx, { event: 'SUPPORT_CASE_CLOSED', to: item.assigned_handler_user_id, actorUserId: auth.userId, organizationId: liveContext.orgScope.requestedOrgId, params: { caseRef } });
          }
          return { statusCode: 200, data: { caseRef, status: nextStatus }, auditOverrides: { targetType: 'support_case', targetRef: caseRef, outcome: 'success', reasonText: null, metadata: { transition: nextStatus } } };
        },
        auditEvent: { requestId: requestId ?? null, actionCode: 'SUPPORT_CASE_TRANSITION', targetType: 'support_case', targetRef: caseRef, outcome: 'success', metadata: { transition: nextStatus } },
        retrySafe: true,
      });
    },
    async respond({ authContext: auth, organizationPublicId, caseRef, body, internalNote, requestId }) {
      const text = safeBody(body, 'Response');
      const note = optionalNote(internalNote, 'Internal note');
      return coordinator.runAuthorizedTransaction({
        ...authorizeHandler(auth, organizationPublicId, 'write', async ({ tx, liveContext }) => {
          const caseId = await repository.findCaseIdByRefAndOrg(tx, { caseRef, organizationId: liveContext.orgScope.requestedOrgId });
          return { caseId };
        }, async ({ tx, liveContext, authorizedResources }) => {
          const fresh = await lockOrgContext(tx, auth, organizationPublicId, liveContext);
          if (!authorizedResources?.caseId) return { ...fresh, supportCase: null };
          const supportCase = await repository.lockHandlerCaseForUpdate(tx, { caseId: authorizedResources.caseId, organizationId: fresh.orgScope.requestedOrgId });
          return { ...fresh, supportCase };
        }),
        action: async ({ tx, liveContext }) => {
          const item = liveContext.supportCase;
          if (!item) throw notFound();
          const roles = liveContext.orgScope.membership.roles;
          if (!roles.includes('org_admin') && String(item.assigned_handler_user_id) !== String(auth.userId)) throw fail(403, 'FORBIDDEN', 'Only the assigned handler can respond');
          await assertNotOwnCase(tx, item.id, auth.userId);
          if (!['in_progress', 'responded'].includes(item.status)) throw fail(409, 'INVALID_STATE_TRANSITION', 'A case must be in progress before responding');
          await repository.insertHandlerCaseResponse(tx, { supportCaseId: item.id, responderUserId: auth.userId, body: text });
          await repository.markCaseResponded(tx, { caseId: item.id });
          await repository.insertCaseStatusHistory(tx, {
            supportCaseId: item.id,
            fromStatus: item.status,
            toStatus: 'responded',
            changedByUserId: auth.userId,
            actorRoleLabel: handlerRoleLabel(roles),
            internalNote: note,
          });
          return { statusCode: 201, data: { caseRef, status: 'responded' }, auditOverrides: { targetType: 'support_case', targetRef: caseRef, outcome: 'success', reasonText: null, metadata: { transition: 'responded' } } };
        },
        auditEvent: { requestId: requestId ?? null, actionCode: 'SUPPORT_CASE_RESPONDED', targetType: 'support_case', targetRef: caseRef, outcome: 'success', metadata: { transition: 'responded' } },
        retrySafe: true,
      });
    },
    /** Asks a Platform Admin to find out who sent this feedback. Nothing is revealed by asking. */
    async requestIdentity({ authContext: auth, organizationPublicId, caseRef, reason, requestId }) {
      const text = safeText(reason, 'Reason');
      if ([...text].length < IDENTITY_REASON_MIN) throw invalid(`Reason must be at least ${IDENTITY_REASON_MIN} characters`);
      return coordinator.runAuthorizedTransaction({
        ...authorizeHandler(auth, organizationPublicId, 'write', async ({ tx, liveContext }) => {
          const caseId = await repository.findCaseIdByRefAndOrg(tx, { caseRef, organizationId: liveContext.orgScope.requestedOrgId });
          return { caseId };
        }, async ({ tx, liveContext, authorizedResources }) => {
          const fresh = await lockOrgContext(tx, auth, organizationPublicId, liveContext);
          if (!authorizedResources?.caseId) return { ...fresh, supportCase: null };
          const supportCase = await repository.lockHandlerCaseWithRecipientForUpdate(tx, { caseId: authorizedResources.caseId, organizationId: fresh.orgScope.requestedOrgId });
          return { ...fresh, supportCase };
        }),
        action: async ({ tx, liveContext }) => {
          const item = liveContext.supportCase;
          if (!item) throw notFound();
          const roles = liveContext.orgScope.membership.roles;
          if (!roles.includes('org_admin') && (item.assigned_handler_user_id !== null
            ? String(item.assigned_handler_user_id) !== String(auth.userId)
            : String(item.target_recipient_user_id) !== String(auth.userId))) throw notFound();
          await assertNotOwnCase(tx, item.id, auth.userId);
          const latest = await repository.findLatestIdentityRequest(tx, item.id);
          if (latest?.status === 'pending') throw fail(409, 'STATE_CONFLICT', 'A request for this case is already waiting');
          await repository.insertIdentityRequest(tx, {
            supportCaseId: item.id,
            organizationId: liveContext.orgScope.requestedOrgId,
            requestedByUserId: auth.userId,
            reasonText: text,
          });
          await notifier.notify(tx, { event: 'SUPPORT_IDENTITY_REQUEST_WAITING', to: await repository.listPlatformAdminIds(tx), actorUserId: auth.userId });
          return { statusCode: 201, data: { caseRef, status: 'pending' }, auditOverrides: { targetType: 'support_case', targetRef: caseRef, outcome: 'success', reasonText: null, metadata: {} } };
        },
        auditEvent: { requestId: requestId ?? null, actionCode: 'SUPPORT_IDENTITY_ACCESS_REQUESTED', targetType: 'support_case', targetRef: caseRef, outcome: 'success', metadata: {} },
        retrySafe: false,
      });
    },
  });
}

export function createSenderFeedbackCaseService({
  coordinator,
  senderRef,
  repository = createSupportRepository(),
} = {}) {
  if (!coordinator?.runAuthorizedTransaction) throw new Error('createSenderFeedbackCaseService requires the shared authorization coordinator');
  if (typeof senderRef !== 'function') throw new Error('createSenderFeedbackCaseService requires senderRef');
  if (!repository || typeof repository.listSenderCases !== 'function') throw new Error('createSenderFeedbackCaseService requires a repository');

  return Object.freeze({
    async list({ authContext: auth, requestId, query = undefined }) {
      const list = parseListQuery(query, SENDER_LIST);
      return coordinator.runAuthorizedTransaction({
        loadContext: async (tx) => {
          const user = await repository.findUserById(tx, auth.userId);
          return { user: user ? { id: user.id, status: user.status, tokenVersion: normalizeTokenVersionDecimal(user.token_version) } : null };
        },
        authzCriteria: { expectedTokenVersion: auth.tokenVersion, isMutation: false },
        action: async ({ tx }) => {
          const ref = senderRef(auth.userId);
          const { rows, pagination } = await repository.listSenderCases(tx, { senderRef: ref, list });
          const items = [];
          for (const row of rows) {
            const history = await repository.listCaseHistoryForSender(tx, row.id);
            const responses = await repository.listCaseResponsesForSender(tx, row.id);
            const { id, isAssigned, withdrawn, hasUpdate, ...safeRow } = row;
            items.push({ ...safeRow, hasUpdate: Boolean(Number(hasUpdate ?? 0)), ...(isAssigned !== undefined ? { isAssigned: Boolean(Number(isAssigned)) } : {}), withdrawn: Boolean(Number(withdrawn ?? 0)), history, responses });
          }
          return { statusCode: 200, data: items, pagination: pagination ?? undefined };
        },
        auditEvent: { requestId: requestId ?? null, actionCode: 'SUPPORT_SENDER_CASES_VIEW', anonymousActor: true, targetType: 'user', targetRef: null, outcome: 'success', metadata: { view: 'sender_cases' } },
      });
    },
    /** The classes this person learns in, to choose from before sending a check-in or feedback. */
    async listCohorts({ authContext: auth }) {
      return coordinator.runAuthorizedTransaction({
        loadContext: async (tx) => {
          const user = await repository.findUserById(tx, auth.userId);
          return { user: user ? { id: user.id, status: user.status, tokenVersion: normalizeTokenVersionDecimal(user.token_version) } : null };
        },
        authzCriteria: { expectedTokenVersion: auth.tokenVersion, isMutation: false },
        action: async ({ tx }) => ({ statusCode: 200, data: await repository.listLearningCohorts(tx, { userId: auth.userId }) }),
        auditEvent: null,
      });
    },
    /** The sender has opened these cases, so they stop counting as new. Not audited: it says nothing about the case. */
    async markSeen({ authContext: auth, caseRefs }) {
      return coordinator.runAuthorizedTransaction({
        loadContext: async (tx) => {
          const user = await repository.findUserById(tx, auth.userId);
          return { user: user ? { id: user.id, status: user.status, tokenVersion: normalizeTokenVersionDecimal(user.token_version) } : null };
        },
        authzCriteria: { expectedTokenVersion: auth.tokenVersion, isMutation: true },
        action: async ({ tx }) => {
          await repository.markSenderCasesSeen(tx, { senderRef: senderRef(auth.userId), caseRefs });
          return { statusCode: 200, data: { seen: true } };
        },
        auditEvent: null,
        retrySafe: true,
      });
    },

    async verifyOrClose({ authContext: auth, caseRef, action, rating, reason, message, requestId }) {
      if (!['verify', 'close', 'reopen'].includes(action)) throw invalid('Action must be verify, close or reopen');
      if (action === 'verify' && (!Number.isInteger(rating) || rating < 1 || rating > 5)) throw invalid('Rating must be an integer from 1 to 5');
      const normalizedReason = action === 'close' ? safeText(reason, 'Reason') : null;
      const followUp = action === 'reopen' ? safeBody(message, 'Message') : null;
      return coordinator.runAuthorizedTransaction({
        loadContext: async (tx) => {
          const user = await repository.findUserById(tx, auth.userId, { lock: true, limit: true });
          return { user: user ? { id: user.id, status: user.status, tokenVersion: normalizeTokenVersionDecimal(user.token_version) } : null };
        },
        resolveAuthorizedResources: async ({ tx }) => {
          const found = await repository.findSenderCaseByRef(tx, { caseRef, senderRef: senderRef(auth.userId) });
          return { caseId: found?.id ?? null, feedbackId: found?.feedbackId ?? null };
        },
        lockAuthorizedResources: async ({ tx, liveContext, authorizedResources }) => {
          const row = await repository.findUserById(tx, auth.userId, { lock: true, limit: true });
          const user = row ? { id: row.id, status: row.status, tokenVersion: normalizeTokenVersionDecimal(row.token_version) } : liveContext.user;
          if (!authorizedResources?.caseId) return { user, supportCase: null };
          const linkage = await repository.lockSenderRefForShare(tx, { feedbackId: authorizedResources.feedbackId, senderRef: senderRef(auth.userId) });
          if (!linkage) return { user, supportCase: null };
          const supportCase = await repository.lockSenderCaseForUpdate(tx, { caseId: authorizedResources.caseId, feedbackId: authorizedResources.feedbackId });
          return { user, supportCase };
        },
        authzCriteria: { expectedTokenVersion: auth.tokenVersion, isMutation: true },
        action: async ({ tx, liveContext }) => {
          const item = liveContext.supportCase;
          if (!item) throw fail(404, 'RESOURCE_NOT_FOUND', 'Feedback case not found');
          const targetStatus = { verify: 'verified', close: 'closed', reopen: 'in_progress' }[action];
          if (action === 'reopen' && item.status !== 'responded') throw fail(409, 'INVALID_STATE_TRANSITION', 'Only an answered case can be continued by its sender');
          if (action === 'verify' && item.status !== 'responded') throw fail(409, 'INVALID_STATE_TRANSITION', 'Only a responded case can be verified by its sender');
          if (action === 'close') {
            const isEarlyWithdrawal = ['received', 'classified'].includes(item.status);
            const isPostAssignmentClose = ['assigned', 'in_progress', 'responded'].includes(item.status);
            if (!isEarlyWithdrawal && !isPostAssignmentClose) {
              throw fail(409, 'INVALID_STATE_TRANSITION', 'This case cannot be closed by its sender in the current state');
            }
            if (isEarlyWithdrawal && item.assigned_handler_user_id !== null && item.assigned_handler_user_id !== undefined) {
              throw fail(409, 'INVALID_STATE_TRANSITION', 'This case has already been assigned and cannot be withdrawn as unassigned');
            }
          }
          await repository.updateCaseBySender(tx, { caseId: item.id, status: targetStatus, senderRating: action === 'verify' ? rating : null });
          await repository.insertSenderCaseStatusHistory(tx, { supportCaseId: item.id, fromStatus: item.status, toStatus: targetStatus, reasonText: normalizedReason });
          if (followUp !== null) await repository.insertSenderCaseResponse(tx, { supportCaseId: item.id, body: followUp });
          return {
            statusCode: 200,
            data: { caseRef, status: targetStatus, ...(action === 'verify' ? { rating } : {}) },
            auditOverrides: {
              targetType: 'support_case',
              targetRef: caseRef,
              outcome: 'success',
              reasonText: null,
              metadata: {
                transition: action,
                fromStatus: item.status,
                toStatus: targetStatus,
                ...(action === 'close' ? { withdrawnBeforeAssignment: ['received', 'classified'].includes(item.status) } : {}),
              },
            },
          };
        },
        auditEvent: { requestId: requestId ?? null, actionCode: { verify: 'SUPPORT_CASE_VERIFIED', close: 'SUPPORT_CASE_CLOSED_BY_SENDER', reopen: 'SUPPORT_CASE_REOPENED_BY_SENDER' }[action], anonymousActor: true, targetType: 'support_case', targetRef: caseRef, outcome: 'success', metadata: { transition: action } },
        retrySafe: true,
      });
    },
  });
}
