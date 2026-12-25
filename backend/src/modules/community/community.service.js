import { policyParameters } from '../../config/policy-parameters.js';
import { rejectAfterAuthorizedAudit } from '../trust-governance/authz-tx.js';
import { parseListQuery, runListQuery, withPagination } from '../../shared/list-query.js';
import { randomUUID } from 'node:crypto';
import { AppError } from '../../http/error-envelope.js';
import { evaluateAuthorization, hasInternalOrgRole } from '../trust-governance/permission-policy.js';
import {
  parseCharterGatedAction,
  parseComment,
  parseContentReport,
  parseCreateGroup,
  parseGroupUpdate,
  parseMembershipDecision,
  parseModerationAction,
  parsePageSize,
  parsePageOffset,
  parsePost,
  parseReaction,
  parseModeratorRole,
} from './community.schemas.js';

const PUBLIC_GROUP_LIST = Object.freeze({ search: ['name', 'topic', 'description'], sorts: { createdAt: 'createdAt', name: 'name', members: 'memberCount' }, filters: { topic: 'topic' }, defaultSort: 'createdAt', defaultOrder: 'desc', tiebreak: 'publicId', ownsPaging: false });
const MY_GROUP_LIST = Object.freeze({ search: ['name', 'topic', 'description'], sorts: { createdAt: 'createdAt', name: 'name', members: 'memberCount' }, filters: { topic: 'topic', visibility: 'visibility' }, defaultSort: 'createdAt', defaultOrder: 'desc', tiebreak: 'publicId', ownsPaging: false });
const GROUP_MEMBER_LIST = Object.freeze({ search: ['displayName'], sorts: { name: 'displayName', role: 'roleCode' }, filters: { role: 'roleCode' }, defaultSort: 'name', defaultOrder: 'asc', tiebreak: 'publicId', ownsPaging: false });
const THREAD_LIST = Object.freeze({ search: ['title', 'body', 'authorDisplayName'], sorts: { createdAt: 'createdAt', title: 'title' }, filters: { postType: 'postType' }, defaultSort: 'createdAt', defaultOrder: 'desc', tiebreak: 'id', ownsPaging: false });
const QUEUE_LIST = Object.freeze({ search: ['contentTitle', 'contentBody', 'authorDisplayName'], sorts: { priority: 'priority', createdAt: 'createdAt', reason: 'reasonCategory' }, filters: { targetType: 'targetType', reason: 'reasonCategory' }, defaultSort: 'createdAt', defaultOrder: 'asc', tiebreak: 'reportId', ownsPaging: false });

// Content a platform moderator hid or removed can only be restored at platform level.
const PLATFORM_HELD = `EXISTS (SELECT 1 FROM moderation_actions ma WHERE ma.post_id <=> cr.post_id AND ma.comment_id <=> cr.comment_id
            AND ma.moderator_scope IN ('platform_moderator', 'platform_admin') AND ma.action_type IN ('hide_content', 'remove_content'))`;
const STILL_HIDDEN = "cr.status = 'resolved' AND COALESCE(p.visibility_status, c.visibility_status) IN ('hidden_by_mod', 'removed_by_mod')";

export const COMMUNITY_CHARTER_VERSION = '1.0';
export const COMMUNITY_CHARTER = Object.freeze({
  version: COMMUNITY_CHARTER_VERSION,
  principles: Object.freeze([
    'Respect people. Discuss ideas without personal attacks.',
    'Give constructive feedback and make room for different perspectives.',
    'Protect privacy. Do not post another person’s personal or private information.',
    'Do not abuse, harass, threaten, or spam other members.',
  ]),
});

function fail(statusCode, code, message) {
  return new AppError({ statusCode, code, message });
}
function notFound() { return fail(404, 'RESOURCE_NOT_FOUND', 'Community resource not found'); }
function unauthorized() { return fail(401, 'UNAUTHORIZED', 'Authentication required'); }
function requireMember(context) {
  if (!context.community?.groupMembership || context.community.groupMembership.status !== 'active') {
    throw fail(403, 'FORBIDDEN', 'Active study group membership is required');
  }
  return context.community.groupMembership;
}
function requireActiveGroup(context) {
  if (context.community?.group?.status !== 'active') throw fail(409, 'STATE_CONFLICT', 'This study group is not active');
  return context.community.group;
}
const VALID_VIEWER_REACTIONS = new Set(['like', 'helpful', 'insightful', 'thanks']);
function normalizeViewerReaction(value) {
  if (typeof value !== 'string') return null;
  const normalized = value.toLowerCase();
  return VALID_VIEWER_REACTIONS.has(normalized) ? normalized : null;
}
function isOwner(context) { return context.community?.groupMembership?.status === 'active' && context.community.groupMembership.role_code === 'group_owner'; }
function reactionCountJson(prefix = 'r') {
  return `JSON_OBJECT('like', COUNT(IF(${prefix}.reaction_type = 'like', 1, NULL)),
          'helpful', COUNT(IF(${prefix}.reaction_type = 'helpful', 1, NULL)),
          'insightful', COUNT(IF(${prefix}.reaction_type = 'insightful', 1, NULL)),
          'thanks', COUNT(IF(${prefix}.reaction_type = 'thanks', 1, NULL)))`;
}
// Every organisation scope in this module guards organisation-only space, so an outside partner
// is treated as a non-member. A revoked membership keeps its own error code.
function outsiderAsNonMember(membership, roles) {
  return membership?.status === 'active' && !hasInternalOrgRole(roles) ? null : membership;
}
async function loadCommunityContext(tx, { userId, groupPublicId = null, organizationPublicId = null, includePlatformRoles = false }) {
  if (!userId) return { user: null, orgScope: null, community: { group: null, groupMembership: null } };
  const [users] = await tx.execute('SELECT id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ? LIMIT 1', [userId]);
  const [platformRoleRows] = includePlatformRoles
    ? await tx.execute("SELECT role_code FROM platform_role_grants WHERE user_id = ? AND status = 'active' ORDER BY role_code ASC", [userId])
    : [[]];
  const user = users[0] ? { id: users[0].id, status: users[0].status, tokenVersion: users[0].token_version, platformRoles: platformRoleRows.map((row) => row.role_code) } : null;
  let group = null;
  if (groupPublicId) {
    const [groups] = await tx.execute('SELECT id, public_id, visibility, organization_id, name, topic, description, created_at, status FROM study_groups WHERE public_id = ? LIMIT 1', [groupPublicId]);
    group = groups[0] ?? null;
    if (!group) throw notFound();
  }
  const requestedOrgPublicId = group?.organization_id ? null : organizationPublicId;
  let organization = null;
  let membership = null;
  let roles = [];
  if (group?.organization_id || requestedOrgPublicId) {
    const [orgs] = group?.organization_id
      ? await tx.execute('SELECT id, public_id, status FROM organizations WHERE id = ? LIMIT 1', [group.organization_id])
      : await tx.execute('SELECT id, public_id, status FROM organizations WHERE public_id = ? LIMIT 1', [requestedOrgPublicId]);
    organization = orgs[0] ?? null;
    if (organization) {
      const [memberships] = await tx.execute('SELECT id, user_id, organization_id, status, CAST(permission_version AS CHAR) AS permission_version FROM org_memberships WHERE organization_id = ? AND user_id = ? LIMIT 1', [organization.id, userId]);
      membership = memberships[0] ?? null;
      if (membership) {
        const [roleRows] = await tx.execute("SELECT role_code FROM membership_roles WHERE org_membership_id = ? AND status = 'active' ORDER BY role_code ASC", [membership.id]);
        roles = roleRows.map((row) => row.role_code);
      }
    }
  }
  membership = outsiderAsNonMember(membership, roles);
  const orgScope = group?.organization_id || requestedOrgPublicId ? {
    requestedOrgId: group?.organization_id ?? organization?.id ?? null,
    organization: organization ? { id: organization.id, status: organization.status } : null,
    membership: membership ? {
      organizationId: membership.organization_id,
      userId: membership.user_id,
      status: membership.status,
      permissionVersion: membership.permission_version,
      roles,
    } : null,
    organizationPublicId: organization?.public_id ?? requestedOrgPublicId,
  } : null;
  let groupMembership = null;
  if (group) {
    const [rows] = await tx.execute('SELECT id, study_group_id, user_id, role_code, status FROM group_memberships WHERE study_group_id = ? AND user_id = ? LIMIT 1', [group.id, userId]);
    groupMembership = rows[0] ?? null;
  }
  return { user, orgScope, community: { group, groupMembership } };
}

// Read-only actions share the group lock so that readers of one group do not queue behind each other;
// every writer still takes it exclusively.
async function lockCommunityContext(tx, context, userId, { includePlatformRoles = false, readOnly = false } = {}) {
  const groupLock = readOnly ? 'FOR SHARE' : 'FOR UPDATE';
  let organization = context.orgScope?.organization ?? null;
  let orgMembership = context.orgScope?.membership ?? null;
  let group = context.community?.group ?? null;
  let groupMembership = context.community?.groupMembership ?? null;
  if (organization) {
    const [rows] = await tx.execute('SELECT id, public_id, status FROM organizations WHERE id = ? FOR SHARE', [organization.id]);
    organization = rows[0] ?? null;
  }
  const [userRows] = await tx.execute('SELECT id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ? FOR SHARE', [userId]);
  const [platformRoleRows] = includePlatformRoles
    ? await tx.execute("SELECT role_code FROM platform_role_grants WHERE user_id = ? AND status = 'active' ORDER BY role_code ASC FOR SHARE", [userId])
    : [[]];
  const user = userRows[0] ? { id: userRows[0].id, status: userRows[0].status, tokenVersion: userRows[0].token_version, platformRoles: platformRoleRows.map((row) => row.role_code) } : null;
  if (orgMembership) {
    const [rows] = await tx.execute('SELECT id, user_id, organization_id, status, CAST(permission_version AS CHAR) AS permission_version FROM org_memberships WHERE organization_id = ? AND user_id = ? FOR SHARE', [orgMembership.organizationId, orgMembership.userId]);
    orgMembership = rows[0] ?? null;
  }
  let roles = [];
  if (orgMembership) {
    const [roleRows] = await tx.execute("SELECT role_code FROM membership_roles WHERE org_membership_id = ? AND status = 'active' ORDER BY role_code ASC", [orgMembership.id]);
    roles = roleRows.map((row) => row.role_code);
  }
  orgMembership = outsiderAsNonMember(orgMembership, roles);
  if (group) {
    const [rows] = await tx.execute(`SELECT id, public_id, visibility, organization_id, name, topic, description, created_at, status FROM study_groups WHERE id = ? ${groupLock}`, [group.id]);
    group = rows[0] ?? null;
    if (!group) throw notFound();
    const [memberRows] = await tx.execute(`SELECT id, study_group_id, user_id, role_code, status FROM group_memberships WHERE study_group_id = ? AND user_id = ? LIMIT 1 ${groupLock}`, [group.id, userId]);
    groupMembership = memberRows[0] ?? null;
  }
  const orgScope = context.orgScope ? {
    ...context.orgScope,
    organization: organization ? { id: organization.id, status: organization.status } : null,
    membership: orgMembership ? {
      organizationId: orgMembership.organization_id,
      userId: orgMembership.user_id,
      status: orgMembership.status,
      permissionVersion: orgMembership.permission_version,
      roles,
    } : null,
  } : null;
  return { user, orgScope, community: { group, groupMembership } };
}

async function lockPlatformGroupContext(tx, context, userId) {
  let group = context.community?.group ?? null;
  if (!group) throw notFound();
  let organization = null;
  if (group.organization_id) {
    const [orgRows] = await tx.execute('SELECT id, public_id, status FROM organizations WHERE id = ? FOR SHARE', [group.organization_id]);
    organization = orgRows[0] ?? null;
    if (!organization || organization.status !== 'approved') throw fail(403, organization?.status === 'suspended' ? 'ORG_SUSPENDED' : 'FORBIDDEN', 'Organization-scoped moderation is unavailable for this organization');
  }
  const [userRows] = await tx.execute('SELECT id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ? FOR SHARE', [userId]);
  const [roleRows] = await tx.execute("SELECT role_code FROM platform_role_grants WHERE user_id = ? AND status = 'active' ORDER BY role_code ASC FOR SHARE", [userId]);
  const [groupRows] = await tx.execute('SELECT id, public_id, visibility, organization_id, name, topic, description, created_at, status FROM study_groups WHERE id = ? FOR UPDATE', [group.id]);
  group = groupRows[0] ?? null;
  if (!group || group.status !== 'active') throw notFound();
  return {
    user: userRows[0] ? { id: userRows[0].id, status: userRows[0].status, tokenVersion: userRows[0].token_version, platformRoles: roleRows.map((row) => row.role_code) } : null,
    orgScope: null,
    community: { group, groupMembership: null },
  };
}

async function countOverdue(tx, where, params) {
  const [rows] = await tx.execute(
    `SELECT COUNT(*) AS total FROM content_reports cr JOIN study_groups sg ON sg.id = cr.study_group_id
      WHERE ${where} AND COALESCE(cr.escalated_at, cr.created_at) <= DATE_SUB(UTC_TIMESTAMP(3), INTERVAL IF(cr.severity = 'high', ${policyParameters.reportOverdueHighHours}, ${policyParameters.reportOverdueNormalHours}) HOUR)`,
    params,
  );
  return Number(rows[0]?.total ?? 0);
}

export function createCommunityService({ dbGateway, coordinator, auditWriter }) {
  if (!dbGateway || typeof dbGateway.withTransaction !== 'function') throw new Error('Community requires DbGateway');
  if (!coordinator || typeof coordinator.runAuthorizedTransaction !== 'function') throw new Error('Community requires the shared trust-governance transaction coordinator');
  if (!auditWriter || typeof auditWriter.record !== 'function') throw new Error('Community requires the shared audit writer');

  function transact({ authContext, groupPublicId = null, organizationPublicId = null, auditEvent = null, requiredPlatformRoles = null, platformGroupScope = false, readOnly = false, action }) {
    if (!authContext?.userId) throw unauthorized();
    return coordinator.runAuthorizedTransaction({
      loadContext: async (tx) => {
        const context = await loadCommunityContext(tx, { userId: authContext.userId, groupPublicId, organizationPublicId, includePlatformRoles: Boolean(requiredPlatformRoles) });
        return platformGroupScope ? { ...context, orgScope: null } : context;
      },
      lockAuthorizedResources: ({ tx, liveContext }) => platformGroupScope
        ? lockPlatformGroupContext(tx, liveContext, authContext.userId)
        : lockCommunityContext(tx, liveContext, authContext.userId, { includePlatformRoles: Boolean(requiredPlatformRoles), readOnly }),
      authzCriteria: { expectedTokenVersion: authContext.tokenVersion, ...(requiredPlatformRoles ? { requiredPlatformRoles } : {}) },
      auditEvent,
      action,
      retrySafe: false,
    });
  }

  return Object.freeze({
    charter() { return COMMUNITY_CHARTER; },

    // Visitors discover public groups only. A signed-in member also discovers Restricted groups, to ask
    // to join, and the Org-restricted groups of organizations they actively belong to.
    async listPublicGroups({ authContext = null, limit = 20, offset = 0, query = undefined } = {}) {
      const list = parseListQuery(query, PUBLIC_GROUP_LIST);
      const pageSize = parsePageSize(limit === undefined ? undefined : String(limit));
      const pageOffset = Number.isSafeInteger(Number(offset)) && Number(offset) >= 0 ? Number(offset) : 0;
      const viewerId = authContext?.userId ?? null;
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
        const found = await dbGateway.withConnection((tx) => runListQuery(tx, select, params, list));
        return withPagination(found.rows, found.pagination);
      }
      const [rows] = await dbGateway.withConnection((tx) => tx.execute(`${select}
        ORDER BY sg.created_at DESC, sg.id DESC LIMIT ? OFFSET ?`, [...params, pageSize, pageOffset]));
      return rows;
    },

    async myGroups({ authContext, query = undefined }) {
      const list = parseListQuery(query, MY_GROUP_LIST);
      if (!authContext?.userId) throw unauthorized();
      return dbGateway.withTransaction(async (tx) => {
        const context = await loadCommunityContext(tx, { userId: authContext.userId });
        evaluateAuthorization({ user: context.user, expectedTokenVersion: authContext.tokenVersion, isMutation: false });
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
          const found = await runListQuery(tx, select, [authContext.userId], list);
          return withPagination(found.rows, found.pagination);
        }
        const [rows] = await tx.execute(`${select}
          ORDER BY sg.created_at DESC, sg.id DESC`, [authContext.userId]);
        return rows;
      });
    },

    async createGroup({ authContext, payload, requestId }) {
      const input = parseCreateGroup(payload);
      const publicId = randomUUID();
      return transact({
        authContext,
        organizationPublicId: input.organizationId,
        auditEvent: { requestId, actionCode: 'COMMUNITY_GROUP_CREATED', targetType: 'study_group', targetRef: publicId, outcome: 'success' },
        action: async ({ tx, liveContext }) => {
          evaluateAuthorization({ user: liveContext.user, expectedTokenVersion: authContext.tokenVersion, orgScope: liveContext.orgScope });
          if (input.visibility === 'org_restricted' && !liveContext.orgScope?.membership) throw fail(404, 'RESOURCE_NOT_FOUND', 'Organization resource not found');
          await tx.execute(`INSERT INTO study_groups (public_id, visibility, organization_id, name, topic, description, created_by_user_id, status)
            VALUES (?, ?, ?, ?, ?, ?, ?, 'active')`, [publicId, input.visibility, input.visibility === 'org_restricted' ? liveContext.orgScope.requestedOrgId : null, input.name, input.topic, input.description, authContext.userId]);
          const [groups] = await tx.execute('SELECT id FROM study_groups WHERE public_id = ? LIMIT 1', [publicId]);
          if (!groups[0]) throw fail(500, 'INTERNAL_ERROR', 'Study group could not be created');
          await tx.execute("INSERT INTO group_memberships (study_group_id, user_id, role_code, status) VALUES (?, ?, 'group_owner', 'active')", [groups[0].id, authContext.userId]);
          return { statusCode: 201, data: { publicId, name: input.name, topic: input.topic, description: input.description, visibility: input.visibility, roleCode: 'group_owner', membershipStatus: 'active' } };
        },
      });
    },

    async joinGroup({ authContext, groupPublicId, payload, requestId }) {
      parseCharterGatedAction(payload, []);
      return transact({
        authContext, groupPublicId,
        auditEvent: { requestId, actionCode: 'COMMUNITY_GROUP_JOINED', targetType: 'study_group', targetRef: groupPublicId, outcome: 'success' },
        action: async ({ tx, liveContext }) => {
          const group = liveContext.community.group;
          if (group.status !== 'active') throw fail(409, 'STATE_CONFLICT', 'This study group is not active');
          if (group.visibility === 'org_restricted' && !liveContext.orgScope?.membership) throw fail(404, 'RESOURCE_NOT_FOUND', 'Study group not found');
          const status = group.visibility === 'restricted' ? 'pending' : 'active';
          const current = liveContext.community.groupMembership;
          if (!current || ['left', 'removed'].includes(current.status)) {
            await tx.execute(`INSERT INTO group_memberships (study_group_id, user_id, role_code, status)
              VALUES (?, ?, 'member', ?)
              ON DUPLICATE KEY UPDATE role_code = 'member', status = VALUES(status), updated_at = UTC_TIMESTAMP(3)`, [group.id, authContext.userId, status]);
          }
          const [rows] = await tx.execute('SELECT role_code AS roleCode, status AS membershipStatus FROM group_memberships WHERE study_group_id = ? AND user_id = ? LIMIT 1', [group.id, authContext.userId]);
          return { statusCode: 200, data: rows[0] ?? null };
        },
      });
    },

    async leaveGroup({ authContext, groupPublicId, payload, requestId }) {
      parseCharterGatedAction(payload, []);
      return transact({
        authContext, groupPublicId,
        auditEvent: { requestId, actionCode: 'COMMUNITY_GROUP_LEFT', targetType: 'study_group', targetRef: groupPublicId, outcome: 'success' },
        action: async ({ tx, liveContext }) => {
          requireActiveGroup(liveContext);
          const member = requireMember(liveContext);
          if (member.role_code === 'group_owner') throw fail(409, 'LAST_GROUP_OWNER_PROTECTED', 'The Group Owner cannot leave. Hand the group to another member first, or archive it');
          await tx.execute("UPDATE group_memberships SET status = 'left', role_code = 'member', updated_at = UTC_TIMESTAMP(3) WHERE id = ?", [member.id]);
          return { statusCode: 200, data: { membershipStatus: 'left' } };
        },
      });
    },

    async transferOwnership({ authContext, groupPublicId, userPublicId, payload, requestId }) {
      parseCharterGatedAction(payload, []);
      return transact({
        authContext, groupPublicId,
        auditEvent: { requestId, actionCode: 'COMMUNITY_GROUP_OWNERSHIP_TRANSFERRED', targetType: 'study_group_member', targetRef: `${groupPublicId}:${userPublicId}`, outcome: 'success' },
        action: async ({ tx, liveContext }) => {
          const group = requireActiveGroup(liveContext);
          if (!isOwner(liveContext)) throw fail(403, 'FORBIDDEN', 'Only this study group’s owner can hand it over');
          const [users] = await tx.execute("SELECT id FROM users WHERE public_id = ? AND status = 'active' LIMIT 1", [userPublicId]);
          const [members] = users[0] ? await tx.execute('SELECT id, role_code, status FROM group_memberships WHERE study_group_id = ? AND user_id = ? LIMIT 1 FOR UPDATE', [group.id, users[0].id]) : [[]];
          if (!members[0] || members[0].status !== 'active' || members[0].role_code === 'group_owner') throw notFound();
          // Both rows change in this transaction, so the group is never left without an owner.
          await tx.execute("UPDATE group_memberships SET role_code = 'group_owner', updated_at = UTC_TIMESTAMP(3) WHERE id = ?", [members[0].id]);
          await tx.execute("UPDATE group_memberships SET role_code = 'group_moderator', updated_at = UTC_TIMESTAMP(3) WHERE id = ?", [liveContext.community.groupMembership.id]);
          await tx.execute(
            `INSERT INTO user_onboarding_progress
               (user_id, program_key, latest_completed_version, dismissed_major_version, created_at, updated_at)
             VALUES (?, ?, NULL, NULL, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))
             ON DUPLICATE KEY UPDATE updated_at = updated_at`,
            [users[0].id, `learnloop-core:group:${group.id}:group_moderator`],
          );
          return { statusCode: 200, data: { userPublicId, roleCode: 'group_owner' } };
        },
      });
    },

    async archiveGroup({ authContext, groupPublicId, payload, requestId }) {
      parseCharterGatedAction(payload, []);
      return transact({
        authContext, groupPublicId,
        auditEvent: { requestId, actionCode: 'COMMUNITY_GROUP_ARCHIVED', targetType: 'study_group', targetRef: groupPublicId, outcome: 'success' },
        action: async ({ tx, liveContext }) => {
          const group = requireActiveGroup(liveContext);
          if (!isOwner(liveContext)) throw fail(403, 'FORBIDDEN', 'Only this study group’s owner can archive it');
          // An archived group can no longer be moderated, so nothing may still be waiting.
          const [pending] = await tx.execute("SELECT COUNT(*) AS total FROM content_reports WHERE study_group_id = ? AND status IN ('open', 'under_review', 'escalated')", [group.id]);
          if (Number(pending[0]?.total)) throw fail(409, 'STATE_CONFLICT', 'Handle the pending reports before archiving this group');
          await tx.execute("UPDATE study_groups SET status = 'archived', updated_at = UTC_TIMESTAMP(3) WHERE id = ?", [group.id]);
          return { statusCode: 200, data: { publicId: groupPublicId, status: 'archived' } };
        },
      });
    },

    async assignGroupModerator({ authContext, groupPublicId, userPublicId, payload, requestId }) {
      const roleCode = parseModeratorRole(payload);
      return transact({
        authContext, groupPublicId,
        auditEvent: { requestId, actionCode: roleCode === 'group_moderator' ? 'COMMUNITY_GROUP_MODERATOR_GRANTED' : 'COMMUNITY_GROUP_MODERATOR_REVOKED', targetType: 'study_group_member', targetRef: `${groupPublicId}:${userPublicId}`, outcome: 'success' },
        action: async ({ tx, liveContext }) => {
          requireActiveGroup(liveContext);
          if (!isOwner(liveContext)) throw fail(403, 'FORBIDDEN', 'Only this study group’s owner can manage its moderator');
          const [users] = await tx.execute('SELECT id FROM users WHERE public_id = ? LIMIT 1', [userPublicId]);
          const [members] = users[0] ? await tx.execute("SELECT id, role_code, status FROM group_memberships WHERE study_group_id = ? AND user_id = ? LIMIT 1 FOR UPDATE", [liveContext.community.group.id, users[0].id]) : [[]];
          if (!members[0] || members[0].status !== 'active' || members[0].role_code === 'group_owner') throw notFound();
          await tx.execute('UPDATE group_memberships SET role_code = ?, updated_at = UTC_TIMESTAMP(3) WHERE id = ?', [roleCode, members[0].id]);
          if (roleCode === 'group_moderator') {
            await tx.execute(
              `INSERT INTO user_onboarding_progress
                 (user_id, program_key, latest_completed_version, dismissed_major_version, created_at, updated_at)
               VALUES (?, ?, NULL, NULL, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))
               ON DUPLICATE KEY UPDATE updated_at = updated_at`,
              [users[0].id, `learnloop-core:group:${liveContext.community.group.id}:group_moderator`],
            );
          }
          return { statusCode: 200, data: { userPublicId, roleCode } };
        },
      });
    },

    async updateGroup({ authContext, groupPublicId, payload, requestId }) {
      const input = parseGroupUpdate(payload);
      return transact({
        authContext, groupPublicId,
        auditEvent: { requestId, actionCode: 'COMMUNITY_GROUP_UPDATED', targetType: 'study_group', targetRef: groupPublicId, outcome: 'success' },
        action: async ({ tx, liveContext }) => {
          requireActiveGroup(liveContext);
          if (!isOwner(liveContext)) throw fail(403, 'FORBIDDEN', 'Only this study group’s owner can update it');
          const fields = Object.keys(input);
          const assignments = fields.map((field) => `${field} = ?`).join(', ');
          await tx.execute(`UPDATE study_groups SET ${assignments}, updated_at = UTC_TIMESTAMP(3) WHERE id = ?`, [...fields.map((field) => input[field]), liveContext.community.group.id]);
          return { statusCode: 200, data: { ...publicGroup({ ...liveContext.community.group, ...input }), publicId: groupPublicId } };
        },
      });
    },

    async reviewGroupMembership({ authContext, groupPublicId, userPublicId, payload, requestId }) {
      const decision = parseMembershipDecision(payload);
      return transact({
        authContext, groupPublicId,
        auditEvent: { requestId, actionCode: decision === 'approve' ? 'COMMUNITY_GROUP_MEMBERSHIP_APPROVED' : 'COMMUNITY_GROUP_MEMBERSHIP_REJECTED', targetType: 'study_group_member', targetRef: `${groupPublicId}:${userPublicId}`, outcome: 'success' },
        action: async ({ tx, liveContext }) => {
          requireActiveGroup(liveContext);
          if (!isOwner(liveContext)) throw fail(403, 'FORBIDDEN', 'Only this study group’s owner can decide membership requests');
          if (liveContext.community.group.visibility !== 'restricted') throw fail(409, 'STATE_CONFLICT', 'Membership approval applies only to Restricted groups');
          const [users] = await tx.execute('SELECT id FROM users WHERE public_id = ? LIMIT 1', [userPublicId]);
          if (!users[0]) throw notFound();
          const [members] = await tx.execute("SELECT id, status FROM group_memberships WHERE study_group_id = ? AND user_id = ? LIMIT 1 FOR UPDATE", [liveContext.community.group.id, users[0].id]);
          if (!members[0] || members[0].status !== 'pending') throw fail(409, 'STATE_CONFLICT', 'This membership request is no longer pending');
          const nextStatus = decision === 'approve' ? 'active' : 'removed';
          await tx.execute('UPDATE group_memberships SET status = ?, updated_at = UTC_TIMESTAMP(3) WHERE id = ?', [nextStatus, members[0].id]);
          return { statusCode: 200, data: { userPublicId, membershipStatus: nextStatus } };
        },
      });
    },

    async getGroup({ authContext = null, groupPublicId }) {
      if (!authContext?.userId) {
        const [rows] = await dbGateway.withConnection((tx) => tx.execute(`SELECT sg.public_id AS publicId, sg.name, sg.topic, sg.description, sg.visibility, sg.created_at AS createdAt,
            (SELECT COUNT(*) FROM group_memberships gm WHERE gm.study_group_id = sg.id AND gm.status = 'active') AS memberCount
          FROM study_groups sg WHERE sg.public_id = ? AND sg.visibility = 'public' AND sg.status = 'active' LIMIT 1`, [groupPublicId]));
        if (!rows[0]) throw notFound();
        return rows[0];
      }
      return transact({ authContext, groupPublicId, readOnly: true, action: async ({ tx, liveContext }) => {
        const group = liveContext.community.group;
        if (group.status !== 'active') throw notFound();
        if (group.visibility !== 'public' && (!liveContext.community.groupMembership || liveContext.community.groupMembership.status !== 'active')) throw notFound();
        const [rows] = await tx.execute("SELECT COUNT(*) AS memberCount FROM group_memberships WHERE study_group_id = ? AND status = 'active'", [group.id]);
        return { ...publicGroup(group), memberCount: rows[0]?.memberCount ?? 0, viewerRoleCode: liveContext.community.groupMembership?.status === 'active' ? liveContext.community.groupMembership.role_code : null };
      } });
    },

    async listGroupMembers({ authContext, groupPublicId, limit = 20, offset = 0, query = undefined }) {
      const list = parseListQuery(query, GROUP_MEMBER_LIST);
      const pageSize = parsePageSize(limit === undefined ? undefined : String(limit));
      const pageOffset = parsePageOffset(offset === undefined ? undefined : String(offset));
      return transact({ authContext, groupPublicId, readOnly: true, action: async ({ tx, liveContext }) => {
        requireActiveGroup(liveContext);
        requireMember(liveContext);
        const select = `SELECT u.public_id AS publicId,
            CASE WHEN u.status = 'disabled_pseudonymized' THEN '[Deleted User]' ELSE u.display_name END AS displayName,
            gm.role_code AS roleCode
          FROM group_memberships gm JOIN users u ON u.id = gm.user_id
          WHERE gm.study_group_id = ? AND gm.status = 'active'`;
        if (list) {
          const found = await runListQuery(tx, select, [liveContext.community.group.id], list);
          return { items: found.rows, pagination: found.pagination };
        }
        const [rows] = await tx.execute(`${select}
          ORDER BY CASE gm.role_code WHEN 'group_owner' THEN 0 WHEN 'group_moderator' THEN 1 ELSE 2 END,
            CASE WHEN u.status = 'disabled_pseudonymized' THEN '[Deleted User]' ELSE u.display_name END ASC,
            gm.id ASC
          LIMIT ? OFFSET ?`, [liveContext.community.group.id, pageSize + 1, pageOffset]);
        const hasMore = rows.length > pageSize;
        const items = hasMore ? rows.slice(0, pageSize) : rows;
        return { items, pagination: { limit: pageSize, offset: pageOffset, hasMore } };
      } });
    },

    // Requests waiting for a decision. The member list shows active members only, so without
    // this the owner of a Restricted group cannot learn whom there is to approve.
    async listJoinRequests({ authContext, groupPublicId, limit, offset }) {
      const pageSize = parsePageSize(limit === undefined ? undefined : String(limit));
      const pageOffset = parsePageOffset(offset === undefined ? undefined : String(offset));
      return transact({ authContext, groupPublicId, readOnly: true, action: async ({ tx, liveContext }) => {
        requireActiveGroup(liveContext);
        if (!isOwner(liveContext)) throw fail(403, 'FORBIDDEN', 'Only this study group’s owner can see membership requests');
        if (liveContext.community.group.visibility !== 'restricted') throw fail(409, 'STATE_CONFLICT', 'Membership approval applies only to Restricted groups');
        const [rows] = await tx.execute(`SELECT u.public_id AS publicId, u.display_name AS displayName, gm.updated_at AS requestedAt
          FROM group_memberships gm JOIN users u ON u.id = gm.user_id
          WHERE gm.study_group_id = ? AND gm.status = 'pending' AND u.status = 'active'
          ORDER BY gm.updated_at ASC, gm.id ASC
          LIMIT ? OFFSET ?`, [liveContext.community.group.id, pageSize + 1, pageOffset]);
        const hasMore = rows.length > pageSize;
        const items = hasMore ? rows.slice(0, pageSize) : rows;
        return { items, pagination: { limit: pageSize, offset: pageOffset, hasMore } };
      } });
    },

    async listThreads({ authContext = null, groupPublicId, limit = 20, offset = 0, query = undefined }) {
      const list = parseListQuery(query, THREAD_LIST);
      const pageSize = parsePageSize(limit === undefined ? undefined : String(limit));
      const pageOffset = Number.isSafeInteger(Number(offset)) && Number(offset) >= 0 ? Number(offset) : 0;
      const viewerUserId = authContext?.userId ?? null;
      const load = async (tx, group) => {
        const postViewerSql = viewerUserId
          ? '(SELECT r.reaction_type FROM content_reactions r WHERE r.post_id = p.id AND r.user_id = ? LIMIT 1) AS viewerReaction'
          : 'NULL AS viewerReaction';
        const postParams = viewerUserId ? [viewerUserId, group.id, pageSize, pageOffset] : [group.id, pageSize, pageOffset];
        const select = `SELECT p.id, p.post_type AS postType, p.title, p.body, p.visibility_status AS visibilityStatus,
          p.created_at AS createdAt,
          CASE WHEN u.status = 'disabled_pseudonymized' THEN '[Deleted User]' ELSE u.display_name END AS authorDisplayName,
          (SELECT ${reactionCountJson('r')} FROM content_reactions r WHERE r.post_id = p.id) AS reactionCounts,
          ${postViewerSql}
        FROM community_posts p JOIN users u ON u.id = p.author_user_id
        WHERE p.study_group_id = ? AND p.visibility_status = 'visible'`;
        const found = list ? await runListQuery(tx, select, postParams.slice(0, -2), list) : null;
        const posts = found ? found.rows : (await tx.execute(`${select}
          ORDER BY p.created_at DESC, p.id DESC LIMIT ? OFFSET ?`, postParams))[0];
        const paging = found ? { pagination: found.pagination } : {};
        if (posts.length === 0) return { group: publicGroup(group), posts: [], comments: [], ...paging };
        const ids = posts.map((post) => post.id);
        const marks = ids.map(() => '?').join(', ');
        const commentViewerSql = viewerUserId
          ? '(SELECT r.reaction_type FROM content_reactions r WHERE r.comment_id = c.id AND r.user_id = ? LIMIT 1) AS viewerReaction'
          : 'NULL AS viewerReaction';
        // Order follows the statement: the post ids in the CTE come before the viewer's reaction lookup.
        const commentParams = viewerUserId ? [...ids, viewerUserId] : ids;
        const [comments] = await tx.execute(`WITH ranked_comments AS (
          SELECT c.id, c.community_post_id, c.parent_comment_id, c.depth, c.body, c.visibility_status, c.created_at, c.author_user_id,
            ROW_NUMBER() OVER (PARTITION BY c.community_post_id ORDER BY c.depth ASC, c.created_at ASC, c.id ASC) AS page_row
          FROM post_comments c
          WHERE c.community_post_id IN (${marks}) AND c.visibility_status = 'visible'
        )
        SELECT c.id, c.community_post_id AS postId, c.parent_comment_id AS parentCommentId,
          c.depth, c.body, c.visibility_status AS visibilityStatus, c.created_at AS createdAt,
          CASE WHEN u.status = 'disabled_pseudonymized' THEN '[Deleted User]' ELSE u.display_name END AS authorDisplayName,
          (SELECT ${reactionCountJson('r')} FROM content_reactions r WHERE r.comment_id = c.id) AS reactionCounts,
          ${commentViewerSql}
        FROM ranked_comments c JOIN users u ON u.id = c.author_user_id
        WHERE c.page_row <= 100
        ORDER BY c.community_post_id ASC, c.depth ASC, c.created_at ASC, c.id ASC`, commentParams);
        return {
          group: publicGroup(group), ...paging,
          posts: posts.map((post) => ({ ...post, viewerReaction: viewerUserId ? normalizeViewerReaction(post.viewerReaction) : null })),
          comments: comments.map((comment) => ({ ...comment, viewerReaction: viewerUserId ? normalizeViewerReaction(comment.viewerReaction) : null })),
        };
      };
      if (!authContext?.userId) {
        const [groups] = await dbGateway.withConnection((tx) => tx.execute("SELECT id, public_id, name, topic, description, visibility, status FROM study_groups WHERE public_id = ? AND visibility = 'public' AND status = 'active' LIMIT 1", [groupPublicId]));
        if (!groups[0]) throw notFound();
        return dbGateway.withConnection((tx) => load(tx, groups[0]));
      }
      return transact({ authContext, groupPublicId, readOnly: true, action: async ({ tx, liveContext }) => {
        const group = liveContext.community.group;
        if (group.status !== 'active') throw notFound();
        if (group.visibility !== 'public' && (!liveContext.community.groupMembership || liveContext.community.groupMembership.status !== 'active')) throw notFound();
        return load(tx, group);
      } });
    },

    async listThreadComments({ authContext = null, groupPublicId, postId, limit = 50, offset = 0 }) {
      const pageSize = parsePageSize(limit === undefined ? undefined : String(limit), 50);
      const pageOffset = Number.isSafeInteger(Number(offset)) && Number(offset) >= 0 ? Number(offset) : 0;
      const queryComments = async (tx, group) => {
        const [rows] = await tx.execute(`SELECT c.id, c.community_post_id AS postId, c.parent_comment_id AS parentCommentId,
            c.depth, c.body, c.visibility_status AS visibilityStatus, c.created_at AS createdAt,
            CASE WHEN u.status = 'disabled_pseudonymized' THEN '[Deleted User]' ELSE u.display_name END AS authorDisplayName,
            (SELECT ${reactionCountJson('r')} FROM content_reactions r WHERE r.comment_id = c.id) AS reactionCounts
          FROM post_comments c JOIN users u ON u.id = c.author_user_id
          JOIN community_posts p ON p.id = c.community_post_id
          WHERE c.community_post_id = ? AND p.study_group_id = ? AND p.visibility_status = 'visible' AND c.visibility_status = 'visible'
          ORDER BY c.depth ASC, c.created_at ASC, c.id ASC LIMIT ? OFFSET ?`, [postId, group.id, pageSize, pageOffset]);
        return rows;
      };
      if (!authContext?.userId) {
        const [groups] = await dbGateway.withConnection((tx) => tx.execute("SELECT id FROM study_groups WHERE public_id = ? AND visibility = 'public' AND status = 'active' LIMIT 1", [groupPublicId]));
        if (!groups[0]) throw notFound();
        return dbGateway.withConnection((tx) => queryComments(tx, groups[0]));
      }
      return transact({ authContext, groupPublicId, action: async ({ tx, liveContext }) => {
        const group = liveContext.community.group;
        if (group.status !== 'active') throw notFound();
        if (group.visibility !== 'public' && (!liveContext.community.groupMembership || liveContext.community.groupMembership.status !== 'active')) throw notFound();
        return queryComments(tx, group);
      } });
    },

    async createPost({ authContext, groupPublicId, payload }) {
      const input = parsePost(payload);
      return transact({ authContext, groupPublicId,
        action: async ({ tx, liveContext }) => {
          requireActiveGroup(liveContext);
          requireMember(liveContext);
          const [result] = await tx.execute("INSERT INTO community_posts (study_group_id, author_user_id, post_type, title, body, visibility_status) VALUES (?, ?, ?, ?, ?, 'visible')", [liveContext.community.group.id, authContext.userId, input.postType, input.title, input.body]);
          return { statusCode: 201, data: { id: result.insertId, title: input.title, body: input.body, postType: input.postType } };
        },
      });
    },

    async createComment({ authContext, groupPublicId, postId, payload }) {
      const input = parseComment(payload);
      return transact({ authContext, groupPublicId,
        action: async ({ tx, liveContext }) => {
          requireActiveGroup(liveContext);
          requireMember(liveContext);
          const [postRows] = await tx.execute("SELECT id FROM community_posts WHERE id = ? AND study_group_id = ? AND visibility_status = 'visible' LIMIT 1 FOR UPDATE", [postId, liveContext.community.group.id]);
          if (!postRows[0]) throw notFound();
          let depth = 1;
          let parentId = null;
          if (input.parentCommentId !== null) {
            const [parentRows] = await tx.execute("SELECT id, depth FROM post_comments WHERE id = ? AND community_post_id = ? AND visibility_status = 'visible' LIMIT 1 FOR SHARE", [input.parentCommentId, postRows[0].id]);
            if (!parentRows[0]) throw notFound();
            if (Number(parentRows[0].depth) >= 2) throw fail(422, 'COMMENT_DEPTH_EXCEEDED', 'Replies cannot be nested deeper than two levels');
            depth = Number(parentRows[0].depth) + 1;
            parentId = parentRows[0].id;
          }
          const [result] = await tx.execute("INSERT INTO post_comments (community_post_id, parent_comment_id, depth, author_user_id, body, visibility_status) VALUES (?, ?, ?, ?, ?, 'visible')", [postRows[0].id, parentId, depth, authContext.userId, input.body]);
          return { statusCode: 201, data: { id: result.insertId, depth, parentCommentId: parentId, body: input.body } };
        },
      });
    },

    async react({ authContext, groupPublicId, targetType, targetId, payload }) {
      const reactionType = parseReaction(payload);
      if (!['post', 'comment'].includes(targetType)) throw fail(422, 'INVALID_REACTION_TYPE', 'Reaction target is invalid');
      return transact({ authContext, groupPublicId,
        action: async ({ tx, liveContext }) => {
          requireActiveGroup(liveContext);
          requireMember(liveContext);
          const table = targetType === 'post' ? 'community_posts' : 'post_comments';
          const fk = targetType === 'post' ? 'post_id' : 'comment_id';
          const [targets] = await tx.execute(`SELECT id FROM ${table} WHERE id = ? AND ${targetType === 'post' ? 'study_group_id = ? AND ' : 'community_post_id IN (SELECT id FROM community_posts WHERE study_group_id = ?) AND '} visibility_status = 'visible' LIMIT 1 FOR SHARE`, [targetId, liveContext.community.group.id]);
          if (!targets[0]) throw notFound();
          await tx.execute(`INSERT INTO content_reactions (user_id, ${fk}, reaction_type) VALUES (?, ?, ?)
            ON DUPLICATE KEY UPDATE reaction_type = VALUES(reaction_type)`, [authContext.userId, targets[0].id, reactionType]);
          return { statusCode: 200, data: { targetType, targetId, reactionType } };
        },
      });
    },

    async reportContent({ authContext, groupPublicId, payload, requestId }) {
      const input = parseContentReport(payload);
      return transact({ authContext, groupPublicId: groupPublicId ?? input.groupPublicId,
        auditEvent: { requestId, actionCode: 'COMMUNITY_CONTENT_REPORTED', targetType: 'community_content', targetRef: `${input.targetType}:${input.targetId}`, outcome: 'success', metadata: { reasonCategory: input.reasonCategory } },
        action: async ({ tx, liveContext }) => {
          const group = requireActiveGroup(liveContext);
          requireMember(liveContext);
          const targetTable = input.targetType === 'post' ? 'community_posts' : 'post_comments';
          const groupPredicate = input.targetType === 'post' ? 'study_group_id = ?' : 'community_post_id IN (SELECT id FROM community_posts WHERE study_group_id = ?)';
          const [targets] = await tx.execute(`SELECT id FROM ${targetTable} WHERE id = ? AND ${groupPredicate} AND visibility_status = 'visible' LIMIT 1 FOR SHARE`, [input.targetId, group.id]);
          if (!targets[0]) throw notFound();
          try {
            const [result] = await tx.execute(`INSERT INTO content_reports (reporter_user_id, study_group_id, ${input.targetType === 'post' ? 'post_id' : 'comment_id'}, reason_code, reason_detail, status, severity)
              VALUES (?, ?, ?, ?, ?, 'open', ?)`, [authContext.userId, group.id, targets[0].id, input.reasonCategory, input.details, HIGH_SEVERITY_REASONS.has(input.reasonCategory) ? 'high' : 'normal']);
            return { statusCode: 201, data: { reportId: result.insertId, status: 'open' } };
          } catch (error) {
            if (error?.errno === 1062 || error?.code === 'ER_DUP_ENTRY') throw fail(409, 'DUPLICATE_OPEN_REPORT', 'You already have an active report for this content');
            throw error;
          }
        },
      });
    },

    async groupModerationQueue({ authContext, groupPublicId, limit = 20, offset = 0, query = undefined }) {
      const list = parseListQuery(query, QUEUE_LIST);
      const pageSize = parsePageSize(limit === undefined ? undefined : String(limit));
      const pageOffset = parsePageOffset(offset === undefined ? undefined : String(offset));
      return transact({ authContext, groupPublicId, action: async ({ tx, liveContext }) => {
        const group = requireActiveGroup(liveContext);
        const roleCode = requireMember(liveContext).role_code;
        if (!['group_owner', 'group_moderator'].includes(roleCode)) throw fail(403, 'FORBIDDEN', 'Group Moderator access is required');
        const select = `SELECT cr.id AS reportId, sg.public_id AS groupPublicId,
            CASE WHEN cr.post_id IS NULL THEN 'comment' ELSE 'post' END AS targetType,
            COALESCE(cr.post_id, cr.comment_id) AS targetId, cr.reason_code AS reasonCategory,
            cr.reason_detail AS details, cr.status, cr.created_at AS createdAt,
            cr.severity, CASE WHEN cr.severity = 'high' THEN 0 ELSE 1 END AS priority, cr.escalated_at AS escalatedAt,
            (SELECT au.display_name FROM users au WHERE au.id = cr.assigned_to_user_id) AS assigneeName,
            cr.assigned_to_user_id AS assigneeId,
            COALESCE(cr.escalated_at, cr.created_at) <= DATE_SUB(UTC_TIMESTAMP(3), INTERVAL IF(cr.severity = 'high', ${policyParameters.reportOverdueHighHours}, ${policyParameters.reportOverdueNormalHours}) HOUR) AS overdue,
            COALESCE(p.title, '') AS contentTitle, COALESCE(p.body, c.body) AS contentBody,
            COALESCE(CASE WHEN pu.status = 'disabled_pseudonymized' THEN '[Deleted User]' ELSE pu.display_name END,
              CASE WHEN cu.status = 'disabled_pseudonymized' THEN '[Deleted User]' ELSE cu.display_name END) AS authorDisplayName,
            COALESCE(p.visibility_status, c.visibility_status) AS visibilityStatus
          FROM content_reports cr JOIN study_groups sg ON sg.id = cr.study_group_id
          LEFT JOIN community_posts p ON p.id = cr.post_id LEFT JOIN users pu ON pu.id = p.author_user_id
          LEFT JOIN post_comments c ON c.id = cr.comment_id LEFT JOIN users cu ON cu.id = c.author_user_id
          WHERE cr.study_group_id = ? AND ${query?.view === 'hidden' ? `${STILL_HIDDEN} AND NOT ${PLATFORM_HELD}` : "cr.status IN ('open', 'under_review')"}`;
        // Counted after the page is read, over the whole queue.
        const countAll = () => (query?.view === 'hidden' ? 0 : countOverdue(tx, "cr.study_group_id = ? AND cr.status IN ('open', 'under_review')", [group.id]));
        if (list) {
          const found = await runListQuery(tx, select, [group.id], list);
          return { items: found.rows.map((row) => queueItem(row, authContext.userId)), pagination: { ...found.pagination, overdueTotal: await countAll() } };
        }
        const [rows] = await tx.execute(`${select}
          ORDER BY priority ASC, cr.created_at ASC, cr.id ASC LIMIT ? OFFSET ?`, [group.id, pageSize + 1, pageOffset]);
        const hasMore = rows.length > pageSize;
        const items = (hasMore ? rows.slice(0, pageSize) : rows).map((row) => queueItem(row, authContext.userId));
        return { items, pagination: { limit: pageSize, offset: pageOffset, hasMore, overdueTotal: await countAll() } };
      } });
    },

    async platformModerationQueue({ authContext, limit = 20, offset = 0, query = undefined }) {
      const list = parseListQuery(query, QUEUE_LIST);
      const pageSize = parsePageSize(limit === undefined ? undefined : String(limit));
      const pageOffset = parsePageOffset(offset === undefined ? undefined : String(offset));
      return transact({ authContext, requiredPlatformRoles: ['platform_moderator'], action: async ({ tx }) => {
        const select = `SELECT cr.id AS reportId, sg.public_id AS groupPublicId,
            CASE WHEN cr.post_id IS NULL THEN 'comment' ELSE 'post' END AS targetType,
            COALESCE(cr.post_id, cr.comment_id) AS targetId, cr.reason_code AS reasonCategory,
            cr.reason_detail AS details, cr.status, cr.created_at AS createdAt,
            cr.severity, CASE WHEN cr.severity = 'high' THEN 0 ELSE 1 END AS priority, cr.escalated_at AS escalatedAt,
            (SELECT au.display_name FROM users au WHERE au.id = cr.assigned_to_user_id) AS assigneeName,
            cr.assigned_to_user_id AS assigneeId,
            COALESCE(cr.escalated_at, cr.created_at) <= DATE_SUB(UTC_TIMESTAMP(3), INTERVAL IF(cr.severity = 'high', ${policyParameters.reportOverdueHighHours}, ${policyParameters.reportOverdueNormalHours}) HOUR) AS overdue,
            COALESCE(p.title, '') AS contentTitle, COALESCE(p.body, c.body) AS contentBody,
            COALESCE(CASE WHEN pu.status = 'disabled_pseudonymized' THEN '[Deleted User]' ELSE pu.display_name END,
              CASE WHEN cu.status = 'disabled_pseudonymized' THEN '[Deleted User]' ELSE cu.display_name END) AS authorDisplayName,
            COALESCE(p.visibility_status, c.visibility_status) AS visibilityStatus
          FROM content_reports cr JOIN study_groups sg ON sg.id = cr.study_group_id
          LEFT JOIN community_posts p ON p.id = cr.post_id LEFT JOIN users pu ON pu.id = p.author_user_id
          LEFT JOIN post_comments c ON c.id = cr.comment_id LEFT JOIN users cu ON cu.id = c.author_user_id
          WHERE ${query?.view === 'hidden' ? `${STILL_HIDDEN} AND ${PLATFORM_HELD}` : "cr.status = 'escalated'"} AND (sg.organization_id IS NULL OR EXISTS (SELECT 1 FROM organizations o WHERE o.id = sg.organization_id AND o.status = 'approved'))`;
        // Counted after the page is read, over the whole queue.
        const countAll = () => (query?.view === 'hidden' ? 0 : countOverdue(tx, "cr.status = 'escalated' AND (sg.organization_id IS NULL OR EXISTS (SELECT 1 FROM organizations o WHERE o.id = sg.organization_id AND o.status = 'approved'))", []));
        if (list) {
          const found = await runListQuery(tx, select, [], list);
          return { items: found.rows.map((row) => queueItem(row, authContext.userId)), pagination: { ...found.pagination, overdueTotal: await countAll() } };
        }
        const [rows] = await tx.execute(`${select}
          ORDER BY priority ASC, cr.created_at ASC, cr.id ASC LIMIT ? OFFSET ?`, [pageSize + 1, pageOffset]);
        const hasMore = rows.length > pageSize;
        const items = (hasMore ? rows.slice(0, pageSize) : rows).map((row) => queueItem(row, authContext.userId));
        return { items, pagination: { limit: pageSize, offset: pageOffset, hasMore, overdueTotal: await countAll() } };
      } });
    },

    async moderateReport({ authContext, reportId, groupPublicId = null, platform = false, payload, requestId }) {
      const input = parseModerationAction(payload);
      let resolvedGroupPublicId = groupPublicId;
      if (platform) {
        await transact({ authContext, requiredPlatformRoles: ['platform_moderator'], action: async () => null });
        const [rows] = await dbGateway.withConnection((tx) => tx.execute('SELECT sg.public_id FROM content_reports cr JOIN study_groups sg ON sg.id = cr.study_group_id WHERE cr.id = ? LIMIT 1', [reportId]));
        if (!rows[0]) throw notFound();
        resolvedGroupPublicId = rows[0].public_id;
      }
      if (!resolvedGroupPublicId) throw notFound();
      const actionTypes = { hide: 'hide_content', remove: 'remove_content', restore: 'restore_content', warn: 'warn_author', dismiss: 'dismiss_report', escalate: 'escalate_to_platform' };
      return transact({ authContext, groupPublicId: resolvedGroupPublicId, platformGroupScope: platform,
        requiredPlatformRoles: platform ? ['platform_moderator'] : null,
        auditEvent: { requestId, actionCode: `COMMUNITY_MODERATION_${input.action.toUpperCase()}`, targetType: 'content_report', targetRef: String(reportId), outcome: 'success' },
        action: async ({ tx, liveContext }) => {
          const group = requireActiveGroup(liveContext);
          let scope;
          if (platform) {
            if (input.action === 'escalate') throw fail(409, 'STATE_CONFLICT', 'Platform moderators cannot re-escalate a report');
            scope = 'platform_moderator';
          } else {
            const roleCode = requireMember(liveContext).role_code;
            if (!['group_owner', 'group_moderator'].includes(roleCode)) throw fail(403, 'FORBIDDEN', 'Group Moderator access is required');
            scope = 'group_moderator';
          }
          const [reports] = await tx.execute(`SELECT id, study_group_id, post_id, comment_id, status FROM content_reports
            WHERE id = ? AND study_group_id = ? LIMIT 1 FOR UPDATE`, [reportId, group.id]);
          const report = reports[0];
          if (!report) throw notFound();
          // A handled report stays usable for one thing: bringing back what it hid.
          const restoringHandled = input.action === 'restore' && report.status === 'resolved';
          const waiting = platform ? report.status === 'escalated' : ['open', 'under_review'].includes(report.status);
          if (!waiting && !restoringHandled) throw fail(409, 'STATE_CONFLICT', 'This report is no longer available for this moderation action');
          if (restoringHandled && !platform) {
            const [held] = await tx.execute(`SELECT ${PLATFORM_HELD} AS held FROM content_reports cr WHERE cr.id = ?`, [reportId]);
            if (Number(held[0]?.held)) throw fail(403, 'FORBIDDEN', 'Only a platform moderator can restore this content');
          }
          const targetType = report.post_id ? 'post' : 'comment';
          const targetId = report.post_id ?? report.comment_id;
          // Nobody clears a report about their own content: not by dismissing, warning or restoring it.
          if (['dismiss', 'warn', 'restore'].includes(input.action)) {
            const [authored] = await tx.execute(`SELECT author_user_id FROM ${targetType === 'post' ? 'community_posts' : 'post_comments'} WHERE id = ?`, [targetId]);
            if (authored[0] && String(authored[0].author_user_id) === String(authContext.userId)) {
              throw fail(403, 'FORBIDDEN', 'Another moderator has to decide a report about your own content');
            }
          }
          // D7: a moderator who belongs to the organization steps aside for one who does not. With nobody
          // else, only hiding (protective, reversible) is left, and it is marked for a later review.
          let affiliated = false;
          if (platform) {
            const [own] = await tx.execute(
              "SELECT om.id FROM study_groups sg JOIN org_memberships om ON om.organization_id = sg.organization_id AND om.status = 'active' WHERE sg.id = ? AND om.user_id = ? LIMIT 1",
              [group.id, authContext.userId],
            );
            affiliated = own.length > 0;
            if (affiliated) {
              const [others] = await tx.execute(
                `SELECT g.user_id FROM platform_role_grants g JOIN users u ON u.id = g.user_id AND u.status = 'active'
                  WHERE g.role_code = 'platform_moderator' AND g.status = 'active' AND g.user_id <> ?
                    AND NOT EXISTS (SELECT 1 FROM org_memberships om JOIN study_groups sg ON sg.organization_id = om.organization_id
                                     WHERE sg.id = ? AND om.user_id = g.user_id AND om.status = 'active') LIMIT 1`,
                [authContext.userId, group.id],
              );
              if (others.length > 0 || input.action !== 'hide') {
                return rejectAfterAuthorizedAudit(fail(403, 'RECUSAL_REQUIRED', 'A moderator who does not belong to this organization has to decide this report'), {
                  outcome: 'denied', targetType: 'content_report', targetRef: String(reportId), reasonText: 'Recused: the moderator belongs to the organization of this content.', metadata: { recusal: 'affiliation', attemptedAction: input.action },
                });
              }
            }
          }
          let visibilityStatus = null;
          if (['hide', 'remove', 'restore'].includes(input.action)) {
            const table = targetType === 'post' ? 'community_posts' : 'post_comments';
            const targetSql = targetType === 'post'
              ? 'SELECT id, visibility_status FROM community_posts WHERE id = ? AND study_group_id = ? LIMIT 1 FOR UPDATE'
              : 'SELECT c.id, c.visibility_status FROM post_comments c JOIN community_posts p ON p.id = c.community_post_id WHERE c.id = ? AND p.study_group_id = ? LIMIT 1 FOR UPDATE';
            const [targets] = await tx.execute(targetSql, [targetId, group.id]);
            if (!targets[0]) throw notFound();
            const before = targets[0].visibility_status;
            if (input.action === 'hide') {
              if (before !== 'visible') throw fail(409, 'STATE_CONFLICT', 'Only visible content can be hidden');
              visibilityStatus = 'hidden_by_mod';
            } else if (input.action === 'remove') {
              if (!['visible', 'hidden_by_mod'].includes(before)) throw fail(409, 'STATE_CONFLICT', 'This content cannot be removed from its current state');
              visibilityStatus = 'removed_by_mod';
            } else {
              if (!['hidden_by_mod', 'removed_by_mod'].includes(before)) throw fail(409, 'STATE_CONFLICT', 'Only moderator-hidden or removed content can be restored');
              visibilityStatus = 'visible';
            }
            await tx.execute(`UPDATE ${table} SET visibility_status = ?, updated_at = UTC_TIMESTAMP(3) WHERE id = ?`, [visibilityStatus, targetId]);
          }
          const reportStatus = input.action === 'escalate' ? 'escalated' : input.action === 'dismiss' ? 'dismissed' : 'resolved';
          // An escalated report has no owner until a platform moderator takes it; a handled one keeps who handled it.
          await tx.execute(input.action === 'escalate'
            ? 'UPDATE content_reports SET status = ?, assigned_to_user_id = NULL, assigned_at = NULL, escalated_at = UTC_TIMESTAMP(3), updated_at = UTC_TIMESTAMP(3) WHERE id = ?'
            : 'UPDATE content_reports SET status = ?, assigned_to_user_id = ?, assigned_at = COALESCE(assigned_at, UTC_TIMESTAMP(3)), updated_at = UTC_TIMESTAMP(3) WHERE id = ?',
            input.action === 'escalate' ? [reportStatus, reportId] : [reportStatus, authContext.userId, reportId]);
          await tx.execute(`INSERT INTO moderation_actions (content_report_id, study_group_id, ${targetType === 'post' ? 'post_id' : 'comment_id'}, moderator_user_id, moderator_scope, action_type, reason_text)
            VALUES (?, ?, ?, ?, ?, ?, ?)`, [reportId, group.id, targetId, authContext.userId, scope, actionTypes[input.action], input.moderatorReason]);
          return { statusCode: 200, data: { reportId, status: reportStatus, action: input.action, ...(visibilityStatus ? { visibilityStatus } : {}) }, ...(affiliated ? { auditOverrides: { metadata: { affiliatedModerator: true, postReviewRequired: true } } } : {}) };
        },
      });
    },

    /** A moderator takes a waiting report, so that it has an owner, and may correct how serious it is. */
    async claimReport({ authContext, reportId, groupPublicId = null, platform = false, payload = {}, requestId }) {
      const severity = payload?.severity;
      if (severity !== undefined && !['normal', 'high'].includes(severity)) throw fail(422, 'VALIDATION_ERROR', 'Severity must be normal or high');
      let resolvedGroupPublicId = groupPublicId;
      if (platform) {
        await transact({ authContext, requiredPlatformRoles: ['platform_moderator'], action: async () => null });
        const [rows] = await dbGateway.withConnection((tx) => tx.execute('SELECT sg.public_id FROM content_reports cr JOIN study_groups sg ON sg.id = cr.study_group_id WHERE cr.id = ? LIMIT 1', [reportId]));
        if (!rows[0]) throw notFound();
        resolvedGroupPublicId = rows[0].public_id;
      }
      if (!resolvedGroupPublicId) throw notFound();
      return transact({ authContext, groupPublicId: resolvedGroupPublicId, platformGroupScope: platform,
        requiredPlatformRoles: platform ? ['platform_moderator'] : null,
        auditEvent: { requestId, actionCode: 'COMMUNITY_REPORT_CLAIMED', targetType: 'content_report', targetRef: String(reportId), outcome: 'success', metadata: severity ? { severity } : {} },
        action: async ({ tx, liveContext }) => {
          const group = requireActiveGroup(liveContext);
          if (!platform && !['group_owner', 'group_moderator'].includes(requireMember(liveContext).role_code)) throw fail(403, 'FORBIDDEN', 'Group Moderator access is required');
          const [reports] = await tx.execute('SELECT id, status, severity, assigned_to_user_id FROM content_reports WHERE id = ? AND study_group_id = ? LIMIT 1 FOR UPDATE', [reportId, group.id]);
          const report = reports[0];
          if (!report) throw notFound();
          const waiting = platform ? report.status === 'escalated' : ['open', 'under_review'].includes(report.status);
          if (!waiting) throw fail(409, 'STATE_CONFLICT', 'This report is no longer waiting');
          const previous = report.assigned_to_user_id;
          const takingOver = previous != null && String(previous) !== String(authContext.userId);
          if (takingOver && payload?.takeOver !== true) throw fail(409, 'REPORT_ALREADY_CLAIMED', 'Another moderator has taken this report');
          await tx.execute(
            "UPDATE content_reports SET status = IF(status = 'open', 'under_review', status), severity = ?, assigned_to_user_id = ?, assigned_at = UTC_TIMESTAMP(3), updated_at = UTC_TIMESTAMP(3) WHERE id = ?",
            [severity ?? report.severity, authContext.userId, reportId],
          );
          return { statusCode: 200, data: { reportId: Number(reportId), severity: severity ?? report.severity, assignedToMe: true }, ...(takingOver ? { auditOverrides: { metadata: { ...(severity ? { severity } : {}), takenOverFromUserId: Number(previous) } } } : {}) };
        },
      });
    },

    async removeReaction({ authContext, groupPublicId, targetType, targetId, payload }) {
      parseCharterGatedAction(payload, []);
      if (!['post', 'comment'].includes(targetType)) throw fail(422, 'INVALID_REACTION_TYPE', 'Reaction target is invalid');
      return transact({ authContext, groupPublicId,
        action: async ({ tx, liveContext }) => {
          requireActiveGroup(liveContext);
          requireMember(liveContext);
          const table = targetType === 'post' ? 'community_posts' : 'post_comments';
          const fk = targetType === 'post' ? 'post_id' : 'comment_id';
          const [targets] = await tx.execute(`SELECT id FROM ${table} WHERE id = ? AND ${targetType === 'post' ? 'study_group_id = ?' : 'community_post_id IN (SELECT id FROM community_posts WHERE study_group_id = ?)'} AND visibility_status = 'visible' LIMIT 1 FOR SHARE`, [targetId, liveContext.community.group.id]);
          if (!targets[0]) throw notFound();
          await tx.execute(`DELETE FROM content_reactions WHERE user_id = ? AND ${fk} = ?`, [authContext.userId, targets[0].id]);
          return { statusCode: 204, data: null };
        },
      });
    },
  });
}

const HIGH_SEVERITY_REASONS = new Set(['harassment', 'privacy']);

/** What a moderator sees about a waiting report; the internal id of its owner is not sent. */
function queueItem({ assigneeId, priority, ...row }, userId) {
  return { ...row, assignedToMe: assigneeId != null && String(assigneeId) === String(userId), overdue: Boolean(Number(row.overdue ?? 0)) };
}

function publicGroup(group) {
  return Object.freeze({
    publicId: group.publicId ?? group.public_id,
    name: group.name,
    topic: group.topic ?? null,
    description: group.description ?? null,
    visibility: group.visibility,
    createdAt: group.createdAt ?? group.created_at ?? null,
  });
}
