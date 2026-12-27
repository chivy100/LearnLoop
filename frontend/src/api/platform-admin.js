import { apiClient } from './client.js';
import {
  getAccountClosurePreview,
  getClosureSuccessors,
  getPlatformGovernanceView,
  getPlatformOrgAdmins,
  postAccountClosureDecision,
  postAccountClosureRequest,
  postPlatformRoleDecision,
  postPlatformRoleRequest,
  postSecurityIncidentReview,
  listPlatformResources,
  postPlatformOrgAdminRemoval,
  patchPlatformModeratorRole,
  patchPlatformOrganizationStatus,
  patchPlatformUserStatus,
  postPlatformOrgAdmin,
  postPlatformOrganization,
} from './platform-admin-requests.js';

export const getPlatformGovernance = () => getPlatformGovernanceView(apiClient);
export const requestPlatformRole = (input) => postPlatformRoleRequest(apiClient, input);
export const decidePlatformRoleRequest = (requestId, input) => postPlatformRoleDecision(apiClient, requestId, input);
export const reviewSecurityIncident = (incidentId, input) => postSecurityIncidentReview(apiClient, incidentId, input);

export const listPlatformOrganizations = (query, options) =>
  listPlatformResources(apiClient, '/admin/orgs', query, options);

export const listPlatformUsers = (query, options) =>
  listPlatformResources(apiClient, '/admin/users', query, options);

export const createPlatformOrganization = (input) => postPlatformOrganization(apiClient, input);

export const setPlatformOrganizationStatus = (organizationPublicId, input) =>
  patchPlatformOrganizationStatus(apiClient, organizationPublicId, input);

export const assignPlatformOrgAdmin = (organizationPublicId, input) =>
  postPlatformOrgAdmin(apiClient, organizationPublicId, input);

export const listPlatformOrgAdmins = (organizationPublicId, options) =>
  getPlatformOrgAdmins(apiClient, organizationPublicId, options);

export const removePlatformOrgAdmin = (organizationPublicId, input) =>
  postPlatformOrgAdminRemoval(apiClient, organizationPublicId, input);

export const updatePlatformModeratorRole = (userPublicId, input) =>
  patchPlatformModeratorRole(apiClient, userPublicId, input);

export const listClosureSuccessors = (userPublicId, options) => getClosureSuccessors(apiClient, userPublicId, options);

export const previewAccountClosure = (userPublicId, options) => getAccountClosurePreview(apiClient, userPublicId, options);
export const requestAccountClosure = (userPublicId, input) => postAccountClosureRequest(apiClient, userPublicId, input);
export const decideAccountClosure = (requestId, input) => postAccountClosureDecision(apiClient, requestId, input);

export const changePlatformUserStatus = (userPublicId, input) =>
  patchPlatformUserStatus(apiClient, userPublicId, input);
