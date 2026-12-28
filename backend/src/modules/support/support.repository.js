import { UNSEEN_FEEDBACK_UPDATE } from '../notifications/notification.repository.js';
import { runListQuery } from '../../shared/list-query.js';


// A sender who closes a case before anyone took it has withdrawn it; sender steps have no recorded user.
const WITHDRAWN = `EXISTS (SELECT 1 FROM case_status_history h WHERE h.support_case_id = sc.id AND h.to_status = 'closed'
                AND h.changed_by_user_id IS NULL AND h.from_status IN ('received', 'classified')) AS withdrawn`;

// The sender said the answer did not settle it, and no new answer has been given since.
const REOPENED = `(sc.status = 'in_progress' AND EXISTS (SELECT 1 FROM case_status_history h WHERE h.support_case_id = sc.id
                AND h.from_status = 'responded' AND h.to_status = 'in_progress'))`;

// An identity request is answered once an approved access to that case has happened after it.
const IDENTITY_REQUEST_STATUS = `CASE WHEN r.declined_at IS NOT NULL THEN 'declined'
                WHEN EXISTS (SELECT 1 FROM support_identity_disclosures d
                              WHERE d.support_case_id = r.support_case_id AND d.disclosed_at >= r.created_at) THEN 'completed'
                ELSE 'pending' END`;

/**
 * Persistence layer for support cases, organization feedback submissions,
 * recipient lookup, exceptional access checks, identity access requests, and shared
 * authorization scope lookups. All queries are parameterized and execute inside
 * the caller's transaction or connection.
 */
export function createSupportRepository() {
  return Object.freeze({
    // --- Authorization context & lock queries ---

    async findOrganizationByPublicId(tx, organizationPublicId) {
      const [rows] = await tx.execute(
        'SELECT id, public_id, status FROM organizations WHERE public_id = ? LIMIT 1',
        [organizationPublicId],
      );
      return rows[0] ?? null;
    },

    async findOrganizationSummaryByPublicId(tx, organizationPublicId) {
      const [rows] = await tx.execute(
        'SELECT id, status FROM organizations WHERE public_id = ? LIMIT 1',
        [organizationPublicId],
      );
      return rows[0] ?? null;
    },

    async findOrganizationByIdAndPublicIdForShare(tx, organizationId, organizationPublicId) {
      const [rows] = await tx.execute(
        'SELECT id, public_id, status FROM organizations WHERE id = ? AND public_id = ? FOR SHARE',
        [organizationId, organizationPublicId],
      );
      return rows[0] ?? null;
    },

    async findUserById(tx, userId, { lock = false, limit = true } = {}) {
      const limitClause = limit ? ' LIMIT 1' : '';
      const lockClause = lock ? ' FOR SHARE' : '';
      const [rows] = await tx.execute(
        `SELECT id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ?${limitClause}${lockClause}`,
        [userId],
      );
      return rows[0] ?? null;
    },

    async findUsersByIdsForShare(tx, userIds) {
      const placeholders = userIds.map(() => '?').join(', ');
      const [rows] = await tx.execute(
        `SELECT id, public_id, status, CAST(token_version AS CHAR) AS token_version
     FROM users WHERE id IN (${placeholders}) ORDER BY id ASC FOR SHARE`,
        userIds,
      );
      return rows;
    },

    async findActiveUserIdByPublicId(tx, publicId) {
      const [rows] = await tx.execute(
        "SELECT id FROM users WHERE public_id = ? AND status = 'active' LIMIT 1",
        [publicId],
      );
      return rows[0]?.id ?? null;
    },

    async findOrgMembership(tx, organizationId, userId, { lock = false, limit = true } = {}) {
      const limitClause = limit ? ' LIMIT 1' : '';
      const lockClause = lock ? ' FOR SHARE' : '';
      const [rows] = await tx.execute(
        `SELECT id, organization_id, user_id, status, CAST(permission_version AS CHAR) AS permission_version
     FROM org_memberships WHERE organization_id = ? AND user_id = ?${limitClause}${lockClause}`,
        [organizationId, userId],
      );
      return rows[0] ?? null;
    },

    async findOrgMembershipsByUserIdsForShare(tx, organizationId, userIds) {
      const placeholders = userIds.map(() => '?').join(', ');
      const [rows] = await tx.execute(
        `SELECT id, organization_id, user_id, status,
            CAST(permission_version AS CHAR) AS permission_version
     FROM org_memberships WHERE organization_id = ? AND user_id IN (${placeholders})
     ORDER BY id ASC FOR SHARE`,
        [organizationId, ...userIds],
      );
      return rows;
    },

    async findActiveOrgRoles(tx, orgMembershipId, { lock = false } = {}) {
      const lockClause = lock ? ' FOR SHARE' : '';
      const [rows] = await tx.execute(
        `SELECT role_code FROM membership_roles WHERE org_membership_id = ? AND status = 'active' ORDER BY role_code ASC${lockClause}`,
        [orgMembershipId],
      );
      return rows.map((row) => row.role_code);
    },

    async findActiveOrgRolesByMembershipIdsForShare(tx, membershipIds) {
      if (membershipIds.length === 0) return [];
      const placeholders = membershipIds.map(() => '?').join(', ');
      const [rows] = await tx.execute(
        `SELECT org_membership_id, role_code
       FROM membership_roles WHERE org_membership_id IN (${placeholders}) AND status = 'active'
       ORDER BY org_membership_id ASC, role_code ASC FOR SHARE`,
        membershipIds,
      );
      return rows;
    },

    async findActivePlatformRoles(tx, userId, { lock = false } = {}) {
      const lockClause = lock ? ' FOR SHARE' : '';
      const [rows] = await tx.execute(
        `SELECT role_code FROM platform_role_grants WHERE user_id = ? AND status = 'active' ORDER BY role_code ASC${lockClause}`,
        [userId],
      );
      return rows.map((row) => row.role_code);
    },

    // --- Org feedback submission queries ---

    async insertFeedbackSubmission(tx, {
      publicId,
      organizationId,
      cohortId,
      targetRecipientUserId,
      audienceScope,
      topic,
      body,
      displayPeriodBucket,
    }) {
      const [result] = await tx.execute(
        `INSERT INTO feedback_submissions
               (public_id, organization_id, cohort_id, study_group_id, target_recipient_user_id,
                audience_scope, topic, body, display_period_bucket, created_at, updated_at)
             VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, UTC_DATE(), UTC_DATE())`,
        [
          publicId,
          organizationId,
          cohortId,
          targetRecipientUserId,
          audienceScope,
          topic,
          body,
          displayPeriodBucket,
        ],
      );
      return result.insertId;
    },

    async insertRestrictedLinkage(tx, { feedbackId, senderUserId }) {
      await tx.execute(
        `INSERT INTO feedback_restricted_linkages (feedback_id, sender_user_id, linkage_status, created_at)
             VALUES (?, ?, 'active', UTC_TIMESTAMP(3))`,
        [feedbackId, senderUserId],
      );
    },

    async insertSenderRef(tx, { feedbackId, senderRef }) {
      await tx.execute(
        'INSERT INTO feedback_sender_refs (feedback_id, sender_ref) VALUES (?, ?)',
        [feedbackId, senderRef],
      );
    },

    async insertSupportCase(tx, { caseRef, feedbackId, organizationId }) {
      const [result] = await tx.execute(
        `INSERT INTO support_cases (case_ref, feedback_id, organization_id, assigned_handler_user_id, status, created_at, updated_at)
             VALUES (?, ?, ?, NULL, 'received', UTC_DATE(), UTC_DATE())`,
        [caseRef, feedbackId, organizationId],
      );
      return result.insertId;
    },

    async insertInitialCaseStatusHistory(tx, { supportCaseId }) {
      await tx.execute(
        `INSERT INTO case_status_history (support_case_id, from_status, to_status, changed_by_user_id, actor_role_label, reason_text, created_at, updated_at)
             VALUES (?, NULL, 'received', NULL, 'learner', NULL, UTC_DATE(), UTC_DATE())`,
        [supportCaseId],
      );
    },

    // --- Recipient lookup queries ---

    async listEligibleRecipients(tx, {
      organizationId,
      excludeUserId = null,
      verifiedEmailOnly = false,
      roleCodes = null,
      term = '',
      priorityCohortId = null,
      limit,
    }) {
      const conditions = ['om.organization_id = ?', "om.status = 'active'", "u.status = 'active'"];
      const params = [organizationId];
      if (excludeUserId !== null) {
        conditions.push('u.id <> ?');
        params.push(excludeUserId);
      }
      if (verifiedEmailOnly) {
        conditions.push('u.email_verified_at IS NOT NULL');
      }
      if (roleCodes) {
        // roleCodes are strictly static enum allowlists defined by the service's PURPOSES config.
        conditions.push(`EXISTS (SELECT 1 FROM membership_roles mr WHERE mr.org_membership_id = om.id AND mr.status = 'active' AND mr.role_code IN (${roleCodes.map((code) => `'${code}'`).join(', ')}))`);
      }
      if (term) {
        conditions.push('u.display_name LIKE ?');
        params.push(`%${term.replace(/[\\%_]/gu, '\\$&')}%`);
      }
      // Staff of the chosen class come first, so they are never cut off by the limit.
      const [rows] = await tx.execute(
        `SELECT u.id, u.public_id, u.display_name,
                    (SELECT GROUP_CONCAT(r.role_code ORDER BY r.role_code) FROM membership_roles r
                      WHERE r.org_membership_id = om.id AND r.status = 'active') AS roleCodes,
                    EXISTS (SELECT 1 FROM instructor_assignments ia
                             WHERE ia.user_id = u.id AND ia.organization_id = om.organization_id
                               AND ia.cohort_id = ? AND ia.status = 'active') AS inCohort
               FROM org_memberships om JOIN users u ON u.id = om.user_id
              WHERE ${conditions.join(' AND ')}
              ORDER BY inCohort DESC, u.display_name ASC, u.id ASC LIMIT ${limit}`,
        [priorityCohortId, ...params],
      );
      return rows;
    },

    // --- Classes a learner may count a check-in or feedback towards ---

    async listLearningCohorts(tx, { userId, organizationId = null }) {
      const [rows] = await tx.execute(
        `SELECT CAST(c.id AS CHAR) AS cohortId, c.name AS cohortName,
                o.public_id AS organizationPublicId, o.name AS organizationName
           FROM cohort_memberships cm
           JOIN cohorts c ON c.id = cm.cohort_id AND c.status = 'active'
           JOIN organizations o ON o.id = c.organization_id AND o.status = 'approved'
           JOIN org_memberships om ON om.id = cm.org_membership_id AND om.status = 'active'
          WHERE cm.user_id = ? AND cm.status = 'active'${organizationId === null ? '' : ' AND c.organization_id = ?'}
            AND EXISTS (SELECT 1 FROM membership_roles mr WHERE mr.org_membership_id = om.id
                          AND mr.status = 'active' AND mr.role_code = 'learner')
          ORDER BY o.name ASC, cm.enrolled_at DESC, cm.id DESC`,
        organizationId === null ? [userId] : [userId, organizationId],
      );
      return rows;
    },

    // --- Handler support case queries ---

    async hasOwnCaseSenderRef(tx, { caseId, senderRef }) {
      const [rows] = await tx.execute(
        'SELECT sc.id FROM support_cases sc JOIN feedback_sender_refs fsr ON fsr.feedback_id = sc.feedback_id WHERE sc.id = ? AND fsr.sender_ref = ?',
        [caseId, senderRef],
      );
      return Boolean(rows[0]);
    },

    async findCaseCursor(tx, { caseRef, organizationId }) {
      const [rows] = await tx.execute(
        'SELECT id, created_at FROM support_cases WHERE case_ref = ? AND organization_id = ? LIMIT 1',
        [caseRef, organizationId],
      );
      return rows[0] ?? null;
    },

    async listHandlerCases(tx, {
      organizationId,
      cursorRow = null,
      isAdmin,
      userId,
      list = null,
      limit = 25,
    }) {
      const params = [organizationId];
      let cursorClause = '';
      if (cursorRow) {
        cursorClause = ' AND (sc.created_at < ? OR (sc.created_at = ? AND sc.id < ?))';
        params.push(cursorRow.created_at, cursorRow.created_at, cursorRow.id);
      }
      params.push(isAdmin ? 1 : 0, userId, userId);
      const select = `SELECT sc.id, sc.created_at AS createdAt, sc.case_ref AS caseRef, sc.status, fs.topic, fs.body,
              fs.display_period_bucket AS displayPeriodBucket, ${WITHDRAWN}, ${REOPENED} AS reopened,
              hu.public_id AS assignedHandlerPublicId, hu.display_name AS assignedHandlerDisplayName
            FROM support_cases sc
            JOIN feedback_submissions fs ON fs.id = sc.feedback_id
            LEFT JOIN users hu ON hu.id = sc.assigned_handler_user_id
            WHERE sc.organization_id = ?${cursorClause} AND (? = 1 OR sc.assigned_handler_user_id = ?
              OR (sc.assigned_handler_user_id IS NULL AND fs.target_recipient_user_id = ?))`;
      if (list) {
        const found = await runListQuery(tx, select, params, list);
        return { rows: found.rows, pagination: found.pagination };
      }
      params.push(limit + 1);
      const [rows] = await tx.execute(`${select}
            ORDER BY sc.created_at DESC, sc.id DESC LIMIT ?`, params);
      return { rows, pagination: null };
    },

    async findUserByPublicIdForShare(tx, publicId) {
      const [rows] = await tx.execute(
        'SELECT id, public_id, display_name, status, email_verified_at FROM users WHERE public_id = ? LIMIT 1 FOR SHARE',
        [publicId],
      );
      return rows[0] ?? null;
    },

    async findUserPublicIdById(tx, userId) {
      const [rows] = await tx.execute(
        'SELECT id, public_id, display_name FROM users WHERE id = ? LIMIT 1',
        [userId],
      );
      return rows[0] ?? null;
    },

    async findHandlerCaseDetail(tx, { caseRef, organizationId }) {
      const [rows] = await tx.execute(
        `SELECT sc.id, sc.case_ref AS caseRef, sc.status, fs.topic, fs.body,
              fs.display_period_bucket AS displayPeriodBucket, ${WITHDRAWN}, ${REOPENED} AS reopened,
              sc.assigned_handler_user_id AS assignedHandlerUserId, fs.target_recipient_user_id AS targetRecipientUserId,
              hu.public_id AS assignedHandlerPublicId, hu.display_name AS assignedHandlerDisplayName
            FROM support_cases sc
            JOIN feedback_submissions fs ON fs.id = sc.feedback_id
            LEFT JOIN users hu ON hu.id = sc.assigned_handler_user_id
            WHERE sc.case_ref = ? AND sc.organization_id = ? LIMIT 1`,
        [caseRef, organizationId],
      );
      return rows[0] ?? null;
    },

    /** Steps taken by staff carry their name and time; the sender's own steps show only the month. */
    async listCaseHistoryForHandler(tx, supportCaseId) {
      const [rows] = await tx.execute(
        `SELECT h.from_status AS fromStatus, h.to_status AS toStatus, h.actor_role_label AS actorRole,
              h.reason_text AS reason, h.internal_note AS internalNote, DATE_FORMAT(h.created_at, '%Y-%m') AS displayPeriodBucket,
              IF(h.changed_by_user_id IS NULL, NULL, h.created_at) AS changedAt,
              CASE WHEN u.status = 'disabled_pseudonymized' THEN '[Deleted User]' ELSE u.display_name END AS actorName
            FROM case_status_history h LEFT JOIN users u ON u.id = h.changed_by_user_id
            WHERE h.support_case_id = ? ORDER BY h.id ASC`,
        [supportCaseId],
      );
      return rows;
    },

    async listCaseResponsesForHandler(tx, supportCaseId) {
      const [rows] = await tx.execute(
        `SELECT responder_type AS responderType, body,
              DATE_FORMAT(created_at, '%Y-%m') AS displayPeriodBucket
            FROM case_responses WHERE support_case_id = ? ORDER BY id ASC`,
        [supportCaseId],
      );
      return rows;
    },

    async findCaseIdByRefAndOrg(tx, { caseRef, organizationId }) {
      const [rows] = await tx.execute(
        'SELECT id FROM support_cases WHERE case_ref = ? AND organization_id = ? LIMIT 1',
        [caseRef, organizationId],
      );
      return rows[0]?.id ?? null;
    },

    async lockHandlerCaseWithRecipientForUpdate(tx, { caseId, organizationId }) {
      const [rows] = await tx.execute(
        `SELECT sc.id, sc.case_ref, sc.status, sc.assigned_handler_user_id,
              fs.target_recipient_user_id AS target_recipient_user_id
            FROM support_cases sc JOIN feedback_submissions fs ON fs.id = sc.feedback_id
            WHERE sc.id = ? AND sc.organization_id = ? FOR UPDATE`,
        [caseId, organizationId],
      );
      return rows[0] ?? null;
    },

    async lockHandlerCaseForUpdate(tx, { caseId, organizationId }) {
      const [rows] = await tx.execute(
        `SELECT sc.id, sc.case_ref, sc.status, sc.assigned_handler_user_id
            FROM support_cases sc WHERE sc.id = ? AND sc.organization_id = ? FOR UPDATE`,
        [caseId, organizationId],
      );
      return rows[0] ?? null;
    },

    async updateCaseStatusAndAssignee(tx, { caseId, status, assignedHandlerUserId }) {
      await tx.execute(
        'UPDATE support_cases SET status = ?, assigned_handler_user_id = ?, updated_at = UTC_TIMESTAMP(3) WHERE id = ?',
        [status, assignedHandlerUserId, caseId],
      );
    },

    async insertCaseStatusHistory(tx, {
      supportCaseId,
      fromStatus,
      toStatus,
      changedByUserId,
      actorRoleLabel,
      reasonText = null,
      internalNote = null,
    }) {
      await tx.execute(
        `INSERT INTO case_status_history (support_case_id, from_status, to_status, changed_by_user_id, actor_role_label, reason_text, internal_note, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(3))`,
        [supportCaseId, fromStatus, toStatus, changedByUserId, actorRoleLabel, reasonText, internalNote],
      );
    },

    async insertHandlerCaseResponse(tx, { supportCaseId, responderUserId, body }) {
      await tx.execute(
        "INSERT INTO case_responses (support_case_id, responder_type, responder_user_id, body, created_at) VALUES (?, 'handler', ?, ?, UTC_TIMESTAMP(3))",
        [supportCaseId, responderUserId, body],
      );
    },

    async markCaseResponded(tx, { caseId }) {
      await tx.execute(
        "UPDATE support_cases SET status = 'responded', updated_at = UTC_TIMESTAMP(3) WHERE id = ?",
        [caseId],
      );
    },

    // --- Sender feedback case queries ---

    async listSenderCases(tx, { senderRef, list = null }) {
      const select = `SELECT sc.id, sc.case_ref AS caseRef, sc.status, fs.topic, fs.body,
              fs.created_at AS submittedAt, sc.sender_rating AS rating,
              (sc.assigned_handler_user_id IS NOT NULL) AS isAssigned, ${WITHDRAWN},
              ${UNSEEN_FEEDBACK_UPDATE} AS hasUpdate,
              (SELECT MAX(d.sender_visible_at) FROM support_identity_disclosures d
                WHERE d.support_case_id = sc.id) AS identityAccessedAt
            FROM feedback_sender_refs fsr
            JOIN feedback_submissions fs ON fs.id = fsr.feedback_id
            JOIN support_cases sc ON sc.feedback_id = fs.id
            WHERE fsr.sender_ref = ?`;
      if (list) {
        const found = await runListQuery(tx, select, [senderRef], list);
        return { rows: found.rows, pagination: found.pagination };
      }
      const [rows] = await tx.execute(`${select}
            ORDER BY fs.created_at DESC, fs.id DESC`, [senderRef]);
      return { rows, pagination: null };
    },

    /** Remembers how far the sender has looked. Bound to their pseudonymous reference; nothing else is written. */
    async markSenderCasesSeen(tx, { senderRef, caseRefs }) {
      await tx.execute(
        `UPDATE feedback_sender_refs fsr JOIN support_cases sc ON sc.feedback_id = fsr.feedback_id
            SET fsr.seen_history_id = (SELECT MAX(h.id) FROM case_status_history h WHERE h.support_case_id = sc.id),
                fsr.seen_disclosures = (SELECT COUNT(*) FROM support_identity_disclosures d
                                         WHERE d.support_case_id = sc.id AND d.sender_visible_at IS NOT NULL)
          WHERE fsr.sender_ref = ? AND sc.case_ref IN (${caseRefs.map(() => '?').join(', ')})`,
        [senderRef, ...caseRefs],
      );
    },

    async listCaseHistoryForSender(tx, supportCaseId) {
      const [rows] = await tx.execute(
        `SELECT from_status AS fromStatus, to_status AS toStatus, actor_role_label AS actorRole,
                reason_text AS reason, created_at AS changedAt FROM case_status_history WHERE support_case_id = ? ORDER BY id ASC`,
        [supportCaseId],
      );
      return rows;
    },

    async listCaseResponsesForSender(tx, supportCaseId) {
      const [rows] = await tx.execute(
        `SELECT responder_type AS responderType, body, created_at AS createdAt
                FROM case_responses WHERE support_case_id = ? ORDER BY id ASC`,
        [supportCaseId],
      );
      return rows;
    },

    async findSenderCaseByRef(tx, { caseRef, senderRef }) {
      const [rows] = await tx.execute(
        `SELECT sc.id, fsr.feedback_id AS feedbackId FROM feedback_sender_refs fsr
            JOIN support_cases sc ON sc.feedback_id = fsr.feedback_id
            WHERE sc.case_ref = ? AND fsr.sender_ref = ? LIMIT 1`,
        [caseRef, senderRef],
      );
      return rows[0] ?? null;
    },

    async lockSenderRefForShare(tx, { feedbackId, senderRef }) {
      const [rows] = await tx.execute(
        `SELECT feedback_id FROM feedback_sender_refs
            WHERE feedback_id = ? AND sender_ref = ? FOR SHARE`,
        [feedbackId, senderRef],
      );
      return rows[0] ?? null;
    },

    async lockSenderCaseForUpdate(tx, { caseId, feedbackId }) {
      const [rows] = await tx.execute(
        'SELECT id, case_ref, status, assigned_handler_user_id FROM support_cases WHERE id = ? AND feedback_id = ? FOR UPDATE',
        [caseId, feedbackId],
      );
      return rows[0] ?? null;
    },

    async updateCaseBySender(tx, { caseId, status, senderRating }) {
      await tx.execute(
        'UPDATE support_cases SET status = ?, sender_rating = ?, updated_at = UTC_DATE() WHERE id = ?',
        [status, senderRating, caseId],
      );
    },

    async insertSenderCaseStatusHistory(tx, { supportCaseId, fromStatus, toStatus, reasonText }) {
      await tx.execute(
        `INSERT INTO case_status_history (support_case_id, from_status, to_status, changed_by_user_id, actor_role_label, reason_text, created_at, updated_at)
            VALUES (?, ?, ?, NULL, 'learner', ?, UTC_DATE(), UTC_DATE())`,
        [supportCaseId, fromStatus, toStatus, reasonText],
      );
    },

    // --- Exceptional access & audience narrowing queries ---

    async countRecentRejections(connection, { actorUserId, actionCode, windowMinutes }) {
      if (!Number.isInteger(windowMinutes) || windowMinutes <= 0) {
        throw new RangeError('windowMinutes must be a positive integer');
      }
      const [rows] = await connection.execute(
        `SELECT COUNT(*) AS total FROM audit_logs
       WHERE actor_user_id = ? AND action_code = ? AND outcome <> 'success'
         AND created_at >= UTC_TIMESTAMP(3) - INTERVAL ${windowMinutes} MINUTE`,
        [actorUserId, actionCode],
      );
      return Number(rows?.[0]?.total ?? 0);
    },

    async findCaseIdByRef(tx, caseRef) {
      const [rows] = await tx.execute(
        'SELECT id FROM support_cases WHERE case_ref = ?',
        [caseRef],
      );
      return rows[0]?.id ?? null;
    },

    async findCaseOrganizationIdByRef(tx, caseRef) {
      const [rows] = await tx.execute('SELECT organization_id AS organizationId FROM support_cases WHERE case_ref = ?', [caseRef]);
      return rows[0]?.organizationId ?? null;
    },

    // What the sender adds is kept to the day, like every other sender step.
    async insertSenderCaseResponse(tx, { supportCaseId, body }) {
      await tx.execute(
        "INSERT INTO case_responses (support_case_id, responder_type, responder_user_id, body, created_at, updated_at) VALUES (?, 'sender_masked', NULL, ?, UTC_DATE(), UTC_DATE())",
        [supportCaseId, body],
      );
    },

    // --- Identity access requests ---

    async findLatestIdentityRequest(tx, supportCaseId) {
      const [rows] = await tx.execute(
        `SELECT CAST(r.id AS CHAR) AS id, ${IDENTITY_REQUEST_STATUS} AS status, r.reason_text AS reason,
                r.decline_reason AS declineReason, r.created_at AS createdAt
           FROM support_identity_requests r WHERE r.support_case_id = ? ORDER BY r.id DESC LIMIT 1`,
        [supportCaseId],
      );
      return rows[0] ?? null;
    },

    async insertIdentityRequest(tx, { supportCaseId, organizationId, requestedByUserId, reasonText }) {
      const [result] = await tx.execute(
        'INSERT INTO support_identity_requests (support_case_id, organization_id, requested_by_user_id, reason_text) VALUES (?, ?, ?, ?)',
        [supportCaseId, organizationId, requestedByUserId, reasonText],
      );
      return String(result.insertId);
    },

    /** For Platform Admins: who asked, for which case and why. Never what the feedback says. */
    async listIdentityRequests(tx) {
      const [rows] = await tx.execute(
        `SELECT CAST(r.id AS CHAR) AS id, ${IDENTITY_REQUEST_STATUS} AS status, sc.case_ref AS caseRef,
                o.name AS organizationName, u.display_name AS requesterName, r.reason_text AS reason,
                r.decline_reason AS declineReason, r.created_at AS createdAt
           FROM support_identity_requests r
           JOIN support_cases sc ON sc.id = r.support_case_id
           JOIN organizations o ON o.id = r.organization_id
           JOIN users u ON u.id = r.requested_by_user_id
          ORDER BY r.id DESC LIMIT 100`,
      );
      return rows;
    },

    async lockIdentityRequest(tx, requestId) {
      const [rows] = await tx.execute(
        `SELECT r.id, r.organization_id AS organizationId, r.requested_by_user_id AS requestedByUserId, sc.case_ref AS caseRef,
                ${IDENTITY_REQUEST_STATUS} AS status
           FROM support_identity_requests r JOIN support_cases sc ON sc.id = r.support_case_id
          WHERE r.id = ? FOR UPDATE`,
        [requestId],
      );
      return rows[0] ?? null;
    },

    async declineIdentityRequest(tx, { requestId, userId, reasonText }) {
      await tx.execute(
        `UPDATE support_identity_requests
            SET declined_by_user_id = ?, decline_reason = ?, declined_at = UTC_TIMESTAMP(3), updated_at = UTC_TIMESTAMP(3)
          WHERE id = ?`,
        [userId, reasonText, requestId],
      );
    },

    async listPendingIdentityRequesters(tx, caseRef) {
      const [rows] = await tx.execute(
        `SELECT r.requested_by_user_id AS userId, r.organization_id AS organizationId
           FROM support_identity_requests r JOIN support_cases sc ON sc.id = r.support_case_id
          WHERE sc.case_ref = ? AND ${IDENTITY_REQUEST_STATUS} = 'pending'`,
        [caseRef],
      );
      return rows;
    },

    async listPlatformAdminIds(tx) {
      const [rows] = await tx.execute(
        "SELECT user_id AS userId FROM platform_role_grants WHERE role_code = 'platform_admin' AND status = 'active'",
      );
      return rows.map((row) => String(row.userId));
    },
  });
}
