function wrapAsync(handler) {
  return function asyncRouteHandler(req, res, next) {
    return Promise.resolve()
      .then(() => handler(req, res, next))
      .catch((err) => next(err));
  };
}

/**
 * HTTP controller for Education Intelligence endpoints.
 * Handles request extraction, service invocation, and sendSuccess envelopes only.
 * Zero SQL and zero core domain logic.
 */
export function createEducationController({
  analyticsService,
  proposalsService,
  yswdService,
  hierarchyService = null,
  sendSuccess,
  now = () => new Date(),
} = {}) {
  const controller = {
    getReport: wrapAsync(async (req, res) => {
      const data = await analyticsService.getReport({
        authContext: req.auth,
        organizationId: req.params.orgId,
        query: req.query ?? {},
        requestId: req.requestId,
      });
      return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
    }),

    getTopics: wrapAsync(async (req, res) => {
      const data = await analyticsService.getTopics({
        authContext: req.auth,
        organizationId: req.params.orgId,
        query: req.query ?? {},
        requestId: req.requestId,
      });
      return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
    }),

    persistProposalSnapshot: wrapAsync(async (req, res) => {
      const data = await analyticsService.persistProposalSnapshot({
        authContext: req.auth,
        organizationId: req.params.orgId,
        payload: req.body ?? {},
        requestId: req.requestId,
      });
      return sendSuccess(res, { statusCode: 201, data, requestId: req.requestId, now });
    }),

    listProposals: wrapAsync(async (req, res) => {
      const data = await proposalsService.list({
        authContext: req.auth,
        organizationId: req.params.orgId,
        query: req.query ?? {},
      });
      return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
    }),

    getProposalById: wrapAsync(async (req, res) => {
      const data = await proposalsService.getById({
        authContext: req.auth,
        organizationId: req.params.orgId,
        proposalId: req.params.proposalId,
      });
      return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
    }),

    createProposal: wrapAsync(async (req, res) => {
      const data = await proposalsService.create({
        authContext: req.auth,
        organizationId: req.params.orgId,
        payload: req.body ?? {},
        requestId: req.requestId,
      });
      return sendSuccess(res, { statusCode: 201, data, requestId: req.requestId, now });
    }),

    reviewProposal: wrapAsync(async (req, res) => {
      const data = await proposalsService.review({
        authContext: req.auth,
        organizationId: req.params.orgId,
        proposalId: req.params.proposalId,
        payload: req.body ?? {},
        requestId: req.requestId,
      });
      return sendSuccess(res, { statusCode: 201, data, requestId: req.requestId, now });
    }),

    transitionProposal: wrapAsync(async (req, res) => {
      const data = await proposalsService.transition({
        authContext: req.auth,
        organizationId: req.params.orgId,
        proposalId: req.params.proposalId,
        payload: req.body ?? {},
        requestId: req.requestId,
      });
      return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
    }),

    addProposalProgress: wrapAsync(async (req, res) => {
      const data = await proposalsService.addProgress({ authContext: req.auth, organizationId: req.params.orgId, proposalId: req.params.proposalId, payload: req.body ?? {}, requestId: req.requestId });
      return sendSuccess(res, { statusCode: 201, data, requestId: req.requestId, now });
    }),

    changeProposalOwner: wrapAsync(async (req, res) => {
      const data = await proposalsService.changeOwner({ authContext: req.auth, organizationId: req.params.orgId, proposalId: req.params.proposalId, payload: req.body ?? {}, requestId: req.requestId });
      return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
    }),

    listSnapshots: wrapAsync(async (req, res) => {
      const data = await analyticsService.listSnapshots({ authContext: req.auth, organizationId: req.params.orgId });
      return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
    }),

    listReportCohorts: wrapAsync(async (req, res) => {
      const data = await analyticsService.listReportCohorts({ authContext: req.auth, organizationId: req.params.orgId });
      return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
    }),

    listYswd: wrapAsync(async (req, res) => {
      const data = await yswdService.list({
        authContext: req.auth,
        organizationId: req.params.orgId,
        query: req.query ?? {},
      });
      return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
    }),

    createYswd: wrapAsync(async (req, res) => {
      const data = await yswdService.create({
        authContext: req.auth,
        organizationId: req.params.orgId,
        payload: req.body ?? {},
        requestId: req.requestId,
      });
      return sendSuccess(res, { statusCode: 201, data, requestId: req.requestId, now });
    }),

    updateYswd: wrapAsync(async (req, res) => {
      const data = await yswdService.update({
        authContext: req.auth,
        organizationId: req.params.orgId,
        itemId: req.params.itemId,
        payload: req.body ?? {},
        requestId: req.requestId,
      });
      return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
    }),
  };

  if (hierarchyService !== null) {
    Object.assign(controller, {
      listUnits: wrapAsync(async (req, res) => {
        const data = await hierarchyService.listUnits({
          authContext: req.auth,
          organizationId: req.params.orgId,
          query: req.query ?? {},
        });
        return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
      }),

      createUnit: wrapAsync(async (req, res) => {
        const data = await hierarchyService.createUnit({
          authContext: req.auth,
          organizationId: req.params.orgId,
          payload: req.body ?? {},
          requestId: req.requestId,
        });
        return sendSuccess(res, { statusCode: 201, data, requestId: req.requestId, now });
      }),

      updateUnit: wrapAsync(async (req, res) => {
        const data = await hierarchyService.updateUnit({
          authContext: req.auth,
          organizationId: req.params.orgId,
          unitId: req.params.unitId,
          payload: req.body ?? {},
          requestId: req.requestId,
        });
        return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
      }),

      archiveUnit: wrapAsync(async (req, res) => {
        const data = await hierarchyService.archiveUnit({
          authContext: req.auth,
          organizationId: req.params.orgId,
          unitId: req.params.unitId,
          requestId: req.requestId,
        });
        return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
      }),

      listPrograms: wrapAsync(async (req, res) => {
        const data = await hierarchyService.listPrograms({
          authContext: req.auth,
          organizationId: req.params.orgId,
          query: req.query ?? {},
        });
        return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
      }),

      createProgram: wrapAsync(async (req, res) => {
        const data = await hierarchyService.createProgram({
          authContext: req.auth,
          organizationId: req.params.orgId,
          payload: req.body ?? {},
          requestId: req.requestId,
        });
        return sendSuccess(res, { statusCode: 201, data, requestId: req.requestId, now });
      }),

      updateProgram: wrapAsync(async (req, res) => {
        const data = await hierarchyService.updateProgram({
          authContext: req.auth,
          organizationId: req.params.orgId,
          programId: req.params.programId,
          payload: req.body ?? {},
          requestId: req.requestId,
        });
        return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
      }),

      archiveProgram: wrapAsync(async (req, res) => {
        const data = await hierarchyService.archiveProgram({
          authContext: req.auth,
          organizationId: req.params.orgId,
          programId: req.params.programId,
          requestId: req.requestId,
        });
        return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
      }),

      listCohorts: wrapAsync(async (req, res) => {
        const data = await hierarchyService.listCohorts({
          authContext: req.auth,
          organizationId: req.params.orgId,
          query: req.query ?? {},
        });
        return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
      }),

      createCohort: wrapAsync(async (req, res) => {
        const data = await hierarchyService.createCohort({
          authContext: req.auth,
          organizationId: req.params.orgId,
          payload: req.body ?? {},
          requestId: req.requestId,
        });
        return sendSuccess(res, { statusCode: 201, data, requestId: req.requestId, now });
      }),

      updateCohort: wrapAsync(async (req, res) => {
        const data = await hierarchyService.updateCohort({
          authContext: req.auth,
          organizationId: req.params.orgId,
          cohortId: req.params.cohortId,
          payload: req.body ?? {},
          requestId: req.requestId,
        });
        return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
      }),

      archiveCohort: wrapAsync(async (req, res) => {
        const data = await hierarchyService.archiveCohort({
          authContext: req.auth,
          organizationId: req.params.orgId,
          cohortId: req.params.cohortId,
          requestId: req.requestId,
        });
        return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
      }),

      restoreUnit: wrapAsync(async (req, res) => {
        const data = await hierarchyService.restoreUnit({ authContext: req.auth, organizationId: req.params.orgId, unitId: req.params.unitId, requestId: req.requestId });
        return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
      }),

      restoreProgram: wrapAsync(async (req, res) => {
        const data = await hierarchyService.restoreProgram({ authContext: req.auth, organizationId: req.params.orgId, programId: req.params.programId, requestId: req.requestId });
        return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
      }),

      restoreCohort: wrapAsync(async (req, res) => {
        const data = await hierarchyService.restoreCohort({ authContext: req.auth, organizationId: req.params.orgId, cohortId: req.params.cohortId, requestId: req.requestId });
        return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
      }),

      listCohortMembers: wrapAsync(async (req, res) => {
        const data = await hierarchyService.listCohortMembers({
          authContext: req.auth,
          organizationId: req.params.orgId,
          cohortId: req.params.cohortId,
          query: req.query ?? {},
        });
        return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
      }),

      addCohortMember: wrapAsync(async (req, res) => {
        const data = await hierarchyService.addCohortMember({
          authContext: req.auth,
          organizationId: req.params.orgId,
          cohortId: req.params.cohortId,
          payload: req.body ?? {},
          requestId: req.requestId,
        });
        return sendSuccess(res, { statusCode: 201, data, requestId: req.requestId, now });
      }),

      revokeCohortMember: wrapAsync(async (req, res) => {
        const data = await hierarchyService.revokeCohortMember({
          authContext: req.auth,
          organizationId: req.params.orgId,
          cohortId: req.params.cohortId,
          membershipId: req.params.membershipId,
          requestId: req.requestId,
        });
        return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
      }),

      listCohortInstructors: wrapAsync(async (req, res) => {
        const data = await hierarchyService.listCohortInstructors({
          authContext: req.auth,
          organizationId: req.params.orgId,
          cohortId: req.params.cohortId,
          query: req.query ?? {},
        });
        return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
      }),

      addInstructorAssignment: wrapAsync(async (req, res) => {
        const data = await hierarchyService.addInstructorAssignment({
          authContext: req.auth,
          organizationId: req.params.orgId,
          cohortId: req.params.cohortId,
          payload: req.body ?? {},
          requestId: req.requestId,
        });
        return sendSuccess(res, { statusCode: 201, data, requestId: req.requestId, now });
      }),

      revokeInstructorAssignment: wrapAsync(async (req, res) => {
        const data = await hierarchyService.revokeInstructorAssignment({
          authContext: req.auth,
          organizationId: req.params.orgId,
          cohortId: req.params.cohortId,
          assignmentId: req.params.assignmentId,
          requestId: req.requestId,
        });
        return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
      }),
    });
  }

  return Object.freeze(controller);
}
