/** Notices older than this are removed when their owner next marks something as read. */
export const NOTIFICATION_KEEP_DAYS = 180;

/** For a case `sc` and its pseudonymous link `fsr`: a staff step, or an identity access, not looked at yet. */
export const UNSEEN_FEEDBACK_UPDATE = `(EXISTS (SELECT 1 FROM case_status_history h
    WHERE h.support_case_id = sc.id AND h.actor_role_label <> 'learner' AND h.id > COALESCE(fsr.seen_history_id, 0))
  OR (SELECT COUNT(*) FROM support_identity_disclosures d
    WHERE d.support_case_id = sc.id AND d.sender_visible_at IS NOT NULL) > fsr.seen_disclosures)`;

const marks = (items) => items.map(() => '?').join(', ');

export function createNotificationRepository() {
  return Object.freeze({
    async findUsersWithUnread(tx, { userIds, event, subjectRef }) {
      const [rows] = await tx.execute(
        `SELECT DISTINCT user_id AS userId FROM user_notifications
          WHERE user_id IN (${marks(userIds)}) AND read_at IS NULL AND event_code = ? AND subject_ref <=> ?`,
        [...userIds, event, subjectRef],
      );
      return rows.map((row) => String(row.userId));
    },

    // A closed account gets nothing: its notices are deleted when it closes.
    async insertForUsers(tx, { userIds, organizationId, event, subjectRef, params }) {
      const [result] = await tx.execute(
        `INSERT INTO user_notifications (user_id, organization_id, event_code, subject_ref, params_json)
         SELECT u.id, ?, ?, ?, ? FROM users u
          WHERE u.id IN (${marks(userIds)}) AND u.status <> 'disabled_pseudonymized' ORDER BY u.id ASC`,
        [organizationId, event, subjectRef, JSON.stringify(params), ...userIds],
      );
      return Number(result?.affectedRows ?? 0);
    },

    async deleteForSubject(tx, { userId, organizationId, event, subjectRef }) {
      await tx.execute(
        'DELETE FROM user_notifications WHERE user_id = ? AND organization_id <=> ? AND event_code = ? AND subject_ref = ?',
        [userId, organizationId, event, subjectRef],
      );
    },

    async list(tx, { userId, beforeId = null, unreadOnly = false, limit }) {
      const [rows] = await tx.execute(
        `SELECT CAST(n.id AS CHAR) AS id, n.event_code AS event, n.params_json AS params, n.created_at AS createdAt, n.read_at AS readAt,
                o.public_id AS organizationPublicId, o.name AS organizationName
           FROM user_notifications n
           LEFT JOIN organizations o ON o.id = n.organization_id
          WHERE n.user_id = ?${beforeId ? ' AND n.id < ?' : ''}${unreadOnly ? ' AND n.read_at IS NULL' : ''}
          ORDER BY n.id DESC LIMIT ?`,
        [userId, ...(beforeId ? [beforeId] : []), limit + 1],
      );
      return rows;
    },

    async countUnread(tx, userId) {
      const [rows] = await tx.execute(
        'SELECT COUNT(*) AS total, CAST(MAX(id) AS CHAR) AS latestId FROM user_notifications WHERE user_id = ? AND read_at IS NULL',
        [userId],
      );
      return { total: Number(rows[0]?.total ?? 0), latestId: rows[0]?.latestId ?? null };
    },

    async markRead(tx, { userId, ids = null, upToId = null }) {
      const [scope, params] = ids ? [`id IN (${marks(ids)})`, ids] : ['id <= ?', [upToId]];
      const [result] = await tx.execute(
        `UPDATE user_notifications SET read_at = UTC_TIMESTAMP(3), updated_at = UTC_TIMESTAMP(3)
          WHERE user_id = ? AND read_at IS NULL AND ${scope}`,
        [userId, ...params],
      );
      return Number(result?.affectedRows ?? 0);
    },

    async deleteOld(tx, userId) {
      await tx.execute(
        `DELETE FROM user_notifications WHERE user_id = ? AND created_at < UTC_TIMESTAMP(3) - INTERVAL ${NOTIFICATION_KEEP_DAYS} DAY`,
        [userId],
      );
    },

    /** Feedback waiting for this person to act, per organization. Nothing about who sent it or when. */
    async countCasesWaiting(tx, userId) {
      const [rows] = await tx.execute(
        `SELECT o.public_id AS organizationPublicId, o.name AS organizationName, COUNT(*) AS total
           FROM org_memberships om
           JOIN organizations o ON o.id = om.organization_id AND o.status = 'approved'
           JOIN support_cases sc ON sc.organization_id = o.id
           JOIN feedback_submissions fs ON fs.id = sc.feedback_id
          WHERE om.user_id = ? AND om.status = 'active'
            AND EXISTS (SELECT 1 FROM membership_roles mr WHERE mr.org_membership_id = om.id AND mr.status = 'active'
                          AND mr.role_code IN ('instructor', 'mentor', 'org_admin'))
            AND ((sc.status = 'assigned' AND sc.assigned_handler_user_id = om.user_id)
              -- The sender asked to continue. Counted here rather than stored, so no time of their act is kept.
              OR (sc.status = 'in_progress' AND sc.assigned_handler_user_id = om.user_id
                  AND EXISTS (SELECT 1 FROM case_status_history h WHERE h.support_case_id = sc.id
                                AND h.from_status = 'responded' AND h.to_status = 'in_progress'))
              OR (sc.status IN ('received', 'classified') AND sc.assigned_handler_user_id IS NULL
                  AND (fs.target_recipient_user_id = om.user_id
                    OR (EXISTS (SELECT 1 FROM membership_roles ar
                                 WHERE ar.org_membership_id = om.id AND ar.status = 'active' AND ar.role_code = 'org_admin')
                        AND NOT EXISTS (SELECT 1 FROM org_memberships rm JOIN membership_roles rr ON rr.org_membership_id = rm.id
                                 WHERE rm.organization_id = sc.organization_id AND rm.user_id = fs.target_recipient_user_id
                                   AND rm.status = 'active' AND rr.status = 'active' AND rr.role_code IN ('instructor', 'mentor', 'org_admin'))))))
          GROUP BY o.id, o.public_id, o.name ORDER BY o.name ASC, o.id ASC`,
        [userId],
      );
      return rows.map((row) => ({ organizationPublicId: row.organizationPublicId, organizationName: row.organizationName, total: Number(row.total) }));
    },

    /** Own feedback with a staff step the sender has not looked at, found by the pseudonymous reference. */
    async hasSentFeedback(tx, senderRef) {
      const [rows] = await tx.execute('SELECT 1 FROM feedback_sender_refs WHERE sender_ref = ? LIMIT 1', [senderRef]);
      return rows.length > 0;
    },

    async listOwnedProposalOrganizations(tx, userId) {
      const [rows] = await tx.execute(
        `SELECT DISTINCT o.public_id AS organizationPublicId
           FROM improvement_proposals p JOIN organizations o ON o.id = p.organization_id
          WHERE p.owner_user_id = ?`,
        [userId],
      );
      return rows.map((row) => row.organizationPublicId);
    },

    async countFeedbackUpdates(tx, senderRef) {
      const [rows] = await tx.execute(
        `SELECT COUNT(*) AS total FROM feedback_sender_refs fsr
           JOIN support_cases sc ON sc.feedback_id = fsr.feedback_id
          WHERE fsr.sender_ref = ? AND ${UNSEEN_FEEDBACK_UPDATE}`,
        [senderRef],
      );
      return Number(rows[0]?.total ?? 0);
    },
  });
}
