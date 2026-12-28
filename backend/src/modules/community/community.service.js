import { rejectAfterAuthorizedAudit } from '../trust-governance/authz-tx.js';
import { parseListQuery, withPagination } from '../../shared/list-query.js';
import { randomUUID } from 'node:crypto';
import { AppError } from '../../shared/errors/app-error.js';
import { evaluateAuthorization, hasInternalOrgRole } from '../trust-governance/permission-policy.js';
import { createCommunityRepository } from './community.repository.js';
import { createNotificationWriter } from '../notifications/notification.writer.js';
import {
  parseCharterGatedAction,
  parseComment,
  parseContentEdit,
  parseContentReport,
  parseCreateGroup,
  parseGroupUpdate,
  parseMemberReason,
  parseMembershipDecision,
  parseModerationAction,
  parsePageSize,
  parsePageOffset,
  parsePost,
  parseReaction,
  parseModeratorRole,
  parseOwnerOfferDecision,
} from './community.schemas.js';

const PUBLIC_GROUP_LIST = Object.freeze({ search: ['name', 'topic', 'description'], sorts: { createdAt: 'createdAt', name: 'name', members: 'memberCount' }, filters: { topic: 'topic' }, defaultSort: 'createdAt', defaultOrder: 'desc', tiebreak: 'publicId', ownsPaging: false });
const MY_GROUP_LIST = Object.freeze({ search: ['name', 'topic', 'description'], sorts: { createdAt: 'createdAt', name: 'name', members: 'memberCount' }, filters: { topic: 'topic', visibility: 'visibility', managed: 'managed' }, defaultSort: 'createdAt', defaultOrder: 'desc', tiebreak: 'publicId', ownsPaging: false });
const GROUP_MEMBER_LIST = Object.freeze({ search: ['displayName'], sorts: { name: 'displayName', role: 'roleCode' }, filters: { role: 'roleCode' }, defaultSort: 'name', defaultOrder: 'asc', tiebreak: 'publicId', ownsPaging: false });
const THREAD_LIST = Object.freeze({ search: ['title', 'body', 'authorDisplayName'], sorts: { createdAt: 'createdAt', title: 'title' }, filters: { postType: 'postType', postId: 'id' }, defaultSort: 'createdAt', defaultOrder: 'desc', tiebreak: 'id', ownsPaging: false });
const QUEUE_LIST = Object.freeze({ search: ['contentTitle', 'contentBody', 'authorDisplayName'], sorts: { priority: 'priority', createdAt: 'createdAt', reason: 'reasonCategory' }, filters: { targetType: 'targetType', reason: 'reasonCategory' }, defaultSort: 'createdAt', defaultOrder: 'asc', tiebreak: 'reportId', ownsPaging: false });
const HISTORY_LIST = Object.freeze({ ...QUEUE_LIST, sorts: { ...QUEUE_LIST.sorts, decidedAt: 'decidedAt' }, defaultSort: 'decidedAt', defaultOrder: 'desc', ownsPaging: true });
const DELETED_LIST = Object.freeze({ search: QUEUE_LIST.search, sorts: { createdAt: 'createdAt', deletedAt: 'deletedAt' }, filters: { targetType: 'targetType' }, defaultSort: 'deletedAt', defaultOrder: 'desc', tiebreak: 'contentKey' });
const MODERATOR_ROLES = Object.freeze(['group_owner', 'group_moderator']);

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
function requireModerator(context) {
  const member = requireMember(context);
  if (!MODERATOR_ROLES.includes(member.role_code)) throw fail(403, 'FORBIDDEN', 'Group Moderator access is required');
  return member;
}
/** An archived group stays readable for its own members; for everyone else it is gone. */
function requireReadableGroup(context) {
  const { group, groupMembership } = context.community;
  const isMember = groupMembership?.status === 'active';
  if (group.status === 'active' ? group.visibility !== 'public' && !isMember : !isMember) throw notFound();
  return group;
}
function isOwner(context) { return context.community?.groupMembership?.status === 'active' && context.community.groupMembership.role_code === 'group_owner'; }
// Every organisation scope in this module guards organisation-only space, so an outside partner
// is treated as a non-member. A revoked membership keeps its own error code.
function outsiderAsNonMember(membership, roles) {
  return membership?.status === 'active' && !hasInternalOrgRole(roles) ? null : membership;
}

async function loadCommunityContext(repository, tx, { userId, groupPublicId = null, organizationPublicId = null, includePlatformRoles = false }) {
  if (!userId) return { user: null, orgScope: null, community: { group: null, groupMembership: null } };
  const userRow = await repository.findUserById(tx, userId);
  const platformRoles = includePlatformRoles ? await repository.findActivePlatformRoles(tx, userId) : [];
  const user = userRow ? { id: userRow.id, status: userRow.status, tokenVersion: userRow.token_version, platformRoles } : null;
  let group = null;
  if (groupPublicId) {
    group = await repository.findGroupByPublicId(tx, groupPublicId);
    if (!group) throw notFound();
  }
  const requestedOrgPublicId = group?.organization_id ? null : organizationPublicId;
  let organization = null;
  let membership = null;
  let roles = [];
  if (group?.organization_id || requestedOrgPublicId) {
    organization = group?.organization_id
      ? await repository.findOrganizationById(tx, group.organization_id)
      : await repository.findOrganizationByPublicId(tx, requestedOrgPublicId);
    if (organization) {
      membership = await repository.findOrgMembership(tx, organization.id, userId);
      if (membership) {
        roles = await repository.findActiveOrgRoles(tx, membership.id);
      }
    }
  }
  membership = outsiderAsNonMember(membership, roles);
  const orgScope = group?.organization_id || requestedOrgPublicId ? {
    requestedOrgId: group?.organization_id ?? organization?.id ?? null,
    organization: organization ? { id: organization.id, name: organization.name, status: organization.status } : null,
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
    groupMembership = await repository.findGroupMembership(tx, group.id, userId);
  }
  return { user, orgScope, community: { group, groupMembership } };
}

// Read-only actions share the group lock so that readers of one group do not queue behind each other;
// every writer still takes it exclusively.
async function lockCommunityContext(repository, tx, context, userId, { includePlatformRoles = false, readOnly = false } = {}) {
  let organization = context.orgScope?.organization ?? null;
  let orgMembership = context.orgScope?.membership ?? null;
  let group = context.community?.group ?? null;
  let groupMembership = context.community?.groupMembership ?? null;
  if (organization) {
    organization = await repository.findOrganizationByIdForShare(tx, organization.id);
  }
  const userRow = await repository.findUserByIdForShare(tx, userId);
  const platformRoles = includePlatformRoles ? await repository.findActivePlatformRolesForShare(tx, userId) : [];
  const user = userRow ? { id: userRow.id, status: userRow.status, tokenVersion: userRow.token_version, platformRoles } : null;
  if (orgMembership) {
    orgMembership = await repository.findOrgMembershipForShare(tx, orgMembership.organizationId, orgMembership.userId);
  }
  let roles = [];
  if (orgMembership) {
    roles = await repository.findActiveOrgRoles(tx, orgMembership.id);
  }
  orgMembership = outsiderAsNonMember(orgMembership, roles);
  if (group) {
    group = await repository.findGroupByIdWithLock(tx, group.id, { readOnly });
    if (!group) throw notFound();
    groupMembership = await repository.findGroupMembershipWithLock(tx, group.id, userId, { readOnly });
  }
  const orgScope = context.orgScope ? {
    ...context.orgScope,
    organization: organization ? { id: organization.id, name: organization.name, status: organization.status } : null,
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

async function lockPlatformGroupContext(repository, tx, context, userId) {
  let group = context.community?.group ?? null;
  if (!group) throw notFound();
  let organization = null;
  if (group.organization_id) {
    organization = await repository.findOrganizationByIdForShare(tx, group.organization_id);
    if (!organization || organization.status !== 'approved') throw fail(403, organization?.status === 'suspended' ? 'ORG_SUSPENDED' : 'FORBIDDEN', 'Organization-scoped moderation is unavailable for this organization');
  }
  const userRow = await repository.findUserByIdForShare(tx, userId);
  const platformRoles = await repository.findActivePlatformRolesForShare(tx, userId);
  group = await repository.findGroupByIdWithLock(tx, group.id, { readOnly: false });
  if (!group || group.status !== 'active') throw notFound();
  return {
    user: userRow ? { id: userRow.id, status: userRow.status, tokenVersion: userRow.token_version, platformRoles } : null,
    orgScope: null,
    community: { group, groupMembership: null },
  };
}

export function createCommunityService({ dbGateway, coordinator, auditWriter, repository = createCommunityRepository(), notifier = createNotificationWriter() }) {
  if (!dbGateway || typeof dbGateway.withTransaction !== 'function') throw new Error('Community requires DbGateway');
  if (!coordinator || typeof coordinator.runAuthorizedTransaction !== 'function') throw new Error('Community requires the shared trust-governance transaction coordinator');
  if (!auditWriter || typeof auditWriter.record !== 'function') throw new Error('Community requires the shared audit writer');

  // Every notice about a group carries the same context; the caller says what happened and to whom.
  function tell(tx, group, actorUserId, { params = {}, ...notice }) {
    return notifier.notify(tx, { ...notice, actorUserId, organizationId: group.organization_id ?? null, params: { groupName: group.name ?? null, ...params } });
  }

  function transact({ authContext, groupPublicId = null, organizationPublicId = null, auditEvent = null, requiredPlatformRoles = null, platformGroupScope = false, readOnly = false, action }) {
    if (!authContext?.userId) throw unauthorized();
    return coordinator.runAuthorizedTransaction({
      loadContext: async (tx) => {
        const context = await loadCommunityContext(repository, tx, { userId: authContext.userId, groupPublicId, organizationPublicId, includePlatformRoles: Boolean(requiredPlatformRoles) });
        return platformGroupScope ? { ...context, orgScope: null } : context;
      },
      lockAuthorizedResources: ({ tx, liveContext }) => platformGroupScope
        ? lockPlatformGroupContext(repository, tx, liveContext, authContext.userId)
        : lockCommunityContext(repository, tx, liveContext, authContext.userId, { includePlatformRoles: Boolean(requiredPlatformRoles), readOnly }),
      authzCriteria: { expectedTokenVersion: authContext.tokenVersion, ...(requiredPlatformRoles ? { requiredPlatformRoles } : {}) },
      auditEvent,
      // A platform moderator acts outside any organization scope, so the group's organization is named for the audit.
      action: !platformGroupScope ? action : async (context) => {
        const result = await action(context);
        return { ...result, auditOverrides: { ...result?.auditOverrides, organizationId: context.liveContext.community.group.organization_id ?? null } };
      },
      retrySafe: false,
    });
  }

  /** Two running groups with one name in one organization are allowed, but only on purpose. */
  async function warnAboutSameName(tx, { organizationId, name, exceptGroupId, allowed }) {
    if (!organizationId || allowed || name === undefined) return;
    if (await repository.findSameNameInOrganization(tx, { organizationId, name, exceptGroupId })) {
      throw fail(409, 'GROUP_NAME_IN_USE', 'Another group of this organization already has this name');
    }
  }

  /** The author's own post or comment, locked, while it may still be changed. */
  async function lockOwnContent(tx, { liveContext, authContext, targetType, targetId }) {
    const group = requireActiveGroup(liveContext);
    requireMember(liveContext);
    const content = /^[1-9]\d{0,19}$/u.test(String(targetId)) ? await repository.findContentForAuthorUpdate(tx, { targetType, targetId, groupId: group.id }) : null;
    if (!content || content.visibility_status !== 'visible') throw notFound();
    if (String(content.author_user_id) !== String(authContext.userId)) throw fail(403, 'FORBIDDEN', 'Only the author can change this content');
    if (await repository.hasOpenReport(tx, { targetType, targetId: content.id })) throw fail(409, 'CONTENT_UNDER_REVIEW', 'This content was reported and cannot be changed until a moderator has decided');
    return content;
  }

  /** A page of reports for one of the moderation views, with the reader's own reports marked. */
  async function queuePage(tx, { query, limit, offset, authContext, load, countOverdue, platform = false }) {
    const view = ['hidden', 'history'].includes(query?.view) ? query.view : '';
    const list = parseListQuery(view === 'history' ? { limit, offset, ...query, sortBy: query.sortBy ?? 'decidedAt' } : query, view === 'history' ? HISTORY_LIST : QUEUE_LIST);
    const pageSize = parsePageSize(limit === undefined ? undefined : String(limit));
    const pageOffset = parsePageOffset(offset === undefined ? undefined : String(offset));
    const result = await load({ viewerUserId: authContext.userId, view, pageSize, pageOffset, list });
    // Counted after the page is read, over the whole queue.
    const overdueTotal = view === '' ? await countOverdue() : 0;
    const toItem = (row) => queueItem(row, authContext.userId, platform);
    if (result.found) return { items: result.found.rows.map(toItem), pagination: { ...result.found.pagination, overdueTotal } };
    const hasMore = result.rows.length > pageSize;
    return { items: (hasMore ? result.rows.slice(0, pageSize) : result.rows).map(toItem), pagination: { limit: pageSize, offset: pageOffset, hasMore, overdueTotal } };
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
      if (list) {
        const found = await dbGateway.withConnection((tx) => repository.listPublicGroups(tx, { viewerId, pageSize, pageOffset, list }));
        return withPagination(found.rows, found.pagination);
      }
      return dbGateway.withConnection((tx) => repository.listPublicGroups(tx, { viewerId, pageSize, pageOffset, list: null }));
    },

    async myGroups({ authContext, query = undefined }) {
      const list = parseListQuery(query, MY_GROUP_LIST);
      if (!authContext?.userId) throw unauthorized();
      return dbGateway.withTransaction(async (tx) => {
        const context = await loadCommunityContext(repository, tx, { userId: authContext.userId });
        evaluateAuthorization({ user: context.user, expectedTokenVersion: authContext.tokenVersion, isMutation: false });
        if (list) {
          const found = await repository.listMyGroups(tx, { userId: authContext.userId, list });
          return withPagination(found.rows, found.pagination);
        }
        return repository.listMyGroups(tx, { userId: authContext.userId, list: null });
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
          await warnAboutSameName(tx, { organizationId: input.visibility === 'org_restricted' ? liveContext.orgScope.requestedOrgId : null, name: input.name, allowed: input.allowDuplicateName });
          await repository.insertStudyGroup(tx, {
            publicId,
            visibility: input.visibility,
            organizationId: input.visibility === 'org_restricted' ? liveContext.orgScope.requestedOrgId : null,
            name: input.name,
            topic: input.topic,
            description: input.description,
            createdByUserId: authContext.userId,
          });
          const group = await repository.findStudyGroupIdByPublicId(tx, publicId);
          if (!group) throw fail(500, 'INTERNAL_ERROR', 'Study group could not be created');
          await repository.insertGroupOwnerMembership(tx, group.id, authContext.userId);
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
          if (current?.status === 'blocked') throw fail(403, 'GROUP_MEMBER_BLOCKED', 'The owner of this study group has blocked you from joining');
          if (!current || ['left', 'removed'].includes(current.status)) {
            await repository.upsertJoinMembership(tx, group.id, authContext.userId, status);
            if (status === 'pending') {
              await tell(tx, group, authContext.userId, { event: 'GROUP_JOIN_REQUESTED', to: await repository.listGroupUserIds(tx, group.id, { roles: ['group_owner'] }), subjectRef: groupPublicId, params: { groupId: groupPublicId } });
            }
          }
          const summary = await repository.findGroupMembershipSummary(tx, group.id, authContext.userId);
          return { statusCode: 200, data: summary };
        },
      });
    },

    async leaveGroup({ authContext, groupPublicId, payload, requestId }) {
      parseCharterGatedAction(payload, []);
      return transact({
        authContext, groupPublicId,
        auditEvent: { requestId, actionCode: 'COMMUNITY_GROUP_LEFT', targetType: 'study_group', targetRef: groupPublicId, outcome: 'success' },
        action: async ({ tx, liveContext }) => {
          const member = requireMember(liveContext);
          if (member.role_code === 'group_owner') throw fail(409, 'LAST_GROUP_OWNER_PROTECTED', 'The Group Owner cannot leave. Hand the group to another member first, or archive it');
          await repository.cancelPendingOwnerOffers(tx, { groupId: liveContext.community.group.id, userId: authContext.userId });
          await repository.markMembershipLeft(tx, member.id);
          return { statusCode: 200, data: { membershipStatus: 'left' } };
        },
      });
    },

    /** Offers the group to a member. Nothing changes hands until that person accepts. */
    async transferOwnership({ authContext, groupPublicId, userPublicId, payload, requestId }) {
      parseCharterGatedAction(payload, []);
      return transact({
        authContext, groupPublicId,
        auditEvent: { requestId, actionCode: 'COMMUNITY_GROUP_OWNERSHIP_OFFERED', targetType: 'study_group_member', targetRef: `${groupPublicId}:${userPublicId}`, outcome: 'success' },
        action: async ({ tx, liveContext }) => {
          const group = requireActiveGroup(liveContext);
          if (!isOwner(liveContext)) throw fail(403, 'FORBIDDEN', 'Only this study group’s owner can hand it over');
          const targetUser = await repository.findActiveUserIdByPublicId(tx, userPublicId);
          const targetMember = targetUser ? await repository.findMembershipForUpdate(tx, group.id, targetUser.id) : null;
          if (!targetMember || targetMember.status !== 'active' || targetMember.role_code === 'group_owner') throw notFound();
          if (await repository.findPendingOwnerOffer(tx, group.id, { lock: true })) throw fail(409, 'GROUP_OWNER_OFFER_PENDING', 'Someone has already been asked to take over this group');
          await repository.insertOwnerOffer(tx, { groupId: group.id, fromUserId: authContext.userId, toUserId: targetUser.id });
          await tell(tx, group, authContext.userId, { event: 'GROUP_OWNER_OFFERED', to: targetUser.id, params: { groupId: groupPublicId } });
          return { statusCode: 201, data: { userPublicId, status: 'pending' } };
        },
      });
    },

    async decideOwnerOffer({ authContext, groupPublicId, payload, requestId }) {
      const decision = parseOwnerOfferDecision(payload);
      const outcome = { accept: 'accepted', decline: 'declined', cancel: 'cancelled' }[decision];
      return transact({
        authContext, groupPublicId,
        auditEvent: { requestId, actionCode: decision === 'accept' ? 'COMMUNITY_GROUP_OWNERSHIP_TRANSFERRED' : `COMMUNITY_GROUP_OWNERSHIP_OFFER_${outcome.toUpperCase()}`, targetType: 'study_group', targetRef: groupPublicId, outcome: 'success' },
        action: async ({ tx, liveContext }) => {
          const group = requireActiveGroup(liveContext);
          const me = requireMember(liveContext);
          const offer = await repository.findPendingOwnerOffer(tx, group.id, { lock: true });
          const expected = decision === 'cancel' ? offer?.offered_by_user_id : offer?.offered_to_user_id;
          if (!offer || String(expected) !== String(authContext.userId)) throw fail(409, 'STATE_CONFLICT', 'This offer is no longer waiting for you');
          if (decision === 'accept') {
            const from = await repository.findMembershipForUpdate(tx, group.id, offer.offered_by_user_id);
            if (from?.status !== 'active' || from.role_code !== 'group_owner') throw fail(409, 'STATE_CONFLICT', 'The person who made this offer no longer owns the group');
            // Both rows change in this transaction, so the group always has exactly one owner.
            await repository.demoteMembershipToModerator(tx, from.id);
            await repository.promoteMembershipToOwner(tx, me.id);
            await repository.seedGroupModeratorOnboarding(tx, authContext.userId, group.id);
          }
          await repository.finishOwnerOffer(tx, { offerId: offer.id, status: outcome });
          await tell(tx, group, authContext.userId, { event: 'GROUP_OWNER_OFFER_DECIDED', to: decision === 'cancel' ? offer.offered_to_user_id : offer.offered_by_user_id, params: { groupId: groupPublicId, status: outcome } });
          return { statusCode: 200, data: { status: outcome } };
        },
      });
    },

    /** Archiving makes the group read-only for its members; the owner can bring it back. */
    async archiveGroup({ authContext, groupPublicId, payload, requestId }) {
      parseCharterGatedAction(payload, []);
      return transact({
        authContext, groupPublicId,
        auditEvent: { requestId, actionCode: 'COMMUNITY_GROUP_ARCHIVED', targetType: 'study_group', targetRef: groupPublicId, outcome: 'success' },
        action: async ({ tx, liveContext }) => {
          const group = requireActiveGroup(liveContext);
          if (!isOwner(liveContext)) throw fail(403, 'FORBIDDEN', 'Only this study group’s owner can archive it');
          // An archived group can no longer be moderated, so nothing may still be waiting.
          const pendingTotal = await repository.countPendingReportsForGroup(tx, group.id);
          if (pendingTotal) throw fail(409, 'STATE_CONFLICT', 'Handle the pending reports before archiving this group');
          await repository.cancelPendingOwnerOffers(tx, { groupId: group.id });
          await repository.setStudyGroupStatus(tx, group.id, 'archived');
          await tell(tx, group, authContext.userId, { event: 'GROUP_ARCHIVED', to: await repository.listGroupUserIds(tx, group.id), params: { groupId: groupPublicId } });
          return { statusCode: 200, data: { publicId: groupPublicId, status: 'archived' } };
        },
      });
    },

    async restoreGroup({ authContext, groupPublicId, payload, requestId }) {
      const { allowDuplicateName } = parseCharterGatedAction(payload, ['allowDuplicateName']);
      return transact({
        authContext, groupPublicId,
        auditEvent: { requestId, actionCode: 'COMMUNITY_GROUP_RESTORED', targetType: 'study_group', targetRef: groupPublicId, outcome: 'success' },
        action: async ({ tx, liveContext }) => {
          const { group } = liveContext.community;
          requireMember(liveContext);
          if (!isOwner(liveContext)) throw fail(403, 'FORBIDDEN', 'Only this study group’s owner can bring it back');
          if (group.status !== 'archived') throw fail(409, 'STATE_CONFLICT', 'This study group is not archived');
          await warnAboutSameName(tx, { organizationId: group.organization_id, name: group.name, exceptGroupId: group.id, allowed: allowDuplicateName === true });
          await repository.setStudyGroupStatus(tx, group.id, 'active');
          await tell(tx, group, authContext.userId, { event: 'GROUP_RESTORED', to: await repository.listGroupUserIds(tx, group.id), params: { groupId: groupPublicId } });
          return { statusCode: 200, data: { publicId: groupPublicId, status: 'active' } };
        },
      });
    },

    /** Removed people may ask to join again; blocked ones may not until the owner lifts the block. */
    async endGroupMembership({ authContext, groupPublicId, userPublicId, payload, block = false, requestId }) {
      const reason = parseMemberReason(payload);
      const status = block ? 'blocked' : 'removed';
      return transact({
        authContext, groupPublicId,
        auditEvent: { requestId, actionCode: `COMMUNITY_GROUP_MEMBER_${status.toUpperCase()}`, targetType: 'study_group_member', targetRef: `${groupPublicId}:${userPublicId}`, outcome: 'success', reasonText: reason },
        action: async ({ tx, liveContext }) => {
          const group = requireActiveGroup(liveContext);
          const actor = requireModerator(liveContext);
          const targetUser = await repository.findUserIdByPublicId(tx, userPublicId);
          if (targetUser && String(targetUser.id) === String(authContext.userId)) throw fail(409, 'STATE_CONFLICT', 'Leave the group instead of removing yourself');
          const member = targetUser ? await repository.findMembershipForUpdate(tx, group.id, targetUser.id) : null;
          if (!member || member.status !== 'active') throw notFound();
          // A moderator answers for members only; the owner decides about moderators.
          if (member.role_code !== 'member' && (member.role_code === 'group_owner' || actor.role_code !== 'group_owner')) throw fail(403, 'FORBIDDEN', 'Only the owner can remove a moderator, and nobody removes the owner');
          await repository.cancelPendingOwnerOffers(tx, { groupId: group.id, userId: targetUser.id });
          await repository.endMembership(tx, { membershipId: member.id, status, reason, actorUserId: authContext.userId });
          await tell(tx, group, authContext.userId, { event: block ? 'GROUP_MEMBER_BLOCKED' : 'GROUP_MEMBER_REMOVED', to: targetUser.id });
          return { statusCode: 200, data: { userPublicId, membershipStatus: status } };
        },
      });
    },

    async unblockGroupMember({ authContext, groupPublicId, userPublicId, requestId }) {
      return transact({
        authContext, groupPublicId,
        auditEvent: { requestId, actionCode: 'COMMUNITY_GROUP_MEMBER_UNBLOCKED', targetType: 'study_group_member', targetRef: `${groupPublicId}:${userPublicId}`, outcome: 'success' },
        action: async ({ tx, liveContext }) => {
          const group = requireActiveGroup(liveContext);
          if (!isOwner(liveContext)) throw fail(403, 'FORBIDDEN', 'Only this study group’s owner can lift a block');
          const targetUser = await repository.findUserIdByPublicId(tx, userPublicId);
          const member = targetUser ? await repository.findMembershipForUpdate(tx, group.id, targetUser.id) : null;
          if (member?.status !== 'blocked') throw notFound();
          await repository.endMembership(tx, { membershipId: member.id, status: 'removed', reason: null, actorUserId: authContext.userId });
          await tell(tx, group, authContext.userId, { event: 'GROUP_MEMBER_UNBLOCKED', to: targetUser.id });
          return { statusCode: 200, data: { userPublicId, membershipStatus: 'removed' } };
        },
      });
    },

    async listBlockedMembers({ authContext, groupPublicId, limit, offset }) {
      const pageSize = parsePageSize(limit === undefined ? undefined : String(limit));
      const pageOffset = parsePageOffset(offset === undefined ? undefined : String(offset));
      return transact({ authContext, groupPublicId, readOnly: true, action: async ({ tx, liveContext }) => {
        requireModerator(liveContext);
        const rows = await repository.listBlockedMembers(tx, { groupId: liveContext.community.group.id, pageSize, pageOffset });
        const hasMore = rows.length > pageSize;
        return { items: hasMore ? rows.slice(0, pageSize) : rows, pagination: { limit: pageSize, offset: pageOffset, hasMore } };
      } });
    },

    async assignGroupModerator({ authContext, groupPublicId, userPublicId, payload, requestId }) {
      const roleCode = parseModeratorRole(payload);
      return transact({
        authContext, groupPublicId,
        auditEvent: { requestId, actionCode: roleCode === 'group_moderator' ? 'COMMUNITY_GROUP_MODERATOR_GRANTED' : 'COMMUNITY_GROUP_MODERATOR_REVOKED', targetType: 'study_group_member', targetRef: `${groupPublicId}:${userPublicId}`, outcome: 'success' },
        action: async ({ tx, liveContext }) => {
          requireActiveGroup(liveContext);
          if (!isOwner(liveContext)) throw fail(403, 'FORBIDDEN', 'Only this study group’s owner can manage its moderator');
          const targetUser = await repository.findUserIdByPublicId(tx, userPublicId);
          const targetMember = targetUser ? await repository.findMembershipForUpdate(tx, liveContext.community.group.id, targetUser.id) : null;
          if (!targetMember || targetMember.status !== 'active' || targetMember.role_code === 'group_owner') throw notFound();
          await repository.updateMembershipRole(tx, targetMember.id, roleCode);
          if (roleCode === 'group_moderator') {
            await repository.seedGroupModeratorOnboarding(tx, targetUser.id, liveContext.community.group.id);
          }
          if (targetMember.role_code !== roleCode) {
            await tell(tx, liveContext.community.group, authContext.userId, { event: roleCode === 'group_moderator' ? 'GROUP_MODERATOR_GRANTED' : 'GROUP_MODERATOR_REVOKED', to: targetUser.id, params: { groupId: groupPublicId } });
          }
          return { statusCode: 200, data: { userPublicId, roleCode } };
        },
      });
    },

    async updateGroup({ authContext, groupPublicId, payload, requestId }) {
      const input = parseGroupUpdate(payload);
      const allowed = payload.allowDuplicateName === true;
      return transact({
        authContext, groupPublicId,
        auditEvent: { requestId, actionCode: 'COMMUNITY_GROUP_UPDATED', targetType: 'study_group', targetRef: groupPublicId, outcome: 'success' },
        action: async ({ tx, liveContext }) => {
          requireActiveGroup(liveContext);
          if (!isOwner(liveContext)) throw fail(403, 'FORBIDDEN', 'Only this study group’s owner can update it');
          const { group } = liveContext.community;
          if (input.name !== group.name) await warnAboutSameName(tx, { organizationId: group.organization_id, name: input.name, exceptGroupId: group.id, allowed });
          await repository.updateStudyGroup(tx, group.id, input);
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
          const targetUser = await repository.findUserIdByPublicId(tx, userPublicId);
          if (!targetUser) throw notFound();
          const member = await repository.findMembershipStatusForUpdate(tx, liveContext.community.group.id, targetUser.id);
          if (!member || member.status !== 'pending') throw fail(409, 'STATE_CONFLICT', 'This membership request is no longer pending');
          const nextStatus = decision === 'approve' ? 'active' : 'removed';
          await repository.updateMembershipStatus(tx, member.id, nextStatus);
          await tell(tx, liveContext.community.group, authContext.userId, decision === 'approve'
            ? { event: 'GROUP_JOIN_APPROVED', to: targetUser.id, params: { groupId: groupPublicId } }
            : { event: 'GROUP_JOIN_REJECTED', to: targetUser.id });
          return { statusCode: 200, data: { userPublicId, membershipStatus: nextStatus } };
        },
      });
    },

    async getGroup({ authContext = null, groupPublicId }) {
      if (!authContext?.userId) {
        const group = await dbGateway.withConnection((tx) => repository.findPublicGroupDetail(tx, groupPublicId));
        if (!group) throw notFound();
        return group;
      }
      return transact({ authContext, groupPublicId, readOnly: true, action: async ({ tx, liveContext }) => {
        const group = requireReadableGroup(liveContext);
        const memberCount = await repository.countActiveMembers(tx, group.id);
        const membership = liveContext.community.groupMembership;
        const viewerRoleCode = membership?.status === 'active' ? membership.role_code : null;
        const offer = viewerRoleCode ? await repository.findPendingOwnerOffer(tx, group.id) : null;
        const offeredToMe = offer && String(offer.offered_to_user_id) === String(authContext.userId);
        return {
          ...publicGroup(group),
          status: group.status,
          organizationName: liveContext.orgScope?.organization?.name ?? null,
          memberCount,
          viewerRoleCode,
          membershipStatus: membership?.status ?? null,
          // Only the two people concerned learn about an offer.
          ...(offeredToMe ? { ownerOffer: { toMe: true, createdAt: offer.created_at } } : {}),
          ...(offer && viewerRoleCode === 'group_owner' ? { ownerOffer: { toMe: false, createdAt: offer.created_at, to: await repository.findPublicUserById(tx, offer.offered_to_user_id) } } : {}),
        };
      } });
    },

    async listGroupMembers({ authContext, groupPublicId, limit = 20, offset = 0, query = undefined }) {
      const list = parseListQuery(query, GROUP_MEMBER_LIST);
      const pageSize = parsePageSize(limit === undefined ? undefined : String(limit));
      const pageOffset = parsePageOffset(offset === undefined ? undefined : String(offset));
      return transact({ authContext, groupPublicId, readOnly: true, action: async ({ tx, liveContext }) => {
        requireMember(liveContext);
        if (list) {
          const found = await repository.listGroupMembers(tx, { groupId: liveContext.community.group.id, pageSize, pageOffset, list });
          return { items: found.rows, pagination: found.pagination };
        }
        const rows = await repository.listGroupMembers(tx, { groupId: liveContext.community.group.id, pageSize, pageOffset, list: null });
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
        const rows = await repository.listJoinRequests(tx, { groupId: liveContext.community.group.id, pageSize, pageOffset });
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
        const result = await repository.listThreadPosts(tx, { groupId: group.id, viewerUserId, pageSize, pageOffset, list });
        const posts = result.found ? result.found.rows : result.posts;
        const paging = result.found ? { pagination: result.found.pagination } : {};
        if (posts.length === 0) return { group: publicGroup(group), posts: [], comments: [], ...paging };
        const comments = await repository.listRankedCommentsForPosts(tx, { postIds: posts.map((post) => post.id), viewerUserId });
        // A name carries its profile reference only where this reader can open that profile.
        const open = new Set(viewerUserId ? await repository.listOpenProfiles(tx, {
          viewerUserId, publicIds: [...new Set([...posts, ...comments].map((item) => item.authorPublicId).filter(Boolean))],
        }) : []);
        const linked = (item) => ({ ...item, authorPublicId: open.has(item.authorPublicId) ? item.authorPublicId : null });
        return {
          group: publicGroup(group), ...paging,
          posts: posts.map(linked).map((post) => ({ ...post, isMine: Number(post.isMine ?? 0) === 1, viewerReaction: viewerUserId ? normalizeViewerReaction(post.viewerReaction) : null })),
          comments: comments.map(linked).map((comment) => ({ ...comment, isMine: Number(comment.isMine ?? 0) === 1, viewerReaction: viewerUserId ? normalizeViewerReaction(comment.viewerReaction) : null })),
        };
      };
      if (!authContext?.userId) {
        const group = await dbGateway.withConnection((tx) => repository.findPublicGroupForThreads(tx, groupPublicId));
        if (!group) throw notFound();
        return dbGateway.withConnection((tx) => load(tx, group));
      }
      return transact({ authContext, groupPublicId, readOnly: true, action: async ({ tx, liveContext }) => {
        return load(tx, requireReadableGroup(liveContext));
      } });
    },

    async listThreadComments({ authContext = null, groupPublicId, postId, limit = 50, offset = 0 }) {
      const pageSize = parsePageSize(limit === undefined ? undefined : String(limit), 50);
      const pageOffset = Number.isSafeInteger(Number(offset)) && Number(offset) >= 0 ? Number(offset) : 0;
      const queryComments = (tx, group) => repository.listThreadComments(tx, { postId, groupId: group.id, pageSize, pageOffset });
      if (!authContext?.userId) {
        const group = await dbGateway.withConnection((tx) => repository.findPublicGroupId(tx, groupPublicId));
        if (!group) throw notFound();
        return dbGateway.withConnection((tx) => queryComments(tx, group));
      }
      return transact({ authContext, groupPublicId, readOnly: true, action: async ({ tx, liveContext }) => {
        return queryComments(tx, requireReadableGroup(liveContext));
      } });
    },

    async createPost({ authContext, groupPublicId, payload }) {
      const input = parsePost(payload);
      return transact({ authContext, groupPublicId,
        action: async ({ tx, liveContext }) => {
          requireActiveGroup(liveContext);
          requireMember(liveContext);
          const id = await repository.insertPost(tx, {
            groupId: liveContext.community.group.id,
            authorUserId: authContext.userId,
            postType: input.postType,
            title: input.title,
            body: input.body,
          });
          return { statusCode: 201, data: { id, title: input.title, body: input.body, postType: input.postType } };
        },
      });
    },

    /** The text changes in place and is marked as edited. Reported content waits for a moderator first. */
    async editContent({ authContext, groupPublicId, targetType, targetId, payload }) {
      const input = parseContentEdit(payload, targetType);
      return transact({ authContext, groupPublicId,
        action: async ({ tx, liveContext }) => {
          const content = await lockOwnContent(tx, { liveContext, authContext, targetType, targetId });
          const changed = content.body !== input.body || content.title !== input.title;
          if (changed) await repository.updateContentText(tx, { targetType, targetId: content.id, ...input });
          return { statusCode: 200, data: { id: content.id, ...input, edited: changed } };
        },
      });
    },

    /** Hidden from everyone but the group's moderators; nothing is erased. */
    async deleteContent({ authContext, groupPublicId, targetType, targetId }) {
      return transact({ authContext, groupPublicId,
        action: async ({ tx, liveContext }) => {
          const content = await lockOwnContent(tx, { liveContext, authContext, targetType, targetId });
          await repository.updateContentVisibility(tx, targetType, content.id, 'deleted_by_author');
          return { statusCode: 204, data: null };
        },
      });
    },

    async createComment({ authContext, groupPublicId, postId, payload }) {
      const input = parseComment(payload);
      return transact({ authContext, groupPublicId,
        action: async ({ tx, liveContext }) => {
          requireActiveGroup(liveContext);
          requireMember(liveContext);
          const post = await repository.findVisiblePostForUpdate(tx, postId, liveContext.community.group.id);
          if (!post) throw notFound();
          let depth = 1;
          let parentId = null;
          if (input.parentCommentId !== null) {
            const parent = await repository.findVisibleCommentForShare(tx, input.parentCommentId, post.id);
            if (!parent) throw notFound();
            if (Number(parent.depth) >= 2) throw fail(422, 'COMMENT_DEPTH_EXCEEDED', 'Replies cannot be nested deeper than two levels');
            depth = Number(parent.depth) + 1;
            parentId = parent.id;
          }
          const id = await repository.insertComment(tx, {
            postId: post.id,
            parentCommentId: parentId,
            depth,
            authorUserId: authContext.userId,
            body: input.body,
          });
          // A reply is news for the person replied to; the post's author hears about every comment.
          const group = liveContext.community.group;
          const parentAuthor = parentId === null ? null : await repository.findContentAuthorUserId(tx, 'comment', parentId);
          const postAuthor = await repository.findContentAuthorUserId(tx, 'post', post.id);
          for (const [userId, target] of new Map([[postAuthor, 'post'], [parentAuthor, 'comment']])) {
            if (userId === null) continue;
            await tell(tx, group, authContext.userId, { event: 'GROUP_COMMENT_RECEIVED', to: await repository.listGroupUserIds(tx, group.id, { userIds: [userId] }), subjectRef: `${target}:${target === 'post' ? post.id : parentId}`, params: { groupId: groupPublicId, target, postId: String(post.id) } });
          }
          return { statusCode: 201, data: { id, depth, parentCommentId: parentId, body: input.body } };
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
          const target = await repository.findVisibleReactionTargetForShare(tx, { targetType, targetId, groupId: liveContext.community.group.id });
          if (!target) throw notFound();
          await repository.upsertReaction(tx, { targetType, userId: authContext.userId, targetId: target.id, reactionType });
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
          const target = await repository.findVisibleReactionTargetForShare(tx, { targetType: input.targetType, targetId: input.targetId, groupId: group.id });
          if (!target) throw notFound();
          if (String(await repository.findContentAuthorUserId(tx, input.targetType, target.id)) === String(authContext.userId)) throw fail(403, 'FORBIDDEN', 'You cannot report your own content');
          try {
            const reportId = await repository.insertContentReport(tx, {
              reporterUserId: authContext.userId,
              groupId: group.id,
              targetType: input.targetType,
              targetId: target.id,
              reasonCategory: input.reasonCategory,
              details: input.details,
              severity: HIGH_SEVERITY_REASONS.has(input.reasonCategory) ? 'high' : 'normal',
            });
            await tell(tx, group, authContext.userId, { event: 'GROUP_REPORT_WAITING', to: await repository.listGroupUserIds(tx, group.id, { roles: MODERATOR_ROLES }), subjectRef: group.public_id, params: { groupId: group.public_id } });
            return { statusCode: 201, data: { reportId, status: 'open' } };
          } catch (error) {
            if (error?.errno === 1062 || error?.code === 'ER_DUP_ENTRY') throw fail(409, 'DUPLICATE_OPEN_REPORT', 'You already have an active report for this content');
            throw error;
          }
        },
      });
    },

    async groupModerationQueue({ authContext, groupPublicId, limit = 20, offset = 0, query = undefined }) {
      return transact({ authContext, groupPublicId, readOnly: true, action: async ({ tx, liveContext }) => {
        const { group } = liveContext.community;
        requireModerator(liveContext);
        if (query?.view === 'deleted') {
          const list = parseListQuery({ limit, offset, ...query, sortBy: query.sortBy ?? 'deletedAt' }, DELETED_LIST);
          const found = await repository.listDeletedContent(tx, { groupId: group.id, list });
          return { items: found.rows, pagination: { ...found.pagination, overdueTotal: 0 } };
        }
        return queuePage(tx, {
          query, limit, offset, authContext,
          load: (options) => repository.listGroupModerationQueue(tx, { groupId: group.id, ...options }),
          countOverdue: () => repository.countOverdueGroupQueue(tx, group.id),
        });
      } });
    },

    async platformModerationQueue({ authContext, limit = 20, offset = 0, query = undefined }) {
      return transact({ authContext, requiredPlatformRoles: ['platform_moderator'], action: async ({ tx }) => queuePage(tx, {
        query, limit, offset, authContext, platform: true,
        load: (options) => repository.listPlatformModerationQueue(tx, options),
        countOverdue: () => repository.countOverduePlatformQueue(tx),
      }) });
    },

    async moderateReport({ authContext, reportId, groupPublicId = null, platform = false, payload, requestId }) {
      const input = parseModerationAction(payload);
      let resolvedGroupPublicId = groupPublicId;
      if (platform) {
        await transact({ authContext, requiredPlatformRoles: ['platform_moderator'], action: async () => null });
        resolvedGroupPublicId = await dbGateway.withConnection((tx) => repository.findGroupPublicIdByReportId(tx, reportId));
        if (!resolvedGroupPublicId) throw notFound();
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
            requireModerator(liveContext);
            scope = 'group_moderator';
          }
          const report = await repository.findReportForModerationUpdate(tx, reportId, group.id);
          if (!report) throw notFound();
          // A handled report stays usable for one thing: bringing back what it hid.
          const restoringHandled = input.action === 'restore' && report.status === 'resolved';
          const waiting = platform ? report.status === 'escalated' : ['open', 'under_review'].includes(report.status);
          if (!waiting && !restoringHandled) throw fail(409, 'STATE_CONFLICT', 'This report is no longer available for this moderation action');
          if (restoringHandled && !platform) {
            const held = await repository.isReportHeldByPlatform(tx, reportId);
            if (held) throw fail(403, 'FORBIDDEN', 'Only a platform moderator can restore this content');
          }
          const targetType = report.post_id ? 'post' : 'comment';
          const targetId = report.post_id ?? report.comment_id;
          // A moderator never decides a report they sent. Passing it to the platform is not a decision, and it
          // is the way out for a group that has no other moderator.
          if (input.action !== 'escalate' && isReporter(report, authContext.userId)) throw ownReport();
          // Nobody clears a report about their own content: not by dismissing, warning or restoring it.
          if (['dismiss', 'warn', 'restore'].includes(input.action)) {
            const authorUserId = await repository.findContentAuthorUserId(tx, targetType, targetId);
            if (authorUserId != null && String(authorUserId) === String(authContext.userId)) {
              throw fail(403, 'FORBIDDEN', 'Another moderator has to decide a report about your own content');
            }
          }
          // a moderator who belongs to the organization steps aside for one who does not. With nobody
          // else, only hiding (protective, reversible) is left, and it is marked for a later review.
          let affiliated = false;
          if (platform) {
            const own = await repository.findActiveGroupOrgAffiliation(tx, group.id, authContext.userId);
            affiliated = Boolean(own);
            if (affiliated) {
              const other = await repository.findUnaffiliatedPlatformModerator(tx, authContext.userId, group.id);
              if (other || input.action !== 'hide') {
                return rejectAfterAuthorizedAudit(fail(403, 'RECUSAL_REQUIRED', 'A moderator who does not belong to this organization has to decide this report'), {
                  outcome: 'denied', targetType: 'content_report', targetRef: String(reportId), reasonText: 'Recused: the moderator belongs to the organization of this content.', metadata: { recusal: 'affiliation', attemptedAction: input.action },
                });
              }
            }
          }
          let visibilityStatus = null;
          if (['hide', 'remove', 'restore'].includes(input.action)) {
            const target = await repository.findModerationTargetForUpdate(tx, targetType, targetId, group.id);
            if (!target) throw notFound();
            const before = target.visibility_status;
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
            await repository.updateContentVisibility(tx, targetType, targetId, visibilityStatus);
          }
          const reportStatus = input.action === 'escalate' ? 'escalated' : input.action === 'dismiss' ? 'dismissed' : 'resolved';
          // An escalated report has no owner until a platform moderator takes it; a handled one keeps who handled it.
          await repository.updateReportAfterModeration(tx, { reportId, action: input.action, reportStatus, moderatorUserId: authContext.userId });
          await repository.insertModerationAction(tx, {
            reportId,
            groupId: group.id,
            targetType,
            targetId,
            moderatorUserId: authContext.userId,
            scope,
            actionType: actionTypes[input.action],
            reasonText: input.moderatorReason,
          });
          if (input.action === 'escalate') {
            await notifier.notify(tx, { event: 'PLATFORM_REPORT_WAITING', to: await repository.listActivePlatformModeratorIds(tx), actorUserId: authContext.userId });
          } else {
            // The author learns what happened and for which reason; never who reported it.
            if (input.action !== 'dismiss') {
              await tell(tx, group, authContext.userId, { event: 'CONTENT_MODERATED', to: await repository.findContentAuthorUserId(tx, targetType, targetId), params: { groupId: group.public_id, target: targetType, action: input.action, reasonCategory: report.reason_code ?? null } });
            }
            await tell(tx, group, authContext.userId, { event: 'REPORT_HANDLED', to: report.reporter_user_id, params: { result: REPORT_RESULTS[input.action] } });
          }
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
        resolvedGroupPublicId = await dbGateway.withConnection((tx) => repository.findGroupPublicIdByReportId(tx, reportId));
        if (!resolvedGroupPublicId) throw notFound();
      }
      if (!resolvedGroupPublicId) throw notFound();
      return transact({ authContext, groupPublicId: resolvedGroupPublicId, platformGroupScope: platform,
        requiredPlatformRoles: platform ? ['platform_moderator'] : null,
        auditEvent: { requestId, actionCode: 'COMMUNITY_REPORT_CLAIMED', targetType: 'content_report', targetRef: String(reportId), outcome: 'success', metadata: severity ? { severity } : {} },
        action: async ({ tx, liveContext }) => {
          const group = requireActiveGroup(liveContext);
          if (!platform) requireModerator(liveContext);
          const report = await repository.findReportForClaimUpdate(tx, reportId, group.id);
          if (!report) throw notFound();
          const waiting = platform ? report.status === 'escalated' : ['open', 'under_review'].includes(report.status);
          if (!waiting) throw fail(409, 'STATE_CONFLICT', 'This report is no longer waiting');
          if (isReporter(report, authContext.userId)) throw ownReport();
          const previous = report.assigned_to_user_id;
          const takingOver = previous != null && String(previous) !== String(authContext.userId);
          if (takingOver && payload?.takeOver !== true) throw fail(409, 'REPORT_ALREADY_CLAIMED', 'Another moderator has taken this report');
          await repository.claimReport(tx, { reportId, severity: severity ?? report.severity, assigneeUserId: authContext.userId });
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
          const target = await repository.findVisibleReactionTargetForShare(tx, { targetType, targetId, groupId: liveContext.community.group.id });
          if (!target) throw notFound();
          await repository.deleteReaction(tx, { targetType, userId: authContext.userId, targetId: target.id });
          return { statusCode: 204, data: null };
        },
      });
    },
  });
}

const HIGH_SEVERITY_REASONS = new Set(['harassment', 'privacy']);
// What the person who reported is told: the outcome for the content, not what was said to its author.
const REPORT_RESULTS = Object.freeze({ hide: 'content_removed', remove: 'content_removed', restore: 'content_kept', dismiss: 'content_kept', warn: 'handled' });

/** What a moderator sees about a waiting report; the internal id of its owner is not sent. */
const isReporter = (report, userId) => report.reporter_user_id != null && String(report.reporter_user_id) === String(userId);
const ownReport = () => fail(403, 'RECUSAL_REQUIRED', 'Another moderator has to decide a report that you submitted yourself');

/**
 * The reporter's identity stays in the database: a moderator only learns that a report is their own.
 * A group learns that the platform decided, not which platform moderator it was.
 */
function queueItem({ assigneeId, priority, decisionScope, decidedByName, ...row }, userId, platform) {
  const byPlatform = ['platform_moderator', 'platform_admin'].includes(decisionScope);
  return { ...row, assigneeName: byPlatform && !platform ? null : row.assigneeName ?? null, decidedByPlatform: byPlatform, decidedByName: byPlatform && !platform ? null : decidedByName ?? null, reportedByMe: Boolean(Number(row.reportedByMe ?? 0)), assignedToMe: assigneeId != null && String(assigneeId) === String(userId), overdue: Boolean(Number(row.overdue ?? 0)) };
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
