import { buildPlatformAdminListUrl } from './platform-admin-query.js';

function dataOf(response) {
  return response.data.data;
}

export async function listPlatformResources(client, path, query, { signal } = {}) {
  const response = await client.get(buildPlatformAdminListUrl(path, query), { signal });
  return { items: response.data.data, pagination: response.data.pagination };
}

export const postPlatformOrganization = (client, { name, stepUpPassword, allowDuplicateName }) =>
  client.post('/admin/orgs', { name, stepUpPassword, ...(allowDuplicateName ? { allowDuplicateName: true } : {}) }).then(dataOf);

export const patchPlatformOrganizationStatus = (client, organizationPublicId, { status, reason, stepUpPassword }) =>
  client.patch(`/admin/orgs/${encodeURIComponent(organizationPublicId)}/status`, { status, reason, stepUpPassword }).then(dataOf);

export const postPlatformOrgAdmin = (client, organizationPublicId, { userId, stepUpPassword, replaceRoles, reason }) =>
  client.post(`/admin/orgs/${encodeURIComponent(organizationPublicId)}/org-admins`, { userId, stepUpPassword, ...(replaceRoles && { replaceRoles, reason }) }).then(dataOf);

export const getPlatformGovernanceView = (client) => client.get('/admin/governance').then(dataOf);

export const postPlatformRoleRequest = (client, { userId, roleCode, action, reason, evidenceRef, stepUpPassword }) =>
  client.post('/admin/platform-role-requests', { userId, roleCode, action, reason: reason.trim(), ...(evidenceRef?.trim() && { evidenceRef: evidenceRef.trim() }), stepUpPassword }).then(dataOf);

export const postPlatformRoleDecision = (client, requestId, { decision, stepUpPassword }) =>
  client.post(`/admin/platform-role-requests/${encodeURIComponent(requestId)}/decision`, { decision, stepUpPassword }).then(dataOf);

export const postSecurityIncidentReview = (client, incidentId, { note, stepUpPassword }) =>
  client.post(`/admin/security-incidents/${encodeURIComponent(incidentId)}/review`, { note: note.trim(), stepUpPassword }).then(dataOf);

export const getPlatformOrgAdmins = (client, organizationPublicId, { signal } = {}) =>
  client.get(`/admin/orgs/${encodeURIComponent(organizationPublicId)}/org-admins`, { signal }).then(dataOf);

export const postPlatformOrgAdminRemoval = (client, organizationPublicId, { userId, reason, stepUpPassword, communityOwnerSuccessors }) =>
  client.post(`/admin/orgs/${encodeURIComponent(organizationPublicId)}/org-admins/revoke`, { userId, reason, stepUpPassword, ...(communityOwnerSuccessors?.length && { communityOwnerSuccessors }) }).then(dataOf);

export const patchPlatformModeratorRole = (client, userPublicId, { action, reason, stepUpPassword }) =>
  client.patch(`/admin/users/${encodeURIComponent(userPublicId)}/platform-roles`, {
    action,
    roleCode: 'PLATFORM_MODERATOR',
    reason,
    stepUpPassword,
  }).then(dataOf);

export const patchPlatformUserStatus = (client, userPublicId, { status, reason, stepUpPassword, externalRef }) =>
  client.patch(`/admin/users/${encodeURIComponent(userPublicId)}/status`, { status, reason, stepUpPassword, ...(externalRef && { externalRef }) }).then(dataOf);

export const getAccountClosurePreview = (client, userPublicId, { signal } = {}) =>
  client.get(`/admin/users/${encodeURIComponent(userPublicId)}/closure-preview`, { signal }).then(dataOf);

export const postAccountClosureRequest = (client, userPublicId, { reason, stepUpPassword, communityOwnerSuccessors }) =>
  client.post(`/admin/users/${encodeURIComponent(userPublicId)}/closure-requests`, { reason, stepUpPassword, ...(communityOwnerSuccessors?.length && { communityOwnerSuccessors }) }).then(dataOf);

export const postAccountClosureDecision = (client, requestId, { decision, stepUpPassword }) =>
  client.post(`/admin/account-closure-requests/${encodeURIComponent(requestId)}/decision`, { decision, stepUpPassword }).then(dataOf);

/** With an organization, only the groups of that organization that the person would leave behind. */
export const getClosureSuccessors = (client, userPublicId, { q = '', organizationId = null, signal } = {}) =>
  client.get(`/admin/users/${encodeURIComponent(userPublicId)}/closure-successors`, { params: { ...(q && { q }), ...(organizationId && { organizationId }) }, signal }).then(dataOf);
