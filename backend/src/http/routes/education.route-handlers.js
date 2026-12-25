import { EducationError } from '../../modules/education/education-errors.js';
import { createDuplicateSubmissionGuard } from '../middleware/duplicate-guard.js';
import { validate } from '../middleware/validate.js';
import { educationRequests } from '../../modules/education/education.requests.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function createOrgIdValidator(AppError) {
  return function validateOrgIdParam(req, _res, next) {
    const organizationId = req.params?.orgId;
    if (typeof organizationId !== 'string' || !UUID_PATTERN.test(organizationId)) {
      return next(new AppError({
        statusCode: 404,
        code: 'RESOURCE_NOT_FOUND',
        message: 'Organization resource not found',
      }));
    }
    return next();
  };
}

function wrapAsync(handler) {
  return function asyncRouteHandler(req, res, next) {
    return Promise.resolve()
      .then(() => handler(req, res, next))
      .catch((err) => next(err));
  };
}

const REQUIRED_HIERARCHY_METHODS = Object.freeze([
  'listUnits',
  'createUnit',
  'updateUnit',
  'archiveUnit',
  'listPrograms',
  'createProgram',
  'updateProgram',
  'archiveProgram',
  'listCohorts',
  'createCohort',
  'updateCohort',
  'archiveCohort',
  'listCohortMembers',
  'addCohortMember',
  'revokeCohortMember',
  'listCohortInstructors',
  'addInstructorAssignment',
  'revokeInstructorAssignment',
]);

/**
 * Pure route registration module for Education Intelligence endpoints mounted under `/api/v1/orgs`.
 * Services and guards are injected, so routes can be unit-tested with pure Node mock routers.
 *
 * - Reports:
 *   - GET  /:orgId/education/reports          (RL-4 protected when rl4IpLimiter/rl4UserLimiter supplied)
 *   - GET  /:orgId/education/topics           (RL-4 protected when rl4IpLimiter/rl4UserLimiter supplied)
 *  - POST /:orgId/education/snapshots
 * - Improvement proposals:
 *   - GET   /:orgId/improvement-proposals
 *   - GET   /:orgId/improvement-proposals/:proposalId
 *   - POST  /:orgId/improvement-proposals
 *   - PATCH /:orgId/improvement-proposals/:proposalId
 * - You said, we did:
 *   - GET   /:orgId/you-said-we-did
 *   - POST  /:orgId/you-said-we-did
 *   - PATCH /:orgId/you-said-we-did/:itemId
 * - (optional — mounted only when `hierarchyService` is provided; NO RL-4):
 *   - GET/POST  /:orgId/education/units, PATCH /:orgId/education/units/:unitId, POST /:orgId/education/units/:unitId/archive
 *   - GET/POST  /:orgId/education/programs, PATCH /:orgId/education/programs/:programId, POST /:orgId/education/programs/:programId/archive
 *   - GET/POST  /:orgId/education/cohorts, PATCH /:orgId/education/cohorts/:cohortId, POST /:orgId/education/cohorts/:cohortId/archive
 *   - GET/POST  /:orgId/education/cohorts/:cohortId/members, POST /:orgId/education/cohorts/:cohortId/members/:membershipId/revoke
 *   - GET/POST  /:orgId/education/cohorts/:cohortId/instructors, POST /:orgId/education/cohorts/:cohortId/instructors/:assignmentId/revoke
 */
export function registerEducationRoutes(router, {
  analyticsService,
  proposalsService,
  yswdService,
  hierarchyService = null,
  authenticateMiddleware,
  requireJsonContentType,
  sendSuccess,
  AppError = EducationError,
  rateLimiter = null,
  rl4IpLimiter = null,
  rl4UserLimiter = null,
  now = () => new Date(),
} = {}) {
  if (!router || typeof router.get !== 'function' || typeof router.post !== 'function' || typeof router.patch !== 'function') {
    throw new Error('registerEducationRoutes requires a router with get, post, and patch methods');
  }
  if (
    !analyticsService
    || typeof analyticsService.getReport !== 'function'
    || typeof analyticsService.getTopics !== 'function'
    || typeof analyticsService.persistProposalSnapshot !== 'function'
  ) {
    throw new Error('registerEducationRoutes requires analyticsService');
  }
  if (
    !proposalsService
    || typeof proposalsService.list !== 'function'
    || typeof proposalsService.getById !== 'function'
    || typeof proposalsService.create !== 'function'
    || typeof proposalsService.transition !== 'function'
  ) {
    throw new Error('registerEducationRoutes requires proposalsService');
  }
  if (
    !yswdService
    || typeof yswdService.list !== 'function'
    || typeof yswdService.create !== 'function'
    || typeof yswdService.update !== 'function'
  ) {
    throw new Error('registerEducationRoutes requires yswdService');
  }
  if (hierarchyService !== null) {
    const missingMethods = REQUIRED_HIERARCHY_METHODS.filter(
      (methodName) => typeof hierarchyService[methodName] !== 'function',
    );
    if (missingMethods.length > 0) {
      throw new Error(`registerEducationRoutes hierarchyService missing methods: ${missingMethods.join(', ')}`);
    }
  }
  if (typeof authenticateMiddleware !== 'function') {
    throw new Error('registerEducationRoutes requires authenticateMiddleware');
  }
  if (typeof requireJsonContentType !== 'function') {
    throw new Error('registerEducationRoutes requires requireJsonContentType');
  }
  if (typeof sendSuccess !== 'function') {
    throw new Error('registerEducationRoutes requires sendSuccess');
  }

  const validateOrgIdParam = createOrgIdValidator(AppError);
  const maybeRateLimit = typeof rateLimiter === 'function'
    ? rateLimiter
    : (_req, _res, next) => next();

  // RL-4 applies STRICTLY to GET /:orgId/education/reports and GET /:orgId/education/topics ONLY.
  const hasRl4Limiters = typeof rl4IpLimiter === 'function' || typeof rl4UserLimiter === 'function';
  const rl4ReadGuards = hasRl4Limiters
    ? [
      ...(typeof rl4IpLimiter === 'function' ? [rl4IpLimiter] : []),
      authenticateMiddleware,
      ...(typeof rl4UserLimiter === 'function' ? [rl4UserLimiter] : []),
      validateOrgIdParam,
      ...(typeof rateLimiter === 'function' ? [rateLimiter] : []),
    ]
    : [authenticateMiddleware, validateOrgIdParam, maybeRateLimit];

  // Non-RL-4 routes retain auth -> orgId validation -> optional legacy pass-through (NO RL-4).
  const authGuards = [authenticateMiddleware, validateOrgIdParam, maybeRateLimit];
  const once = createDuplicateSubmissionGuard();

  // Aggregate analytics reports (RL-4)
  router.get('/:orgId/education/reports', ...rl4ReadGuards, wrapAsync(async (req, res) => {
    const data = await analyticsService.getReport({
      authContext: req.auth,
      organizationId: req.params.orgId,
      query: req.query ?? {},
      requestId: req.requestId,
    });
    return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
  }));

  // Feedback topic insights (non-employer, RL-4)
  router.get('/:orgId/education/topics', ...rl4ReadGuards, wrapAsync(async (req, res) => {
    const data = await analyticsService.getTopics({
      authContext: req.auth,
      organizationId: req.params.orgId,
      query: req.query ?? {},
      requestId: req.requestId,
    });
    return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
  }));

  // Persist server-computed proposal-linked snapshot (NO RL-4)
  router.post('/:orgId/education/snapshots', ...authGuards, requireJsonContentType, validate({ body: educationRequests.snapshot }), wrapAsync(async (req, res) => {
    const data = await analyticsService.persistProposalSnapshot({
      authContext: req.auth,
      organizationId: req.params.orgId,
      payload: req.body ?? {},
      requestId: req.requestId,
    });
    return sendSuccess(res, { statusCode: 201, data, requestId: req.requestId, now });
  }));

  // Improvement Proposals (NO RL-4)
  router.get('/:orgId/improvement-proposals', ...authGuards, wrapAsync(async (req, res) => {
    const data = await proposalsService.list({
      authContext: req.auth,
      organizationId: req.params.orgId,
      query: req.query ?? {},
    });
    return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
  }));

  router.get('/:orgId/improvement-proposals/:proposalId', ...authGuards, wrapAsync(async (req, res) => {
    const data = await proposalsService.getById({
      authContext: req.auth,
      organizationId: req.params.orgId,
      proposalId: req.params.proposalId,
    });
    return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
  }));

  router.post('/:orgId/improvement-proposals', ...authGuards, requireJsonContentType, validate({ body: educationRequests.proposalCreate }), once, wrapAsync(async (req, res) => {
    const data = await proposalsService.create({
      authContext: req.auth,
      organizationId: req.params.orgId,
      payload: req.body ?? {},
      requestId: req.requestId,
    });
    return sendSuccess(res, { statusCode: 201, data, requestId: req.requestId, now });
  }));

  router.post('/:orgId/improvement-proposals/:proposalId/reviews', ...authGuards, requireJsonContentType, validate({ body: educationRequests.proposalReview }), once, wrapAsync(async (req, res) => {
    const data = await proposalsService.review({
      authContext: req.auth,
      organizationId: req.params.orgId,
      proposalId: req.params.proposalId,
      payload: req.body ?? {},
      requestId: req.requestId,
    });
    return sendSuccess(res, { statusCode: 201, data, requestId: req.requestId, now });
  }));

  router.patch('/:orgId/improvement-proposals/:proposalId', ...authGuards, requireJsonContentType, validate({ body: educationRequests.proposalTransition }), wrapAsync(async (req, res) => {
    const data = await proposalsService.transition({
      authContext: req.auth,
      organizationId: req.params.orgId,
      proposalId: req.params.proposalId,
      payload: req.body ?? {},
      requestId: req.requestId,
    });
    return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
  }));

  // You Said-We Did Board (NO RL-4)
  router.get('/:orgId/you-said-we-did', ...authGuards, wrapAsync(async (req, res) => {
    const data = await yswdService.list({
      authContext: req.auth,
      organizationId: req.params.orgId,
      query: req.query ?? {},
    });
    return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
  }));

  router.post('/:orgId/you-said-we-did', ...authGuards, requireJsonContentType, validate({ body: educationRequests.yswd }), once, wrapAsync(async (req, res) => {
    const data = await yswdService.create({
      authContext: req.auth,
      organizationId: req.params.orgId,
      payload: req.body ?? {},
      requestId: req.requestId,
    });
    return sendSuccess(res, { statusCode: 201, data, requestId: req.requestId, now });
  }));

  router.patch('/:orgId/you-said-we-did/:itemId', ...authGuards, requireJsonContentType, validate({ body: educationRequests.yswd }), wrapAsync(async (req, res) => {
    const data = await yswdService.update({
      authContext: req.auth,
      organizationId: req.params.orgId,
      itemId: req.params.itemId,
      payload: req.body ?? {},
      requestId: req.requestId,
    });
    return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
  }));

  // Academic Hierarchy CRUD (org_admin-only; NO RL-4)
  if (hierarchyService !== null) {
    // Education Units
    router.get('/:orgId/education/units', ...authGuards, wrapAsync(async (req, res) => {
      const data = await hierarchyService.listUnits({
        authContext: req.auth,
        organizationId: req.params.orgId,
        query: req.query ?? {},
      });
      return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
    }));

    router.post('/:orgId/education/units', ...authGuards, requireJsonContentType, validate({ body: educationRequests.unit }), wrapAsync(async (req, res) => {
      const data = await hierarchyService.createUnit({
        authContext: req.auth,
        organizationId: req.params.orgId,
        payload: req.body ?? {},
        requestId: req.requestId,
      });
      return sendSuccess(res, { statusCode: 201, data, requestId: req.requestId, now });
    }));

    router.patch('/:orgId/education/units/:unitId', ...authGuards, requireJsonContentType, validate({ body: educationRequests.unit }), wrapAsync(async (req, res) => {
      const data = await hierarchyService.updateUnit({
        authContext: req.auth,
        organizationId: req.params.orgId,
        unitId: req.params.unitId,
        payload: req.body ?? {},
        requestId: req.requestId,
      });
      return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
    }));

    router.post('/:orgId/education/units/:unitId/archive', ...authGuards, wrapAsync(async (req, res) => {
      const data = await hierarchyService.archiveUnit({
        authContext: req.auth,
        organizationId: req.params.orgId,
        unitId: req.params.unitId,
        requestId: req.requestId,
      });
      return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
    }));

    // Programs
    router.get('/:orgId/education/programs', ...authGuards, wrapAsync(async (req, res) => {
      const data = await hierarchyService.listPrograms({
        authContext: req.auth,
        organizationId: req.params.orgId,
        query: req.query ?? {},
      });
      return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
    }));

    router.post('/:orgId/education/programs', ...authGuards, requireJsonContentType, validate({ body: educationRequests.program }), wrapAsync(async (req, res) => {
      const data = await hierarchyService.createProgram({
        authContext: req.auth,
        organizationId: req.params.orgId,
        payload: req.body ?? {},
        requestId: req.requestId,
      });
      return sendSuccess(res, { statusCode: 201, data, requestId: req.requestId, now });
    }));

    router.patch('/:orgId/education/programs/:programId', ...authGuards, requireJsonContentType, validate({ body: educationRequests.program }), wrapAsync(async (req, res) => {
      const data = await hierarchyService.updateProgram({
        authContext: req.auth,
        organizationId: req.params.orgId,
        programId: req.params.programId,
        payload: req.body ?? {},
        requestId: req.requestId,
      });
      return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
    }));

    router.post('/:orgId/education/programs/:programId/archive', ...authGuards, wrapAsync(async (req, res) => {
      const data = await hierarchyService.archiveProgram({
        authContext: req.auth,
        organizationId: req.params.orgId,
        programId: req.params.programId,
        requestId: req.requestId,
      });
      return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
    }));

    // Cohorts
    router.get('/:orgId/education/cohorts', ...authGuards, wrapAsync(async (req, res) => {
      const data = await hierarchyService.listCohorts({
        authContext: req.auth,
        organizationId: req.params.orgId,
        query: req.query ?? {},
      });
      return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
    }));

    router.post('/:orgId/education/cohorts', ...authGuards, requireJsonContentType, validate({ body: educationRequests.cohort }), wrapAsync(async (req, res) => {
      const data = await hierarchyService.createCohort({
        authContext: req.auth,
        organizationId: req.params.orgId,
        payload: req.body ?? {},
        requestId: req.requestId,
      });
      return sendSuccess(res, { statusCode: 201, data, requestId: req.requestId, now });
    }));

    router.patch('/:orgId/education/cohorts/:cohortId', ...authGuards, requireJsonContentType, validate({ body: educationRequests.cohort }), wrapAsync(async (req, res) => {
      const data = await hierarchyService.updateCohort({
        authContext: req.auth,
        organizationId: req.params.orgId,
        cohortId: req.params.cohortId,
        payload: req.body ?? {},
        requestId: req.requestId,
      });
      return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
    }));

    router.post('/:orgId/education/cohorts/:cohortId/archive', ...authGuards, wrapAsync(async (req, res) => {
      const data = await hierarchyService.archiveCohort({
        authContext: req.auth,
        organizationId: req.params.orgId,
        cohortId: req.params.cohortId,
        requestId: req.requestId,
      });
      return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
    }));

    // Cohort Memberships
    router.get('/:orgId/education/cohorts/:cohortId/members', ...authGuards, wrapAsync(async (req, res) => {
      const data = await hierarchyService.listCohortMembers({
        authContext: req.auth,
        organizationId: req.params.orgId,
        cohortId: req.params.cohortId,
        query: req.query ?? {},
      });
      return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
    }));

    router.post('/:orgId/education/cohorts/:cohortId/members', ...authGuards, requireJsonContentType, validate({ body: educationRequests.cohortMember }), wrapAsync(async (req, res) => {
      const data = await hierarchyService.addCohortMember({
        authContext: req.auth,
        organizationId: req.params.orgId,
        cohortId: req.params.cohortId,
        payload: req.body ?? {},
        requestId: req.requestId,
      });
      return sendSuccess(res, { statusCode: 201, data, requestId: req.requestId, now });
    }));

    router.post('/:orgId/education/cohorts/:cohortId/members/:membershipId/revoke', ...authGuards, wrapAsync(async (req, res) => {
      const data = await hierarchyService.revokeCohortMember({
        authContext: req.auth,
        organizationId: req.params.orgId,
        cohortId: req.params.cohortId,
        membershipId: req.params.membershipId,
        requestId: req.requestId,
      });
      return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
    }));

    // Instructor Assignments
    router.get('/:orgId/education/cohorts/:cohortId/instructors', ...authGuards, wrapAsync(async (req, res) => {
      const data = await hierarchyService.listCohortInstructors({
        authContext: req.auth,
        organizationId: req.params.orgId,
        cohortId: req.params.cohortId,
        query: req.query ?? {},
      });
      return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
    }));

    router.post('/:orgId/education/cohorts/:cohortId/instructors', ...authGuards, requireJsonContentType, validate({ body: educationRequests.instructor }), wrapAsync(async (req, res) => {
      const data = await hierarchyService.addInstructorAssignment({
        authContext: req.auth,
        organizationId: req.params.orgId,
        cohortId: req.params.cohortId,
        payload: req.body ?? {},
        requestId: req.requestId,
      });
      return sendSuccess(res, { statusCode: 201, data, requestId: req.requestId, now });
    }));

    router.post('/:orgId/education/cohorts/:cohortId/instructors/:assignmentId/revoke', ...authGuards, wrapAsync(async (req, res) => {
      const data = await hierarchyService.revokeInstructorAssignment({
        authContext: req.auth,
        organizationId: req.params.orgId,
        cohortId: req.params.cohortId,
        assignmentId: req.params.assignmentId,
        requestId: req.requestId,
      });
      return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
    }));
  }

  return router;
}
