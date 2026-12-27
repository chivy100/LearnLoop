import { policyParameters } from '../../config/policy-parameters.js';
import { runListQuery } from '../../shared/list-query.js';

// Content whose latest visibility decision was a platform hide or remove can only be restored at platform level.
const PLATFORM_HELD = `COALESCE((SELECT ma.moderator_scope IN ('platform_moderator', 'platform_admin') AND ma.action_type IN ('hide_content', 'remove_content')
            FROM moderation_actions ma
            WHERE ma.post_id <=> cr.post_id AND ma.comment_id <=> cr.comment_id
              AND ma.action_type IN ('hide_content', 'remove_content', 'restore_content')
            ORDER BY ma.created_at DESC, ma.id DESC LIMIT 1), 0) = 1`;
const STILL_HIDDEN = "cr.status = 'resolved' AND COALESCE(p.visibility_status, c.visibility_status) IN ('hidden_by_mod', 'removed_by_mod')";
const ALLOWED_GROUP_UPDATE_FIELDS = new Set(['name', 'topic', 'description']);

function reactionCountJson(prefix = 'r') {
  return `JSON_OBJECT('like', COUNT(IF(${prefix}.reaction_type = 'like', 1, NULL)),
          'helpful', COUNT(IF(${prefix}.reaction_type = 'helpful', 1, NULL)),
          'insightful', COUNT(IF(${prefix}.reaction_type = 'insightful', 1, NULL)),
          'thanks', COUNT(IF(${prefix}.reaction_type = 'thanks', 1, NULL)))`;
}

async function countOverdue(tx, where, params) {
  const [rows] = await tx.execute(
    `SELECT COUNT(*) AS total FROM content_reports cr JOIN study_groups sg ON sg.id = cr.study_group_id
      WHERE ${where} AND COALESCE(cr.escalated_at, cr.created_at) <= DATE_SUB(UTC_TIMESTAMP(3), INTERVAL IF(cr.severity = 'high', ${policyParameters.reportOverdueHighHours}, ${policyParameters.reportOverdueNormalHours}) HOUR)`,
    params,
  );
  return Number(rows[0]?.total ?? 0);
}

/**
 * Persistence layer for study groups, memberships, posts, comments, reactions,
 * content reports, moderation actions, and account-closure group cleanup.
 * Every query is parameterized and executes inside the caller's tx/connection facade.
 */
export function createCommunityRepository() {
  return Object.freeze({
    // --- Context loading & locking ---
    async findUserById(tx, userId) {
      const [rows] = await tx.execute('SELECT id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ? LIMIT 1', [userId]);
      return rows[0] ?? null;
    },

    async findUserByIdForShare(tx, userId) {
      const [rows] = await tx.execute('SELECT id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ? FOR SHARE', [userId]);
      return rows[0] ?? null;
    },

    async findActivePlatformRoles(tx, userId) {
      const [rows] = await tx.execute("SELECT role_code FROM platform_role_grants WHERE user_id = ? AND status = 'active' ORDER BY role_code ASC", [userId]);
      return rows.map((row) => row.role_code);
    },

    async findActivePlatformRolesForShare(tx, userId) {
      const [rows] = await tx.execute("SELECT role_code FROM platform_role_grants WHERE user_id = ? AND status = 'active' ORDER BY role_code ASC FOR SHARE", [userId]);
      return rows.map((row) => row.role_code);
    },

    async findGroupByPublicId(tx, groupPublicId) {
      const [rows] = await tx.execute('SELECT id, public_id, visibility, organization_id, name, topic, description, created_at, status FROM study_groups WHERE public_id = ? LIMIT 1', [groupPublicId]);
      return rows[0] ?? null;
    },

    async findGroupByIdWithLock(tx, groupId, { readOnly = false } = {}) {
      const groupLock = readOnly ? 'FOR SHARE' : 'FOR UPDATE';
      const [rows] = await tx.execute(`SELECT id, public_id, visibility, organization_id, name, topic, description, created_at, status FROM study_groups WHERE id = ? ${groupLock}`, [groupId]);
      return rows[0] ?? null;
    },

    async findOrganizationById(tx, organizationId) {
      const [rows] = await tx.execute('SELECT id, public_id, status FROM organizations WHERE id = ? LIMIT 1', [organizationId]);
      return rows[0] ?? null;
    },

    async findOrganizationByPublicId(tx, organizationPublicId) {
      const [rows] = await tx.execute('SELECT id, public_id, status FROM organizations WHERE public_id = ? LIMIT 1', [organizationPublicId]);
      return rows[0] ?? null;
    },

    async findOrganizationByIdForShare(tx, organizationId) {
      const [rows] = await tx.execute('SELECT id, public_id, status FROM organizations WHERE id = ? FOR SHARE', [organizationId]);
      return rows[0] ?? null;
    },

    async findOrgMembership(tx, organizationId, userId) {
      const [rows] = await tx.execute('SELECT id, user_id, organization_id, status, CAST(permission_version AS CHAR) AS permission_version FROM org_memberships WHERE organization_id = ? AND user_id = ? LIMIT 1', [organizationId, userId]);
      return rows[0] ?? null;
    },

    async findOrgMembershipForShare(tx, organizationId, userId) {
      const [rows] = await tx.execute('SELECT id, user_id, organization_id, status, CAST(permission_version AS CHAR) AS permission_version FROM org_memberships WHERE organization_id = ? AND user_id = ? FOR SHARE', [organizationId, userId]);
      return rows[0] ?? null;
    },

    async findActiveOrgRoles(tx, orgMembershipId) {
      const [rows] = await tx.execute("SELECT role_code FROM membership_roles WHERE org_membership_id = ? AND status = 'active' ORDER BY role_code ASC", [orgMembershipId]);
      return rows.map((row) => row.role_code);
    },

    async findGroupMembership(tx, groupId, userId) {
      const [rows] = await tx.execute('SELECT id, study_group_id, user_id, role_code, status FROM group_memberships WHERE study_group_id = ? AND user_id = ? LIMIT 1', [groupId, userId]);
      return rows[0] ?? null;
    },

    async findGroupMembershipWithLock(tx, groupId, userId, { readOnly = false } = {}) {
      const groupLock = readOnly ? 'FOR SHARE' : 'FOR UPDATE';
      const [rows] = await tx.execute(`SELECT id, study_group_id, user_id, role_code, status FROM group_memberships WHERE study_group_id = ? AND user_id = ? LIMIT 1 ${groupLock}`, [groupId, userId]);
      return rows[0] ?? null;
    },

    // --- Group discovery & CRUD ---
    async listPublicGroups(tx, { viewerId = null, pageSize, pageOffset, list = null }) {
      const viewerColumns = viewerId
        ? `,
          (SELECT gm.role_code FROM group_memberships gm WHERE gm.study_group_id = sg.id AND gm.user_id = ? AND gm.status = 'active') AS viewerRoleCode,
          (SELECT gm.status FROM group_memberships gm WHERE gm.study_group_id = sg.id AND gm.user_id = ?) AS membershipStatus`
        : '';
      const visible = viewerId
        ? `(sg.visibility IN ('public', 'restricted') OR (sg.visibility = 'org_restricted' AND EXISTS (
            SELECT 1 FROM org_memberships om JOIN organizations o ON o.id = om.organization_id
            WHERE om.organization_id = sg.organization_id AND om.user_id = ? AND om.status = 'active' AND o.status = 'approved'
              AND EXISTS (SELECT 1 FROM membership_roles mr WHERE mr.org_membership_id = om.id AND mr.status = 'active' AND mr.role_code IN ('learner', 'instructor', 'mentor', 'org_admin')))))`
        : "sg.visibility = 'public'";
      const params = viewerId ? [viewerId, viewerId, viewerId] : [];
      const select = `SELECT sg.public_id AS publicId, sg.name, sg.topic, sg.description, sg.visibility,
          sg.created_at AS createdAt, (SELECT COUNT(*) FROM group_memberships gm WHERE gm.study_group_id = sg.id AND gm.status = 'active') AS memberCount${viewerColumns}
        FROM study_groups sg WHERE sg.status = 'active' AND ${visible}`;
      if (list) {
        return runListQuery(tx, select, params, list);
      }
      const [rows] = await tx.execute(`${select}
        ORDER BY sg.created_at DESC, sg.id DESC LIMIT ? OFFSET ?`, [...params, pageSize, pageOffset]);
      return rows;
    },

    async listMyGroups(tx, { userId, list = null }) {
      const select = `SELECT sg.public_id AS publicId, sg.name, sg.topic, sg.description, sg.visibility,
            sg.created_at AS createdAt, gm.role_code AS roleCode, gm.status AS membershipStatus,
            (SELECT COUNT(*) FROM group_memberships all_gm WHERE all_gm.study_group_id = sg.id AND all_gm.status = 'active') AS memberCount
          FROM group_memberships gm JOIN study_groups sg ON sg.id = gm.study_group_id
          LEFT JOIN organizations o ON o.id = sg.organization_id
          LEFT JOIN org_memberships om ON om.organization_id = sg.organization_id AND om.user_id = gm.user_id
          WHERE gm.user_id = ? AND gm.status IN ('active', 'pending') AND sg.status = 'active'
            AND (sg.visibility <> 'org_restricted' OR (o.status = 'approved' AND om.status = 'active'
              AND EXISTS (SELECT 1 FROM membership_roles mr WHERE mr.org_membership_id = om.id AND mr.status = 'active' AND mr.role_code IN ('learner', 'instructor', 'mentor', 'org_admin'))))`;
      if (list) {
        return runListQuery(tx, select, [userId], list);
      }
      const [rows] = await tx.execute(`${select}
          ORDER BY sg.created_at DESC, sg.id DESC`, [userId]);
      return rows;
    },

    async insertStudyGroup(tx, { publicId, visibility, organizationId, name, topic, description, createdByUserId }) {
      await tx.execute(`INSERT INTO study_groups (public_id, visibility, organization_id, name, topic, description, created_by_user_id, status)
            VALUES (?, ?, ?, ?, ?, ?, ?, 'active')`, [publicId, visibility, organizationId, name, topic, description, createdByUserId]);
    },

    async findStudyGroupIdByPublicId(tx, publicId) {
      const [rows] = await tx.execute('SELECT id FROM study_groups WHERE public_id = ? LIMIT 1', [publicId]);
      return rows[0] ?? null;
    },

    async insertGroupOwnerMembership(tx, groupId, userId) {
      await tx.execute("INSERT INTO group_memberships (study_group_id, user_id, role_code, status) VALUES (?, ?, 'group_owner', 'active')", [groupId, userId]);
    },

    async upsertJoinMembership(tx, groupId, userId, status) {
      await tx.execute(`INSERT INTO group_memberships (study_group_id, user_id, role_code, status)
              VALUES (?, ?, 'member', ?)
              ON DUPLICATE KEY UPDATE role_code = 'member', status = VALUES(status), updated_at = UTC_TIMESTAMP(3)`, [groupId, userId, status]);
    },

    async findGroupMembershipSummary(tx, groupId, userId) {
      const [rows] = await tx.execute('SELECT role_code AS roleCode, status AS membershipStatus FROM group_memberships WHERE study_group_id = ? AND user_id = ? LIMIT 1', [groupId, userId]);
      return rows[0] ?? null;
    },

    async markMembershipLeft(tx, membershipId) {
      await tx.execute("UPDATE group_memberships SET status = 'left', role_code = 'member', updated_at = UTC_TIMESTAMP(3) WHERE id = ?", [membershipId]);
    },

    async findActiveUserIdByPublicId(tx, userPublicId) {
      const [rows] = await tx.execute("SELECT id FROM users WHERE public_id = ? AND status = 'active' LIMIT 1", [userPublicId]);
      return rows[0] ?? null;
    },

    async findUserIdByPublicId(tx, userPublicId) {
      const [rows] = await tx.execute('SELECT id FROM users WHERE public_id = ? LIMIT 1', [userPublicId]);
      return rows[0] ?? null;
    },

    async findMembershipForUpdate(tx, groupId, userId) {
      const [rows] = await tx.execute('SELECT id, role_code, status FROM group_memberships WHERE study_group_id = ? AND user_id = ? LIMIT 1 FOR UPDATE', [groupId, userId]);
      return rows[0] ?? null;
    },

    async findMembershipStatusForUpdate(tx, groupId, userId) {
      const [rows] = await tx.execute('SELECT id, status FROM group_memberships WHERE study_group_id = ? AND user_id = ? LIMIT 1 FOR UPDATE', [groupId, userId]);
      return rows[0] ?? null;
    },

    async updateMembershipRole(tx, membershipId, roleCode) {
      await tx.execute('UPDATE group_memberships SET role_code = ?, updated_at = UTC_TIMESTAMP(3) WHERE id = ?', [roleCode, membershipId]);
    },

    async promoteMembershipToOwner(tx, membershipId) {
      await tx.execute("UPDATE group_memberships SET role_code = 'group_owner', updated_at = UTC_TIMESTAMP(3) WHERE id = ?", [membershipId]);
    },

    async demoteMembershipToModerator(tx, membershipId) {
      await tx.execute("UPDATE group_memberships SET role_code = 'group_moderator', updated_at = UTC_TIMESTAMP(3) WHERE id = ?", [membershipId]);
    },

    async seedGroupModeratorOnboarding(tx, userId, groupId) {
      await tx.execute(
        `INSERT INTO user_onboarding_progress
               (user_id, program_key, latest_completed_version, dismissed_major_version, created_at, updated_at)
             VALUES (?, ?, NULL, NULL, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))
             ON DUPLICATE KEY UPDATE updated_at = updated_at`,
        [userId, `learnloop-core:group:${groupId}:group_moderator`],
      );
    },

    async countPendingReportsForGroup(tx, groupId) {
      const [rows] = await tx.execute("SELECT COUNT(*) AS total FROM content_reports WHERE study_group_id = ? AND status IN ('open', 'under_review', 'escalated')", [groupId]);
      return Number(rows[0]?.total ?? 0);
    },

    async archiveStudyGroup(tx, groupId) {
      await tx.execute("UPDATE study_groups SET status = 'archived', updated_at = UTC_TIMESTAMP(3) WHERE id = ?", [groupId]);
    },

    async updateStudyGroup(tx, groupId, input) {
      const fields = Object.keys(input).filter((field) => ALLOWED_GROUP_UPDATE_FIELDS.has(field));
      const assignments = fields.map((field) => `${field} = ?`).join(', ');
      await tx.execute(`UPDATE study_groups SET ${assignments}, updated_at = UTC_TIMESTAMP(3) WHERE id = ?`, [...fields.map((field) => input[field]), groupId]);
    },

    async updateMembershipStatus(tx, membershipId, nextStatus) {
      await tx.execute('UPDATE group_memberships SET status = ?, updated_at = UTC_TIMESTAMP(3) WHERE id = ?', [nextStatus, membershipId]);
    },

    async findPublicGroupDetail(tx, groupPublicId) {
      const [rows] = await tx.execute(`SELECT sg.public_id AS publicId, sg.name, sg.topic, sg.description, sg.visibility, sg.created_at AS createdAt,
            (SELECT COUNT(*) FROM group_memberships gm WHERE gm.study_group_id = sg.id AND gm.status = 'active') AS memberCount
          FROM study_groups sg WHERE sg.public_id = ? AND sg.visibility = 'public' AND sg.status = 'active' LIMIT 1`, [groupPublicId]);
      return rows[0] ?? null;
    },

    async countActiveMembers(tx, groupId) {
      const [rows] = await tx.execute("SELECT COUNT(*) AS memberCount FROM group_memberships WHERE study_group_id = ? AND status = 'active'", [groupId]);
      return rows[0]?.memberCount ?? 0;
    },

    async listGroupMembers(tx, { groupId, pageSize, pageOffset, list = null }) {
      const select = `SELECT u.public_id AS publicId,
            CASE WHEN u.status = 'disabled_pseudonymized' THEN '[Deleted User]' ELSE u.display_name END AS displayName,
            gm.role_code AS roleCode
          FROM group_memberships gm JOIN users u ON u.id = gm.user_id
          WHERE gm.study_group_id = ? AND gm.status = 'active'`;
      if (list) {
        return runListQuery(tx, select, [groupId], list);
      }
      const [rows] = await tx.execute(`${select}
          ORDER BY CASE gm.role_code WHEN 'group_owner' THEN 0 WHEN 'group_moderator' THEN 1 ELSE 2 END,
            CASE WHEN u.status = 'disabled_pseudonymized' THEN '[Deleted User]' ELSE u.display_name END ASC,
            gm.id ASC
          LIMIT ? OFFSET ?`, [groupId, pageSize + 1, pageOffset]);
      return rows;
    },

    async listJoinRequests(tx, { groupId, pageSize, pageOffset }) {
      const [rows] = await tx.execute(`SELECT u.public_id AS publicId, u.display_name AS displayName, gm.updated_at AS requestedAt
          FROM group_memberships gm JOIN users u ON u.id = gm.user_id
          WHERE gm.study_group_id = ? AND gm.status = 'pending' AND u.status = 'active'
          ORDER BY gm.updated_at ASC, gm.id ASC
          LIMIT ? OFFSET ?`, [groupId, pageSize + 1, pageOffset]);
      return rows;
    },

    // --- Posts, comments, reactions ---
    async findPublicGroupForThreads(tx, groupPublicId) {
      const [rows] = await tx.execute("SELECT id, public_id, name, topic, description, visibility, status FROM study_groups WHERE public_id = ? AND visibility = 'public' AND status = 'active' LIMIT 1", [groupPublicId]);
      return rows[0] ?? null;
    },

    async findPublicGroupId(tx, groupPublicId) {
      const [rows] = await tx.execute("SELECT id FROM study_groups WHERE public_id = ? AND visibility = 'public' AND status = 'active' LIMIT 1", [groupPublicId]);
      return rows[0] ?? null;
    },

    async listThreadPosts(tx, { groupId, viewerUserId = null, pageSize, pageOffset, list = null }) {
      const postViewerSql = viewerUserId
        ? '(SELECT r.reaction_type FROM content_reactions r WHERE r.post_id = p.id AND r.user_id = ? LIMIT 1) AS viewerReaction'
        : 'NULL AS viewerReaction';
      const baseParams = viewerUserId ? [viewerUserId, groupId] : [groupId];
      const select = `SELECT p.id, p.post_type AS postType, p.title, p.body, p.visibility_status AS visibilityStatus,
          p.created_at AS createdAt,
          CASE WHEN u.status = 'disabled_pseudonymized' THEN '[Deleted User]' ELSE u.display_name END AS authorDisplayName,
          ${viewerUserId ? "CASE WHEN u.status = 'active' THEN u.public_id END" : 'NULL'} AS authorPublicId,
          (SELECT ${reactionCountJson('r')} FROM content_reactions r WHERE r.post_id = p.id) AS reactionCounts,
          ${postViewerSql}
        FROM community_posts p JOIN users u ON u.id = p.author_user_id
        WHERE p.study_group_id = ? AND p.visibility_status = 'visible'`;
      if (list) {
        return { found: await runListQuery(tx, select, baseParams, list), posts: null };
      }
      const [posts] = await tx.execute(`${select}
          ORDER BY p.created_at DESC, p.id DESC LIMIT ? OFFSET ?`, [...baseParams, pageSize, pageOffset]);
      return { found: null, posts };
    },

    async listRankedCommentsForPosts(tx, { postIds, viewerUserId = null }) {
      if (!postIds.length) return [];
      const marks = postIds.map(() => '?').join(', ');
      const commentViewerSql = viewerUserId
        ? '(SELECT r.reaction_type FROM content_reactions r WHERE r.comment_id = c.id AND r.user_id = ? LIMIT 1) AS viewerReaction'
        : 'NULL AS viewerReaction';
      // Order follows the statement: the post ids in the CTE come before the viewer's reaction lookup.
      const commentParams = viewerUserId ? [...postIds, viewerUserId] : postIds;
      const [comments] = await tx.execute(`WITH ranked_comments AS (
          SELECT c.id, c.community_post_id, c.parent_comment_id, c.depth, c.body, c.visibility_status, c.created_at, c.author_user_id,
            ROW_NUMBER() OVER (PARTITION BY c.community_post_id ORDER BY c.depth ASC, c.created_at ASC, c.id ASC) AS page_row
          FROM post_comments c
          WHERE c.community_post_id IN (${marks}) AND c.visibility_status = 'visible'
        )
        SELECT c.id, c.community_post_id AS postId, c.parent_comment_id AS parentCommentId,
          c.depth, c.body, c.visibility_status AS visibilityStatus, c.created_at AS createdAt,
          CASE WHEN u.status = 'disabled_pseudonymized' THEN '[Deleted User]' ELSE u.display_name END AS authorDisplayName,
          ${viewerUserId ? "CASE WHEN u.status = 'active' THEN u.public_id END" : 'NULL'} AS authorPublicId,
          (SELECT ${reactionCountJson('r')} FROM content_reactions r WHERE r.comment_id = c.id) AS reactionCounts,
          ${commentViewerSql}
        FROM ranked_comments c JOIN users u ON u.id = c.author_user_id
        WHERE c.page_row <= 100
        ORDER BY c.community_post_id ASC, c.depth ASC, c.created_at ASC, c.id ASC`, commentParams);
      return comments;
    },

    async listThreadComments(tx, { postId, groupId, pageSize, pageOffset }) {
      const [rows] = await tx.execute(`SELECT c.id, c.community_post_id AS postId, c.parent_comment_id AS parentCommentId,
            c.depth, c.body, c.visibility_status AS visibilityStatus, c.created_at AS createdAt,
            CASE WHEN u.status = 'disabled_pseudonymized' THEN '[Deleted User]' ELSE u.display_name END AS authorDisplayName,
            (SELECT ${reactionCountJson('r')} FROM content_reactions r WHERE r.comment_id = c.id) AS reactionCounts
          FROM post_comments c JOIN users u ON u.id = c.author_user_id
          JOIN community_posts p ON p.id = c.community_post_id
          WHERE c.community_post_id = ? AND p.study_group_id = ? AND p.visibility_status = 'visible' AND c.visibility_status = 'visible'
          ORDER BY c.depth ASC, c.created_at ASC, c.id ASC LIMIT ? OFFSET ?`, [postId, groupId, pageSize, pageOffset]);
      return rows;
    },

    async insertPost(tx, { groupId, authorUserId, postType, title, body }) {
      const [result] = await tx.execute("INSERT INTO community_posts (study_group_id, author_user_id, post_type, title, body, visibility_status) VALUES (?, ?, ?, ?, ?, 'visible')", [groupId, authorUserId, postType, title, body]);
      return result.insertId;
    },

    async findVisiblePostForUpdate(tx, postId, groupId) {
      const [rows] = await tx.execute("SELECT id FROM community_posts WHERE id = ? AND study_group_id = ? AND visibility_status = 'visible' LIMIT 1 FOR UPDATE", [postId, groupId]);
      return rows[0] ?? null;
    },

    async findVisibleCommentForShare(tx, commentId, postId) {
      const [rows] = await tx.execute("SELECT id, depth FROM post_comments WHERE id = ? AND community_post_id = ? AND visibility_status = 'visible' LIMIT 1 FOR SHARE", [commentId, postId]);
      return rows[0] ?? null;
    },

    async insertComment(tx, { postId, parentCommentId, depth, authorUserId, body }) {
      const [result] = await tx.execute("INSERT INTO post_comments (community_post_id, parent_comment_id, depth, author_user_id, body, visibility_status) VALUES (?, ?, ?, ?, ?, 'visible')", [postId, parentCommentId, depth, authorUserId, body]);
      return result.insertId;
    },

    async findVisibleReactionTargetForShare(tx, { targetType, targetId, groupId }) {
      const table = targetType === 'post' ? 'community_posts' : 'post_comments';
      const scopeSql = targetType === 'post'
        ? 'study_group_id = ?'
        : 'community_post_id IN (SELECT id FROM community_posts WHERE study_group_id = ?)';
      const [rows] = await tx.execute(`SELECT id FROM ${table} WHERE id = ? AND ${scopeSql} AND visibility_status = 'visible' LIMIT 1 FOR SHARE`, [targetId, groupId]);
      return rows[0] ?? null;
    },

    async upsertReaction(tx, { targetType, userId, targetId, reactionType }) {
      const fk = targetType === 'post' ? 'post_id' : 'comment_id';
      await tx.execute(`INSERT INTO content_reactions (user_id, ${fk}, reaction_type) VALUES (?, ?, ?)
            ON DUPLICATE KEY UPDATE reaction_type = VALUES(reaction_type)`, [userId, targetId, reactionType]);
    },

    async deleteReaction(tx, { targetType, userId, targetId }) {
      const fk = targetType === 'post' ? 'post_id' : 'comment_id';
      await tx.execute(`DELETE FROM content_reactions WHERE user_id = ? AND ${fk} = ?`, [userId, targetId]);
    },

    // --- Reports & moderation ---
    async insertContentReport(tx, { reporterUserId, groupId, targetType, targetId, reasonCategory, details, severity }) {
      const column = targetType === 'post' ? 'post_id' : 'comment_id';
      const [result] = await tx.execute(`INSERT INTO content_reports (reporter_user_id, study_group_id, ${column}, reason_code, reason_detail, status, severity)
              VALUES (?, ?, ?, ?, ?, 'open', ?)`, [reporterUserId, groupId, targetId, reasonCategory, details, severity]);
      return result.insertId;
    },

    async listGroupModerationQueue(tx, { groupId, viewerUserId, hiddenView = false, pageSize, pageOffset, list = null }) {
      const select = `SELECT cr.id AS reportId, sg.public_id AS groupPublicId,
            CASE WHEN cr.post_id IS NULL THEN 'comment' ELSE 'post' END AS targetType,
            COALESCE(cr.post_id, cr.comment_id) AS targetId, cr.reason_code AS reasonCategory,
            cr.reason_detail AS details, cr.status, cr.created_at AS createdAt,
            cr.severity, CASE WHEN cr.severity = 'high' THEN 0 ELSE 1 END AS priority, cr.escalated_at AS escalatedAt,
            (SELECT au.display_name FROM users au WHERE au.id = cr.assigned_to_user_id) AS assigneeName,
            cr.assigned_to_user_id AS assigneeId, cr.reporter_user_id <=> ? AS reportedByMe,
            COALESCE(cr.escalated_at, cr.created_at) <= DATE_SUB(UTC_TIMESTAMP(3), INTERVAL IF(cr.severity = 'high', ${policyParameters.reportOverdueHighHours}, ${policyParameters.reportOverdueNormalHours}) HOUR) AS overdue,
            COALESCE(p.title, '') AS contentTitle, COALESCE(p.body, c.body) AS contentBody,
            COALESCE(CASE WHEN pu.status = 'disabled_pseudonymized' THEN '[Deleted User]' ELSE pu.display_name END,
              CASE WHEN cu.status = 'disabled_pseudonymized' THEN '[Deleted User]' ELSE cu.display_name END) AS authorDisplayName,
            COALESCE(p.visibility_status, c.visibility_status) AS visibilityStatus
          FROM content_reports cr JOIN study_groups sg ON sg.id = cr.study_group_id
          LEFT JOIN community_posts p ON p.id = cr.post_id LEFT JOIN users pu ON pu.id = p.author_user_id
          LEFT JOIN post_comments c ON c.id = cr.comment_id LEFT JOIN users cu ON cu.id = c.author_user_id
          WHERE cr.study_group_id = ? AND ${hiddenView ? `${STILL_HIDDEN} AND NOT ${PLATFORM_HELD}` : "cr.status IN ('open', 'under_review')"}`;
      if (list) {
        return { found: await runListQuery(tx, select, [viewerUserId, groupId], list), rows: null };
      }
      const [rows] = await tx.execute(`${select}
          ORDER BY priority ASC, cr.created_at ASC, cr.id ASC LIMIT ? OFFSET ?`, [viewerUserId, groupId, pageSize + 1, pageOffset]);
      return { found: null, rows };
    },

    async countOverdueGroupQueue(tx, groupId) {
      return countOverdue(tx, "cr.study_group_id = ? AND cr.status IN ('open', 'under_review')", [groupId]);
    },

    async listPlatformModerationQueue(tx, { viewerUserId, hiddenView = false, pageSize, pageOffset, list = null }) {
      const select = `SELECT cr.id AS reportId, sg.public_id AS groupPublicId,
            CASE WHEN cr.post_id IS NULL THEN 'comment' ELSE 'post' END AS targetType,
            COALESCE(cr.post_id, cr.comment_id) AS targetId, cr.reason_code AS reasonCategory,
            cr.reason_detail AS details, cr.status, cr.created_at AS createdAt,
            cr.severity, CASE WHEN cr.severity = 'high' THEN 0 ELSE 1 END AS priority, cr.escalated_at AS escalatedAt,
            (SELECT au.display_name FROM users au WHERE au.id = cr.assigned_to_user_id) AS assigneeName,
            cr.assigned_to_user_id AS assigneeId, cr.reporter_user_id <=> ? AS reportedByMe,
            COALESCE(cr.escalated_at, cr.created_at) <= DATE_SUB(UTC_TIMESTAMP(3), INTERVAL IF(cr.severity = 'high', ${policyParameters.reportOverdueHighHours}, ${policyParameters.reportOverdueNormalHours}) HOUR) AS overdue,
            COALESCE(p.title, '') AS contentTitle, COALESCE(p.body, c.body) AS contentBody,
            COALESCE(CASE WHEN pu.status = 'disabled_pseudonymized' THEN '[Deleted User]' ELSE pu.display_name END,
              CASE WHEN cu.status = 'disabled_pseudonymized' THEN '[Deleted User]' ELSE cu.display_name END) AS authorDisplayName,
            COALESCE(p.visibility_status, c.visibility_status) AS visibilityStatus
          FROM content_reports cr JOIN study_groups sg ON sg.id = cr.study_group_id
          LEFT JOIN community_posts p ON p.id = cr.post_id LEFT JOIN users pu ON pu.id = p.author_user_id
          LEFT JOIN post_comments c ON c.id = cr.comment_id LEFT JOIN users cu ON cu.id = c.author_user_id
          WHERE ${hiddenView ? `${STILL_HIDDEN} AND ${PLATFORM_HELD}` : "cr.status = 'escalated'"} AND (sg.organization_id IS NULL OR EXISTS (SELECT 1 FROM organizations o WHERE o.id = sg.organization_id AND o.status = 'approved'))`;
      if (list) {
        return { found: await runListQuery(tx, select, [viewerUserId], list), rows: null };
      }
      const [rows] = await tx.execute(`${select}
          ORDER BY priority ASC, cr.created_at ASC, cr.id ASC LIMIT ? OFFSET ?`, [viewerUserId, pageSize + 1, pageOffset]);
      return { found: null, rows };
    },

    async countOverduePlatformQueue(tx) {
      return countOverdue(tx, "cr.status = 'escalated' AND (sg.organization_id IS NULL OR EXISTS (SELECT 1 FROM organizations o WHERE o.id = sg.organization_id AND o.status = 'approved'))", []);
    },

    async findGroupPublicIdByReportId(tx, reportId) {
      const [rows] = await tx.execute('SELECT sg.public_id FROM content_reports cr JOIN study_groups sg ON sg.id = cr.study_group_id WHERE cr.id = ? LIMIT 1', [reportId]);
      return rows[0]?.public_id ?? null;
    },

    async findReportForModerationUpdate(tx, reportId, groupId) {
      const [rows] = await tx.execute(`SELECT id, study_group_id, post_id, comment_id, reporter_user_id, status FROM content_reports
            WHERE id = ? AND study_group_id = ? LIMIT 1 FOR UPDATE`, [reportId, groupId]);
      return rows[0] ?? null;
    },

    async isReportHeldByPlatform(tx, reportId) {
      const [rows] = await tx.execute(`SELECT ${PLATFORM_HELD} AS held FROM content_reports cr WHERE cr.id = ?`, [reportId]);
      return Boolean(Number(rows[0]?.held));
    },

    async findContentAuthorUserId(tx, targetType, targetId) {
      const table = targetType === 'post' ? 'community_posts' : 'post_comments';
      const [rows] = await tx.execute(`SELECT author_user_id FROM ${table} WHERE id = ?`, [targetId]);
      return rows[0]?.author_user_id ?? null;
    },

    async findActiveGroupOrgAffiliation(tx, groupId, userId) {
      const [rows] = await tx.execute(
        "SELECT om.id FROM study_groups sg JOIN org_memberships om ON om.organization_id = sg.organization_id AND om.status = 'active' WHERE sg.id = ? AND om.user_id = ? LIMIT 1",
        [groupId, userId],
      );
      return rows[0] ?? null;
    },

    async findUnaffiliatedPlatformModerator(tx, excludeUserId, groupId) {
      const [rows] = await tx.execute(
        `SELECT g.user_id FROM platform_role_grants g JOIN users u ON u.id = g.user_id AND u.status = 'active'
                  WHERE g.role_code = 'platform_moderator' AND g.status = 'active' AND g.user_id <> ?
                    AND NOT EXISTS (SELECT 1 FROM org_memberships om JOIN study_groups sg ON sg.organization_id = om.organization_id
                                     WHERE sg.id = ? AND om.user_id = g.user_id AND om.status = 'active') LIMIT 1`,
        [excludeUserId, groupId],
      );
      return rows[0] ?? null;
    },

    async findModerationTargetForUpdate(tx, targetType, targetId, groupId) {
      const targetSql = targetType === 'post'
        ? 'SELECT id, visibility_status FROM community_posts WHERE id = ? AND study_group_id = ? LIMIT 1 FOR UPDATE'
        : 'SELECT c.id, c.visibility_status FROM post_comments c JOIN community_posts p ON p.id = c.community_post_id WHERE c.id = ? AND p.study_group_id = ? LIMIT 1 FOR UPDATE';
      const [rows] = await tx.execute(targetSql, [targetId, groupId]);
      return rows[0] ?? null;
    },

    async updateContentVisibility(tx, targetType, targetId, visibilityStatus) {
      const table = targetType === 'post' ? 'community_posts' : 'post_comments';
      await tx.execute(`UPDATE ${table} SET visibility_status = ?, updated_at = UTC_TIMESTAMP(3) WHERE id = ?`, [visibilityStatus, targetId]);
    },

    async updateReportAfterModeration(tx, { reportId, action, reportStatus, moderatorUserId }) {
      await tx.execute(
        action === 'escalate'
          ? 'UPDATE content_reports SET status = ?, assigned_to_user_id = NULL, assigned_at = NULL, escalated_at = UTC_TIMESTAMP(3), updated_at = UTC_TIMESTAMP(3) WHERE id = ?'
          : 'UPDATE content_reports SET status = ?, assigned_to_user_id = ?, assigned_at = COALESCE(assigned_at, UTC_TIMESTAMP(3)), updated_at = UTC_TIMESTAMP(3) WHERE id = ?',
        action === 'escalate' ? [reportStatus, reportId] : [reportStatus, moderatorUserId, reportId],
      );
    },

    async insertModerationAction(tx, { reportId, groupId, targetType, targetId, moderatorUserId, scope, actionType, reasonText }) {
      const column = targetType === 'post' ? 'post_id' : 'comment_id';
      await tx.execute(`INSERT INTO moderation_actions (content_report_id, study_group_id, ${column}, moderator_user_id, moderator_scope, action_type, reason_text)
            VALUES (?, ?, ?, ?, ?, ?, ?)`, [reportId, groupId, targetId, moderatorUserId, scope, actionType, reasonText]);
    },

    async findReportForClaimUpdate(tx, reportId, groupId) {
      const [rows] = await tx.execute('SELECT id, status, severity, assigned_to_user_id, reporter_user_id FROM content_reports WHERE id = ? AND study_group_id = ? LIMIT 1 FOR UPDATE', [reportId, groupId]);
      return rows[0] ?? null;
    },

    async claimReport(tx, { reportId, severity, assigneeUserId }) {
      await tx.execute(
        "UPDATE content_reports SET status = IF(status = 'open', 'under_review', status), severity = ?, assigned_to_user_id = ?, assigned_at = UTC_TIMESTAMP(3), updated_at = UTC_TIMESTAMP(3) WHERE id = ?",
        [severity, assigneeUserId, reportId],
      );
    },

    // --- Account closure participant queries ---
    async lockUserMembershipsForClosure(tx, userId) {
      const [rows] = await tx.execute(
        `SELECT gm.id AS membership_id,
                gm.study_group_id,
                gm.user_id,
                gm.role_code,
                gm.status AS membership_status,
                sg.public_id AS group_public_id,
                sg.visibility,
                sg.organization_id,
                sg.status AS group_status
         FROM group_memberships gm
         JOIN study_groups sg ON sg.id = gm.study_group_id
         WHERE gm.user_id = ?
           AND gm.status IN ('pending', 'active')
         ORDER BY sg.id ASC
         FOR UPDATE`,
        [userId],
      );
      return rows;
    },

    async lockActiveGroupMembersForClosure(tx, groupId) {
      const [rows] = await tx.execute(
        `SELECT gm.id AS membership_id,
                  gm.user_id,
                  gm.role_code,
                  gm.status AS membership_status,
                  u.public_id AS user_public_id,
                  u.status AS user_status,
                  u.email_verified_at,
                  om.status AS org_membership_status,
                  EXISTS (SELECT 1 FROM membership_roles mr WHERE mr.org_membership_id = om.id AND mr.status = 'active'
                    AND mr.role_code IN ('learner', 'instructor', 'mentor', 'org_admin')) AS has_internal_org_role,
                  o.status AS organization_status
           FROM group_memberships gm
           JOIN study_groups sg ON sg.id = gm.study_group_id
           JOIN users u ON u.id = gm.user_id
           LEFT JOIN org_memberships om ON om.organization_id = sg.organization_id AND om.user_id = gm.user_id
           LEFT JOIN organizations o ON o.id = sg.organization_id
           WHERE gm.study_group_id = ?
             AND gm.status = 'active'
           ORDER BY gm.user_id ASC
           FOR UPDATE`,
        [groupId],
      );
      return rows;
    },

    async removeMembershipOnClosure(tx, membershipId) {
      await tx.execute(
        `UPDATE group_memberships
             SET status = 'removed', role_code = 'member', updated_at = UTC_TIMESTAMP(3)
             WHERE id = ?`,
        [membershipId],
      );
    },

    async archiveGroupOnClosure(tx, groupId) {
      await tx.execute(
        `UPDATE study_groups
             SET status = 'archived', updated_at = UTC_TIMESTAMP(3)
             WHERE id = ?`,
        [groupId],
      );
    },

    async promoteSuccessorToOwnerOnClosure(tx, membershipId) {
      await tx.execute(
        `UPDATE group_memberships
           SET role_code = 'group_owner', updated_at = UTC_TIMESTAMP(3)
           WHERE id = ?`,
        [membershipId],
      );
    },
  });
}
