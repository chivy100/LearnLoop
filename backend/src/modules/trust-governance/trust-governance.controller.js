import { sendSuccess } from '../../http/error-handler.js';
import {
  accountStatusBodySchema,
  closureDecisionBodySchema,
  closureRequestBodySchema,
  closureSuccessorQuerySchema,
  successorQuerySchema,
  createOrgBodySchema,
  incidentReviewBodySchema,
  moderatorBodySchema,
  orgAdminBodySchema,
  orgAdminRevokeBodySchema,
  orgListQuerySchema,
  orgStatusBodySchema,
  parseAuditLogQuery,
  parsePlatformSchema,
  requireUuidParam,
  roleDecisionBodySchema,
  roleRequestBodySchema,
  userListQuerySchema,
} from './org-assignment.schemas.js';

export function createOrgAssignmentController({ orgAssignmentService, now = () => new Date() } = {}) {
  return Object.freeze({
    async listMembers(req, res) {
      const result = await orgAssignmentService.listMembers({
        authContext: req.auth,
        organizationPublicId: req.params.orgId,
        ...req.memberListQuery,
      });
      return sendSuccess(res, {
        data: result.items,
        pagination: result.pagination,
        meta: result.roleCounts ? { roleCounts: result.roleCounts } : undefined,
        requestId: req.requestId,
        now,
      });
    },

    async assignMember(req, res) {
      const organizationPublicId = req.params?.orgId;
      const result = await orgAssignmentService.assignMember({
        authContext: req.auth,
        organizationPublicId,
        payload: req.body,
        requestId: req.requestId,
      });
      return sendSuccess(res, {
        statusCode: result.statusCode,
        data: result.data,
        requestId: req.requestId,
        now,
      });
    },

    async updateMemberRoles(req, res) {
      const result = await orgAssignmentService.updateMemberRoles({
        authContext: req.auth,
        organizationPublicId: req.params.orgId,
        membershipId: req.params.membershipId,
        payload: req.body,
        requestId: req.requestId,
      });
      return sendSuccess(res, {
        statusCode: result.statusCode,
        data: result.data,
        requestId: req.requestId,
        now,
      });
    },

    async leaveOrganization(req, res) {
      const result = await orgAssignmentService.leaveOrganization({
        authContext: req.auth,
        organizationPublicId: req.params.orgId,
        payload: req.body,
        requestId: req.requestId,
      });
      return sendSuccess(res, {
        statusCode: result.statusCode,
        data: result.data,
        requestId: req.requestId,
        now,
      });
    },

    setShare(share) {
      return async function handleSetShare(req, res) {
        const result = await orgAssignmentService.setShare({
          authContext: req.auth,
          organizationPublicId: req.params.orgId,
          membershipId: req.params.membershipId,
          payload: req.body,
          requestId: req.requestId,
          share,
        });
        return sendSuccess(res, {
          statusCode: result.statusCode,
          data: result.data,
          requestId: req.requestId,
          now,
        });
      };
    },

    async listMemberGroupSuccessors(req, res) {
      const { q } = parsePlatformSchema(successorQuerySchema, req.query);
      const result = await orgAssignmentService.listGroupSuccessors({ authContext: req.auth, organizationPublicId: req.params.orgId, membershipId: req.params.membershipId ?? null, search: q });
      return sendSuccess(res, { data: result.items, requestId: req.requestId, now });
    },

    async listOwnerlessGroups(req, res) {
      const { q } = parsePlatformSchema(successorQuerySchema, req.query);
      const result = await orgAssignmentService.listOwnerlessGroups({ authContext: req.auth, organizationPublicId: req.params.orgId, search: q });
      return sendSuccess(res, { data: result.items, requestId: req.requestId, now });
    },

    async assignGroupOwner(req, res) {
      const groupPublicId = requireUuidParam(req.params.groupId, 'Study group');
      const result = await orgAssignmentService.assignGroupOwner({ authContext: req.auth, organizationPublicId: req.params.orgId, groupPublicId, payload: req.body, requestId: req.requestId });
      return sendSuccess(res, { statusCode: result.statusCode, data: result.data, requestId: req.requestId, now });
    },

    async revokeMember(req, res) {
      const result = await orgAssignmentService.revokeMember({
        authContext: req.auth,
        organizationPublicId: req.params.orgId,
        membershipId: req.params.membershipId,
        payload: req.body,
        requestId: req.requestId,
      });
      return sendSuccess(res, {
        statusCode: result.statusCode,
        data: result.data,
        requestId: req.requestId,
        now,
      });
    },
  });
}

export function createPlatformAdminController({
  platformModeratorService,
  platformOrganizationService,
  platformGovernanceService = null,
  accountLifecycleService,
  platformAdminReadService,
  now = () => new Date(),
} = {}) {
  return Object.freeze({
    async listOrganizations(req, res) {
      const query = parsePlatformSchema(orgListQuerySchema, req.query);
      const result = await platformAdminReadService.listOrganizations({ authContext: req.auth, ...query });
      return sendSuccess(res, { data: result.items, pagination: result.pagination, requestId: req.requestId, now });
    },

    async listUsers(req, res) {
      const query = parsePlatformSchema(userListQuerySchema, req.query);
      const result = await platformAdminReadService.listUsers({ authContext: req.auth, ...query });
      return sendSuccess(res, { data: result.items, pagination: result.pagination, requestId: req.requestId, now });
    },

    async listOrgAdmins(req, res) {
      const organizationPublicId = requireUuidParam(req.params.orgId, 'Organization');
      const result = await platformAdminReadService.listOrgAdmins({ authContext: req.auth, organizationPublicId });
      return sendSuccess(res, { data: result.items, requestId: req.requestId, now });
    },

    async listClosureSuccessors(req, res) {
      const userPublicId = requireUuidParam(req.params.userId, 'User');
      const { q, organizationId = null } = parsePlatformSchema(closureSuccessorQuerySchema, req.query);
      const result = await platformAdminReadService.listClosureSuccessors({ authContext: req.auth, userPublicId, organizationPublicId: organizationId, search: q });
      return sendSuccess(res, { data: result.items, requestId: req.requestId, now });
    },

    async createDraftOrganization(req, res) {
      const body = parsePlatformSchema(createOrgBodySchema, req.body);
      const result = await platformOrganizationService.createDraft({ authContext: req.auth, ...body, requestId: req.requestId });
      return sendSuccess(res, { statusCode: result.statusCode, data: result.data, requestId: req.requestId, now });
    },

    async setOrganizationStatus(req, res) {
      const organizationPublicId = requireUuidParam(req.params.orgId, 'Organization');
      const body = parsePlatformSchema(orgStatusBodySchema, req.body);
      const result = await platformOrganizationService.setStatus({ authContext: req.auth, organizationPublicId, ...body, requestId: req.requestId });
      return sendSuccess(res, { statusCode: result.statusCode, data: result.data, requestId: req.requestId, now });
    },

    async assignOrgAdmin(req, res) {
      const organizationPublicId = requireUuidParam(req.params.orgId, 'Organization');
      const body = parsePlatformSchema(orgAdminBodySchema, req.body);
      const result = await platformOrganizationService.assignOrgAdmin({
        authContext: req.auth,
        organizationPublicId,
        targetUserPublicId: body.userId,
        stepUpPassword: body.stepUpPassword,
        replaceRoles: body.replaceRoles,
        reason: body.reason,
        requestId: req.requestId,
      });
      return sendSuccess(res, { statusCode: result.statusCode, data: result.data, requestId: req.requestId, now });
    },

    async revokeOrgAdmin(req, res) {
      const organizationPublicId = requireUuidParam(req.params.orgId, 'Organization');
      const body = parsePlatformSchema(orgAdminRevokeBodySchema, req.body);
      const result = await platformOrganizationService.revokeOrgAdmin({
        authContext: req.auth,
        organizationPublicId,
        targetUserPublicId: body.userId,
        reason: body.reason,
        stepUpPassword: body.stepUpPassword,
        communityOwnerSuccessors: body.communityOwnerSuccessors,
        requestId: req.requestId,
      });
      return sendSuccess(res, { statusCode: result.statusCode, data: result.data, requestId: req.requestId, now });
    },

    async getGovernanceOverview(req, res) {
      return sendSuccess(res, { data: await platformGovernanceService.overview({ authContext: req.auth }), requestId: req.requestId, now });
    },

    async reviewSecurityIncident(req, res) {
      const incidentPublicId = requireUuidParam(req.params.id, 'Incident');
      const body = parsePlatformSchema(incidentReviewBodySchema, req.body);
      const result = await platformGovernanceService.reviewIncident({ authContext: req.auth, incidentPublicId, ...body, requestId: req.requestId });
      return sendSuccess(res, { statusCode: result.statusCode, data: result.data, requestId: req.requestId, now });
    },

    async createPlatformRoleRequest(req, res) {
      const { userId, ...body } = parsePlatformSchema(roleRequestBodySchema, req.body);
      const result = await platformGovernanceService.createRequest({ authContext: req.auth, targetUserPublicId: userId, ...body, requestId: req.requestId });
      return sendSuccess(res, { statusCode: result.statusCode, data: result.data, requestId: req.requestId, now });
    },

    async decidePlatformRoleRequest(req, res) {
      const requestPublicId = requireUuidParam(req.params.id, 'Request');
      const body = parsePlatformSchema(roleDecisionBodySchema, req.body);
      const result = await platformGovernanceService.decideRequest({ authContext: req.auth, requestPublicId, ...body, requestId: req.requestId });
      return sendSuccess(res, { statusCode: result.statusCode, data: result.data, requestId: req.requestId, now });
    },

    async updateModeratorRole(req, res) {
      const targetUserPublicId = requireUuidParam(req.params.userId, 'User');
      const body = parsePlatformSchema(moderatorBodySchema, req.body);
      const method = body.action === 'grant' ? 'grantModerator' : 'revokeModerator';
      const result = await platformModeratorService[method]({
        authContext: req.auth,
        targetUserPublicId,
        roleCode: body.roleCode,
        reason: body.reason,
        stepUpPassword: body.stepUpPassword,
        requestId: req.requestId,
      });
      return sendSuccess(res, { statusCode: result.statusCode, data: result.data, requestId: req.requestId, now });
    },

    async previewAccountClosure(req, res) {
      const targetUserPublicId = requireUuidParam(req.params.userId, 'User');
      return sendSuccess(res, { data: await accountLifecycleService.previewClosure({ authContext: req.auth, targetUserPublicId }), requestId: req.requestId, now });
    },

    async requestAccountClosure(req, res) {
      const targetUserPublicId = requireUuidParam(req.params.userId, 'User');
      const body = parsePlatformSchema(closureRequestBodySchema, req.body);
      const result = await accountLifecycleService.requestClosure({ authContext: req.auth, targetUserPublicId, ...body, requestId: req.requestId });
      return sendSuccess(res, { statusCode: result.statusCode, data: result.data, requestId: req.requestId, now });
    },

    async decideAccountClosure(req, res) {
      const requestPublicId = requireUuidParam(req.params.id, 'Request');
      const body = parsePlatformSchema(closureDecisionBodySchema, req.body);
      const result = await accountLifecycleService.decideClosure({ authContext: req.auth, requestPublicId, ...body, requestId: req.requestId });
      return sendSuccess(res, { statusCode: result.statusCode, data: result.data, requestId: req.requestId, now });
    },

    async updateAccountStatus(req, res) {
      const targetUserPublicId = requireUuidParam(req.params.userId, 'User');
      const body = parsePlatformSchema(accountStatusBodySchema, req.body);
      const result = await accountLifecycleService.changeStatus({
        authContext: req.auth,
        targetUserPublicId,
        ...body,
        requestId: req.requestId,
      });
      return sendSuccess(res, { statusCode: result.statusCode, data: result.data, requestId: req.requestId, now });
    },
  });
}

export function createAuditViewerController({ auditQueryService, now = () => new Date() } = {}) {
  return Object.freeze({
    async listPlatform(req, res) {
      const query = parseAuditLogQuery(req.query);
      const result = await auditQueryService.listPlatform({ authContext: req.auth, ...query });
      return sendSuccess(res, { data: result.items, pagination: result.pagination, requestId: req.requestId, now });
    },

    async listOrganization(req, res) {
      requireUuidParam(req.params.orgId, 'Organization');
      const query = parseAuditLogQuery(req.query);
      const result = await auditQueryService.listOrganization({
        authContext: req.auth,
        orgPublicId: req.params.orgId,
        ...query,
      });
      return sendSuccess(res, { data: result.items, pagination: result.pagination, requestId: req.requestId, now });
    },
  });
}
