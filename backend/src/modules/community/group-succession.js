import { AppError } from '../../shared/errors/app-error.js';
import { createNotificationWriter } from '../notifications/notification.writer.js';
import { createCommunityRepository } from './community.repository.js';
import { isEligibleOwner } from './group-owner-rule.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function invalidSuccessorError(message, groupPublicId = null) {
  const fullMessage = groupPublicId ? `${message} (groupPublicId: ${groupPublicId})` : message;
  return new AppError({
    statusCode: 422,
    code: 'INVALID_GROUP_OWNER_SUCCESSOR',
    message: fullMessage,
    details: [{ field: 'communityOwnerSuccessors', issue: 'INVALID_GROUP_OWNER_SUCCESSOR', message: fullMessage }],
  });
}

function successorRequiredError(groupPublicId, groupName, mustTransferFirst) {
  const message = `Choose who takes over the study group first (groupPublicId: ${groupPublicId})`;
  return new AppError({
    statusCode: 409,
    code: 'GROUP_OWNER_SUCCESSOR_REQUIRED',
    message,
    details: [{
      field: 'communityOwnerSuccessors',
      issue: mustTransferFirst ? 'TRANSFER_GROUP_FIRST' : 'GROUP_OWNER_SUCCESSOR_REQUIRED',
      message: groupName ?? message,
    }],
  });
}

function normalizeUuid(value) {
  return typeof value === 'string' && UUID_REGEX.test(value) ? value.toLowerCase() : null;
}

function parseSuccessors(raw) {
  if (!Array.isArray(raw)) throw invalidSuccessorError('communityOwnerSuccessors must be an array');
  const successors = new Map();
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw invalidSuccessorError('Each group owner successor entry must be an object');
    const key = normalizeUuid(entry.groupPublicId);
    if (!key) throw invalidSuccessorError('groupPublicId must be a valid UUID');
    const successorUserPublicId = normalizeUuid(entry.successorUserPublicId);
    if (!successorUserPublicId) throw invalidSuccessorError('successorUserPublicId must be a valid UUID', entry.groupPublicId);
    if (successors.has(key)) throw invalidSuccessorError('Duplicate group owner successor entry for study group', entry.groupPublicId);
    successors.set(key, { groupPublicId: entry.groupPublicId, successorUserPublicId, consumed: false });
  }
  return successors;
}

/**
 * Ends someone's study group memberships without ever leaving a group that has members without an owner.
 * Every path that takes a person out goes through here: closing the account, removal from an organization,
 * leaving it, and losing the internal role. `organizationId` limits it to that organization's internal groups.
 * Runs inside the caller's transaction and never touches posts, comments, reports or moderation records.
 */
export function createGroupSuccession({ auditWriter = null, repository = createCommunityRepository(), notifier = createNotificationWriter() } = {}) {
  if (auditWriter !== null && (typeof auditWriter !== 'object' || typeof auditWriter.record !== 'function')) {
    throw new TypeError('Group succession auditWriter must provide a record() function');
  }

  return async function endGroupMemberships({
    tx, userId, organizationId = null, successors: rawSuccessors = [], canName = true, actorUserId = null, requestId = null, cause,
    auditCodes = { archived: 'COMMUNITY_GROUP_ARCHIVED', transferred: 'COMMUNITY_GROUP_OWNERSHIP_TRANSFERRED' },
  }) {
    const successors = parseSuccessors(rawSuccessors);
    const archivedGroups = [];
    const transferredGroups = [];
    const removedMemberships = [];

    const audit = async (row, actionCode, metadata) => {
      if (!auditWriter) return;
      await auditWriter.record({
        tx,
        requestId,
        actorUserId,
        organizationId: row.organization_id ?? null,
        actionCode,
        targetType: 'study_group',
        targetRef: String(row.group_public_id),
        outcome: 'success',
        reasonText: null,
        metadata: { ...cause, ...metadata },
      });
    };

    // Memberships are locked in ascending group order, then the members of each owned group by user.
    for (const row of await repository.lockUserMembershipsForClosure(tx, userId, organizationId)) {
      const groupPublicId = String(row.group_public_id);
      const entry = successors.get(groupPublicId.toLowerCase());
      const remove = async () => {
        await repository.cancelPendingOwnerOffers(tx, { groupId: row.study_group_id, userId });
        await repository.removeMembershipOnClosure(tx, row.membership_id);
        removedMemberships.push(groupPublicId);
      };

      const ownsActiveGroup = row.membership_status === 'active' && row.role_code === 'group_owner' && row.group_status === 'active';
      if (!ownsActiveGroup) {
        await remove();
        continue;
      }

      const others = (await repository.lockActiveGroupMembersForClosure(tx, row.study_group_id))
        .filter((member) => String(member.user_id) !== String(userId) && isEligibleOwner(member, row.visibility));

      if (others.some((member) => member.role_code === 'group_owner')) {
        await remove();
        continue;
      }

      if (others.length === 0) {
        if (entry) throw invalidSuccessorError('Designated successor is ineligible because this study group has no eligible active members', groupPublicId);
        await repository.archiveGroupOnClosure(tx, row.study_group_id);
        await remove();
        await audit(row, auditCodes.archived, { resultingStatus: 'archived' });
        archivedGroups.push(groupPublicId);
        continue;
      }

      if (!canName || !entry) throw successorRequiredError(groupPublicId, row.group_name ?? null, !canName);
      const successor = others.find((member) => String(member.user_public_id).toLowerCase() === entry.successorUserPublicId);
      if (!successor) throw invalidSuccessorError('Designated successor is not an eligible active member of this study group', groupPublicId);
      entry.consumed = true;

      await repository.promoteSuccessorToOwnerOnClosure(tx, successor.membership_id);
      await remove();
      await audit(row, auditCodes.transferred, { previousRoleCode: successor.role_code, successorUserPublicId: String(successor.user_public_id) });
      await notifier.notify(tx, {
        event: 'GROUP_OWNER_RECEIVED',
        to: successor.user_id,
        actorUserId,
        organizationId: row.organization_id ?? null,
        params: { groupId: groupPublicId, groupName: row.group_name ?? null },
      });
      transferredGroups.push(Object.freeze({ groupPublicId, successorUserPublicId: String(successor.user_public_id) }));
    }

    for (const entry of successors.values()) {
      if (!entry.consumed) throw invalidSuccessorError('Designated successor targets a study group that does not need a new owner', entry.groupPublicId);
    }

    return Object.freeze({
      archivedGroups: Object.freeze(archivedGroups),
      transferredGroups: Object.freeze(transferredGroups),
      removedMemberships: Object.freeze(removedMemberships),
    });
  };
}

/** Gives an internal group that lost its owner a new one, chosen among its members by an Organization Admin. */
export async function rescueOwnerlessGroup(tx, { organizationId, groupPublicId, successorUserPublicId, actorUserId }, { repository = createCommunityRepository(), notifier }) {
  const [group] = await repository.listOwnerlessGroups(tx, { organizationId, groupPublicId, lock: true });
  if (!group) throw new AppError({ statusCode: 409, code: 'STATE_CONFLICT', message: 'This study group already has an owner' });
  const members = await repository.lockActiveGroupMembersForClosure(tx, group.id);
  const successor = members.find((member) => String(member.user_public_id).toLowerCase() === successorUserPublicId.toLowerCase() && isEligibleOwner(member, group.visibility));
  if (!successor) throw invalidSuccessorError('Designated successor is not an eligible active member of this study group', groupPublicId);
  // An owner who only lost the organization role still holds the old mark; the group ends up with exactly one.
  for (const member of members.filter((item) => item.role_code === 'group_owner')) await repository.removeMembershipOnClosure(tx, member.membership_id);
  await repository.cancelPendingOwnerOffers(tx, { groupId: group.id });
  await repository.promoteSuccessorToOwnerOnClosure(tx, successor.membership_id);
  await notifier.notify(tx, {
    event: 'GROUP_OWNER_RECEIVED',
    to: successor.user_id,
    actorUserId,
    organizationId,
    params: { groupId: group.groupPublicId, groupName: group.groupName ?? null },
  });
  return group;
}
