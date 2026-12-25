import { parseListQuery, runListQuery } from '../../shared/list-query.js';
import { AppError } from '../../http/error-envelope.js';
import { normalizeTokenVersionDecimal } from '../identity/jwt.service.js';

const HANDLER_ROLES = ['instructor', 'mentor', 'org_admin'];
const TRANSITIONS = Object.freeze({
  received: ['classified', 'assigned', 'rejected'],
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

async function loadOrgContext(tx, auth, orgPublicId) {
  const [orgs] = await tx.execute('SELECT id, public_id, status FROM organizations WHERE public_id = ? LIMIT 1', [orgPublicId]);
  const org = orgs[0] ?? null;
  const [users] = await tx.execute('SELECT id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ? LIMIT 1', [auth.userId]);
  const user = users[0] ?? null;
  if (!org) return { user: user ? { ...user, tokenVersion: normalizeTokenVersionDecimal(user.token_version) } : null, orgScope: { requestedOrgId: null, organization: null, membership: null, organizationPublicId: orgPublicId } };
  const [memberships] = user ? await tx.execute(`SELECT id, organization_id, user_id, status, CAST(permission_version AS CHAR) AS permission_version
    FROM org_memberships WHERE organization_id = ? AND user_id = ? LIMIT 1`, [org.id, auth.userId]) : [[]];
  const membership = memberships[0] ?? null;
  const [roleRows] = membership ? await tx.execute("SELECT role_code FROM membership_roles WHERE org_membership_id = ? AND status = 'active' ORDER BY role_code ASC", [membership.id]) : [[]];
  return {
    user: user ? { ...user, tokenVersion: normalizeTokenVersionDecimal(user.token_version) } : null,
    orgScope: {
      requestedOrgId: org.id,
      organization: { id: org.id, status: org.status },
      membership: membership ? { organizationId: membership.organization_id, userId: membership.user_id, status: membership.status, permissionVersion: normalizeTokenVersionDecimal(membership.permission_version), roles: roleRows.map((row) => row.role_code) } : null,
      organizationPublicId: orgPublicId,
    },
  };
}

async function lockOrgContext(tx, auth, orgPublicId, initial) {
  const orgId = initial.orgScope?.requestedOrgId;
  const [orgs] = await tx.execute('SELECT id, public_id, status FROM organizations WHERE id = ? AND public_id = ? FOR SHARE', [orgId, orgPublicId]);
  const org = orgs[0] ?? null;
  if (!org) return { user: null, orgScope: { requestedOrgId: null, organization: null, membership: null, organizationPublicId: orgPublicId } };
  const [users] = await tx.execute('SELECT id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ? FOR SHARE', [auth.userId]);
  const user = users[0] ?? null;
  const [memberships] = user ? await tx.execute(`SELECT id, organization_id, user_id, status, CAST(permission_version AS CHAR) AS permission_version
    FROM org_memberships WHERE organization_id = ? AND user_id = ? FOR SHARE`, [org.id, auth.userId]) : [[]];
  const membership = memberships[0] ?? null;
  const [roles] = membership ? await tx.execute("SELECT role_code FROM membership_roles WHERE org_membership_id = ? AND status = 'active' ORDER BY role_code ASC FOR SHARE", [membership.id]) : [[]];
  return {
    user: user ? { ...user, tokenVersion: normalizeTokenVersionDecimal(user.token_version) } : null,
    orgScope: {
      requestedOrgId: org.id, organization: { id: org.id, status: org.status },
      membership: membership ? { organizationId: membership.organization_id, userId: membership.user_id, status: membership.status, permissionVersion: normalizeTokenVersionDecimal(membership.permission_version), roles: roles.map((row) => row.role_code) } : null,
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

const QUEUE_LIST = Object.freeze({ search: ['caseRef', 'topic', 'body'], sorts: { createdAt: 'createdAt', topic: 'topic', status: 'status' }, filters: { status: 'status' }, defaultSort: 'createdAt', defaultOrder: 'desc', tiebreak: 'id', ownsPaging: false });
const SENDER_LIST = Object.freeze({ search: ['caseRef', 'topic', 'body'], sorts: { submittedAt: 'submittedAt', topic: 'topic', status: 'status' }, filters: { status: 'status' }, defaultSort: 'submittedAt', defaultOrder: 'desc', tiebreak: 'id' });

export function createSupportCaseService({ coordinator, makeUuid, senderRef = null } = {}) {
  if (!coordinator?.runAuthorizedTransaction) throw new Error('createSupportCaseService requires the shared authorization coordinator');
  async function assertNotOwnCase(tx, caseId, userId) {
    if (!senderRef) return;
    const [rows] = await tx.execute('SELECT sc.id FROM support_cases sc JOIN feedback_sender_refs fsr ON fsr.feedback_id = sc.feedback_id WHERE sc.id = ? AND fsr.sender_ref = ?', [caseId, senderRef(userId)]);
    if (rows[0]) throw fail(403, 'FORBIDDEN', 'You cannot handle feedback that you sent yourself');
  }
  return Object.freeze({
    async list({ authContext: auth, organizationPublicId, requestId, cursor = null, limit = 25, query = undefined }) {
      const list = parseListQuery(query, QUEUE_LIST);
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw invalid('Page size must be from 1 to 100');
        return coordinator.runAuthorizedTransaction({
        ...authorizeHandler(auth, organizationPublicId, 'read'),
        action: async ({ tx, liveContext }) => {
          const roles = liveContext.orgScope.membership.roles;
          const admin = roles.includes('org_admin');
          const params = [liveContext.orgScope.requestedOrgId];
          let cursorClause = '';
          if (cursor !== null) {
            const [cursorRows] = await tx.execute('SELECT id, created_at FROM support_cases WHERE case_ref = ? AND organization_id = ? LIMIT 1', [cursor, liveContext.orgScope.requestedOrgId]);
            if (!cursorRows[0]) throw invalid('Queue cursor is invalid for this organization');
            cursorClause = ' AND (sc.created_at < ? OR (sc.created_at = ? AND sc.id < ?))';
            params.push(cursorRows[0].created_at, cursorRows[0].created_at, cursorRows[0].id);
          }
          params.push(admin ? 1 : 0, auth.userId, auth.userId);
          const select = `SELECT sc.id, sc.created_at AS createdAt, sc.case_ref AS caseRef, sc.status, fs.topic, fs.body,
              fs.display_period_bucket AS displayPeriodBucket
            FROM support_cases sc JOIN feedback_submissions fs ON fs.id = sc.feedback_id
            WHERE sc.organization_id = ?${cursorClause} AND (? = 1 OR sc.assigned_handler_user_id = ?
              OR (sc.assigned_handler_user_id IS NULL AND fs.target_recipient_user_id = ?))`;
          const toCase = ({ caseRef, status, topic, body, displayPeriodBucket }) => ({ caseRef, status, topic, body, displayPeriodBucket });
          if (list) {
            const found = await runListQuery(tx, select, params, list);
            return { statusCode: 200, data: found.rows.map(toCase), pagination: found.pagination };
          }
          params.push(limit + 1);
          const [rows] = await tx.execute(`${select}
            ORDER BY sc.created_at DESC, sc.id DESC LIMIT ?`, params);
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
          const [cases] = await tx.execute(`SELECT sc.id, sc.case_ref AS caseRef, sc.status, fs.topic, fs.body,
              fs.display_period_bucket AS displayPeriodBucket,
              sc.assigned_handler_user_id AS assignedHandlerUserId, fs.target_recipient_user_id AS targetRecipientUserId
            FROM support_cases sc JOIN feedback_submissions fs ON fs.id = sc.feedback_id
            WHERE sc.case_ref = ? AND sc.organization_id = ? LIMIT 1`, [caseRef, liveContext.orgScope.requestedOrgId]);
          const item = cases[0];
          if (!item) throw notFound();
          const roles = liveContext.orgScope.membership.roles;
          if (!roles.includes('org_admin') && (item.assignedHandlerUserId !== null
            ? String(item.assignedHandlerUserId) !== String(auth.userId)
            : String(item.targetRecipientUserId) !== String(auth.userId))) throw notFound();
          const [history] = await tx.execute(`SELECT from_status AS fromStatus, to_status AS toStatus, actor_role_label AS actorRole,
              reason_text AS reason, DATE_FORMAT(created_at, '%Y-%m') AS displayPeriodBucket
            FROM case_status_history WHERE support_case_id = ? ORDER BY id ASC`, [item.id]);
          const [responses] = await tx.execute(`SELECT responder_type AS responderType, body,
              DATE_FORMAT(created_at, '%Y-%m') AS displayPeriodBucket
            FROM case_responses WHERE support_case_id = ? ORDER BY created_at ASC, id ASC`, [item.id]);
          const { id, assignedHandlerUserId, targetRecipientUserId, ...safeItem } = item;
          return { statusCode: 200, data: { ...safeItem, history, responses } };
        },
        auditEvent: { requestId: requestId ?? null, actionCode: 'SUPPORT_CASE_DETAIL_VIEW', targetType: 'support_case', targetRef: caseRef, outcome: 'success', metadata: { view: 'case_detail' } },
      });
    },
    async transition({ authContext: auth, organizationPublicId, caseRef, nextStatus, reason, responseBody = null, requestId }) {
      if (!['classified', 'assigned', 'in_progress', 'rejected', 'closed'].includes(nextStatus)) throw invalid('Unsupported handler transition');
      const normalizedReason = ['rejected', 'closed'].includes(nextStatus) ? safeText(reason, 'Reason') : null;
      return coordinator.runAuthorizedTransaction({
        ...authorizeHandler(auth, organizationPublicId, 'write', async ({ tx, liveContext }) => {
          const [rows] = await tx.execute('SELECT id FROM support_cases WHERE case_ref = ? AND organization_id = ? LIMIT 1', [caseRef, liveContext.orgScope.requestedOrgId]);
          return { caseId: rows[0]?.id ?? null };
        }, async ({ tx, liveContext, authorizedResources }) => {
          const fresh = await lockOrgContext(tx, auth, organizationPublicId, liveContext);
          if (!authorizedResources?.caseId) return { ...fresh, supportCase: null };
          const [cases] = await tx.execute(`SELECT sc.id, sc.case_ref, sc.status, sc.assigned_handler_user_id,
              fs.target_recipient_user_id AS target_recipient_user_id
            FROM support_cases sc JOIN feedback_submissions fs ON fs.id = sc.feedback_id
            WHERE sc.id = ? AND sc.organization_id = ? FOR UPDATE`, [authorizedResources.caseId, fresh.orgScope.requestedOrgId]);
          return { ...fresh, supportCase: cases[0] ?? null };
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
          if (nextStatus === 'responded') throw invalid('Use the response endpoint to record a handler response');
          await tx.execute('UPDATE support_cases SET status = ?, assigned_handler_user_id = ?, updated_at = UTC_TIMESTAMP(3) WHERE id = ?', [nextStatus, assignedId, item.id]);
          await tx.execute(`INSERT INTO case_status_history (support_case_id, from_status, to_status, changed_by_user_id, actor_role_label, reason_text, created_at)
            VALUES (?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(3))`, [item.id, item.status, nextStatus, auth.userId, roles.includes('org_admin') ? 'org_admin' : roles.find((role) => HANDLER_ROLES.includes(role)), normalizedReason]);
          return { statusCode: 200, data: { caseRef, status: nextStatus }, auditOverrides: { targetType: 'support_case', targetRef: caseRef, outcome: 'success', reasonText: null, metadata: { transition: nextStatus } } };
        },
        auditEvent: { requestId: requestId ?? null, actionCode: 'SUPPORT_CASE_TRANSITION', targetType: 'support_case', targetRef: caseRef, outcome: 'success', metadata: { transition: nextStatus } },
        retrySafe: true,
      });
    },
    async respond({ authContext: auth, organizationPublicId, caseRef, body, requestId }) {
      const text = safeBody(body, 'Response');
      return coordinator.runAuthorizedTransaction({
        ...authorizeHandler(auth, organizationPublicId, 'write', async ({ tx, liveContext }) => {
          const [rows] = await tx.execute('SELECT id FROM support_cases WHERE case_ref = ? AND organization_id = ? LIMIT 1', [caseRef, liveContext.orgScope.requestedOrgId]);
          return { caseId: rows[0]?.id ?? null };
        }, async ({ tx, liveContext, authorizedResources }) => {
          const fresh = await lockOrgContext(tx, auth, organizationPublicId, liveContext);
          if (!authorizedResources?.caseId) return { ...fresh, supportCase: null };
          const [rows] = await tx.execute(`SELECT sc.id, sc.case_ref, sc.status, sc.assigned_handler_user_id
            FROM support_cases sc WHERE sc.id = ? AND sc.organization_id = ? FOR UPDATE`, [authorizedResources.caseId, fresh.orgScope.requestedOrgId]);
          return { ...fresh, supportCase: rows[0] ?? null };
        }),
        action: async ({ tx, liveContext }) => {
          const item = liveContext.supportCase;
          if (!item) throw notFound();
          const roles = liveContext.orgScope.membership.roles;
          if (!roles.includes('org_admin') && String(item.assigned_handler_user_id) !== String(auth.userId)) throw fail(403, 'FORBIDDEN', 'Only the assigned handler can respond');
          await assertNotOwnCase(tx, item.id, auth.userId);
          if (item.status !== 'in_progress') throw fail(409, 'INVALID_STATE_TRANSITION', 'A case must be in progress before responding');
          await tx.execute("INSERT INTO case_responses (support_case_id, responder_type, responder_user_id, body, created_at) VALUES (?, 'handler', ?, ?, UTC_TIMESTAMP(3))", [item.id, auth.userId, text]);
          await tx.execute("UPDATE support_cases SET status = 'responded', updated_at = UTC_TIMESTAMP(3) WHERE id = ?", [item.id]);
          await tx.execute(`INSERT INTO case_status_history (support_case_id, from_status, to_status, changed_by_user_id, actor_role_label, reason_text, created_at)
            VALUES (?, 'in_progress', 'responded', ?, ?, NULL, UTC_TIMESTAMP(3))`, [item.id, auth.userId, roles.includes('org_admin') ? 'org_admin' : roles.find((role) => HANDLER_ROLES.includes(role))]);
          return { statusCode: 201, data: { caseRef, status: 'responded' }, auditOverrides: { targetType: 'support_case', targetRef: caseRef, outcome: 'success', reasonText: null, metadata: { transition: 'responded' } } };
        },
        auditEvent: { requestId: requestId ?? null, actionCode: 'SUPPORT_CASE_RESPONDED', targetType: 'support_case', targetRef: caseRef, outcome: 'success', metadata: { transition: 'responded' } },
        retrySafe: true,
      });
    },
  });
}

export function createSenderFeedbackCaseService({ coordinator, senderRef } = {}) {
  if (!coordinator?.runAuthorizedTransaction) throw new Error('createSenderFeedbackCaseService requires the shared authorization coordinator');
  if (typeof senderRef !== 'function') throw new Error('createSenderFeedbackCaseService requires senderRef');
  return Object.freeze({
    async list({ authContext: auth, requestId, query = undefined }) {
      const list = parseListQuery(query, SENDER_LIST);
      return coordinator.runAuthorizedTransaction({
        loadContext: async (tx) => {
          const [rows] = await tx.execute('SELECT id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ? LIMIT 1', [auth.userId]);
          const user = rows[0] ?? null;
          return { user: user ? { id: user.id, status: user.status, tokenVersion: normalizeTokenVersionDecimal(user.token_version) } : null };
        },
        authzCriteria: { expectedTokenVersion: auth.tokenVersion, isMutation: false },
        action: async ({ tx }) => {
          const select = `SELECT sc.id, sc.case_ref AS caseRef, sc.status, fs.topic, fs.body,
              fs.created_at AS submittedAt, sc.sender_rating AS rating,
              (SELECT MAX(d.sender_visible_at) FROM support_identity_disclosures d
                WHERE d.support_case_id = sc.id) AS identityAccessedAt
            FROM feedback_sender_refs fsr
            JOIN feedback_submissions fs ON fs.id = fsr.feedback_id
            JOIN support_cases sc ON sc.feedback_id = fs.id
            WHERE fsr.sender_ref = ?`;
          const ref = senderRef(auth.userId);
          const found = list ? await runListQuery(tx, select, [ref], list) : null;
          const rows = found ? found.rows : (await tx.execute(`${select}
            ORDER BY fs.created_at DESC, fs.id DESC`, [ref]))[0];
          const items = [];
          for (const row of rows) {
            const [history] = await tx.execute(`SELECT from_status AS fromStatus, to_status AS toStatus, actor_role_label AS actorRole,
                reason_text AS reason, created_at AS changedAt FROM case_status_history WHERE support_case_id = ? ORDER BY id ASC`, [row.id]);
            const [responses] = await tx.execute(`SELECT responder_type AS responderType, body, created_at AS createdAt
                FROM case_responses WHERE support_case_id = ? ORDER BY created_at ASC, id ASC`, [row.id]);
            const { id, ...safeRow } = row;
            items.push({ ...safeRow, history, responses });
          }
          return { statusCode: 200, data: items, pagination: found?.pagination };
        },
        auditEvent: { requestId: requestId ?? null, actionCode: 'SUPPORT_SENDER_CASES_VIEW', anonymousActor: true, targetType: 'user', targetRef: null, outcome: 'success', metadata: { view: 'sender_cases' } },
      });
    },
    async verifyOrClose({ authContext: auth, caseRef, action, rating, reason, requestId }) {
      if (!['verify', 'close'].includes(action)) throw invalid('Action must be verify or close');
      if (action === 'verify' && (!Number.isInteger(rating) || rating < 1 || rating > 5)) throw invalid('Rating must be an integer from 1 to 5');
      const normalizedReason = action === 'close' ? safeText(reason, 'Reason') : null;
      return coordinator.runAuthorizedTransaction({
        loadContext: async (tx) => {
          const [users] = await tx.execute('SELECT id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ? LIMIT 1 FOR SHARE', [auth.userId]);
          const user = users[0] ?? null;
          return { user: user ? { id: user.id, status: user.status, tokenVersion: normalizeTokenVersionDecimal(user.token_version) } : null };
        },
        resolveAuthorizedResources: async ({ tx }) => {
          const [rows] = await tx.execute(`SELECT sc.id, fsr.feedback_id AS feedbackId FROM feedback_sender_refs fsr
            JOIN support_cases sc ON sc.feedback_id = fsr.feedback_id
            WHERE sc.case_ref = ? AND fsr.sender_ref = ? LIMIT 1`, [caseRef, senderRef(auth.userId)]);
          return { caseId: rows[0]?.id ?? null, feedbackId: rows[0]?.feedbackId ?? null };
        },
        lockAuthorizedResources: async ({ tx, liveContext, authorizedResources }) => {
          const [users] = await tx.execute('SELECT id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ? LIMIT 1 FOR SHARE', [auth.userId]);
          const user = users[0] ? { id: users[0].id, status: users[0].status, tokenVersion: normalizeTokenVersionDecimal(users[0].token_version) } : liveContext.user;
          if (!authorizedResources?.caseId) return { user, supportCase: null };
          const [linkages] = await tx.execute(`SELECT feedback_id FROM feedback_sender_refs
            WHERE feedback_id = ? AND sender_ref = ? FOR SHARE`, [authorizedResources.feedbackId, senderRef(auth.userId)]);
          if (!linkages[0]) return { user, supportCase: null };
          const [rows] = await tx.execute('SELECT id, case_ref, status FROM support_cases WHERE id = ? AND feedback_id = ? FOR UPDATE', [authorizedResources.caseId, authorizedResources.feedbackId]);
          return { user, supportCase: rows[0] ?? null };
        },
        authzCriteria: { expectedTokenVersion: auth.tokenVersion, isMutation: true },
        action: async ({ tx, liveContext }) => {
          const item = liveContext.supportCase;
          if (!item) throw fail(404, 'RESOURCE_NOT_FOUND', 'Feedback case not found');
          const targetStatus = action === 'verify' ? 'verified' : 'closed';
          if (action === 'verify' && item.status !== 'responded') throw fail(409, 'INVALID_STATE_TRANSITION', 'Only a responded case can be verified by its sender');
          if (action === 'close' && !['assigned', 'in_progress', 'responded'].includes(item.status)) throw fail(409, 'INVALID_STATE_TRANSITION', 'This case cannot be closed by its sender in the current state');
          await tx.execute('UPDATE support_cases SET status = ?, sender_rating = ?, updated_at = UTC_DATE() WHERE id = ?', [targetStatus, action === 'verify' ? rating : null, item.id]);
          await tx.execute(`INSERT INTO case_status_history (support_case_id, from_status, to_status, changed_by_user_id, actor_role_label, reason_text, created_at)
            VALUES (?, ?, ?, NULL, 'learner', ?, UTC_DATE())`, [item.id, item.status, targetStatus, normalizedReason]);
          return { statusCode: 200, data: { caseRef, status: targetStatus, ...(action === 'verify' ? { rating } : {}) }, auditOverrides: { targetType: 'support_case', targetRef: caseRef, outcome: 'success', reasonText: null, metadata: { transition: targetStatus } } };
        },
        auditEvent: { requestId: requestId ?? null, actionCode: action === 'verify' ? 'SUPPORT_CASE_VERIFIED' : 'SUPPORT_CASE_CLOSED_BY_SENDER', anonymousActor: true, targetType: 'support_case', targetRef: caseRef, outcome: 'success', metadata: { transition: action } },
        retrySafe: true,
      });
    },
  });
}
