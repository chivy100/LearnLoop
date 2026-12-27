import express from 'express';
import { AppError as SharedAppError } from '../../shared/errors/app-error.js';
import { requireJsonContentType as defaultRequireJsonContentType, sendSuccess as defaultSendSuccess } from '../../http/error-handler.js';
import { createDuplicateSubmissionGuard } from '../../http/middleware/duplicate-guard.js';
import { validate } from '../../http/middleware/validate.js';
import { EducationError } from './education-errors.js';
import { educationRequests } from './education.schemas.js';
import { createEducationController } from './education.controller.js';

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
  'restoreUnit',
  'restoreProgram',
  'restoreCohort',
  'listCohortMembers',
  'addCohortMember',
  'revokeCohortMember',
  'listCohortInstructors',
  'addInstructorAssignment',
  'revokeInstructorAssignment',
]);

/**
 * Pure route registration for Education Intelligence endpoints mounted under `/api/v1/orgs`.
 * Attaches auth, orgId param validation, education-read limiters (strictly on GET /reports and GET /topics),
 * JSON content-type checks, Zod body validation, duplicate-submission guards, and delegates to
 * `education.controller.js`.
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

  // The education read limit applies STRICTLY to GET /:orgId/education/reports and GET /:orgId/education/topics ONLY.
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

  // Other routes retain auth -> orgId validation -> optional legacy pass-through (no read limit).
  const authGuards = [authenticateMiddleware, validateOrgIdParam, maybeRateLimit];
  const once = createDuplicateSubmissionGuard();

  const controller = createEducationController({
    analyticsService,
    proposalsService,
    yswdService,
    hierarchyService,
    sendSuccess,
    now,
  });

  // Aggregate analytics reports (read-limited)
  router.get('/:orgId/education/reports', ...rl4ReadGuards, controller.getReport);

  // Feedback topic insights (non-employer, read-limited)
  router.get('/:orgId/education/topics', ...rl4ReadGuards, controller.getTopics);

  // Persist server-computed proposal-linked snapshot (no read limit)
  router.post('/:orgId/education/snapshots', ...authGuards, requireJsonContentType, validate({ body: educationRequests.snapshot }), controller.persistProposalSnapshot);

  // Saved figures and the cohorts a person may report on: names and already-released numbers only.
  router.get('/:orgId/education/snapshots', ...authGuards, controller.listSnapshots);
  router.get('/:orgId/education/report-cohorts', ...authGuards, controller.listReportCohorts);

  // Improvement Proposals (no read limit)
  router.get('/:orgId/improvement-proposals', ...authGuards, controller.listProposals);
  router.get('/:orgId/improvement-proposals/:proposalId', ...authGuards, controller.getProposalById);
  router.post('/:orgId/improvement-proposals', ...authGuards, requireJsonContentType, validate({ body: educationRequests.proposalCreate }), once, controller.createProposal);
  router.post('/:orgId/improvement-proposals/:proposalId/reviews', ...authGuards, requireJsonContentType, validate({ body: educationRequests.proposalReview }), once, controller.reviewProposal);
  router.post('/:orgId/improvement-proposals/:proposalId/progress', ...authGuards, requireJsonContentType, validate({ body: educationRequests.proposalProgress }), once, controller.addProposalProgress);
  router.post('/:orgId/improvement-proposals/:proposalId/owner', ...authGuards, requireJsonContentType, validate({ body: educationRequests.proposalOwner }), controller.changeProposalOwner);
  router.patch('/:orgId/improvement-proposals/:proposalId', ...authGuards, requireJsonContentType, validate({ body: educationRequests.proposalTransition }), controller.transitionProposal);

  // You Said-We Did Board (no read limit)
  router.get('/:orgId/you-said-we-did', ...authGuards, controller.listYswd);
  router.post('/:orgId/you-said-we-did', ...authGuards, requireJsonContentType, validate({ body: educationRequests.yswd }), once, controller.createYswd);
  router.patch('/:orgId/you-said-we-did/:itemId', ...authGuards, requireJsonContentType, validate({ body: educationRequests.yswd }), controller.updateYswd);

  // Academic Hierarchy CRUD (org_admin-only; no read limit)
  if (hierarchyService !== null) {
    // Education Units
    router.get('/:orgId/education/units', ...authGuards, controller.listUnits);
    router.post('/:orgId/education/units', ...authGuards, requireJsonContentType, validate({ body: educationRequests.unit }), controller.createUnit);
    router.patch('/:orgId/education/units/:unitId', ...authGuards, requireJsonContentType, validate({ body: educationRequests.unit }), controller.updateUnit);
    router.post('/:orgId/education/units/:unitId/archive', ...authGuards, controller.archiveUnit);
  router.post('/:orgId/education/units/:unitId/restore', ...authGuards, controller.restoreUnit);

    // Programs
    router.get('/:orgId/education/programs', ...authGuards, controller.listPrograms);
    router.post('/:orgId/education/programs', ...authGuards, requireJsonContentType, validate({ body: educationRequests.program }), controller.createProgram);
    router.patch('/:orgId/education/programs/:programId', ...authGuards, requireJsonContentType, validate({ body: educationRequests.program }), controller.updateProgram);
    router.post('/:orgId/education/programs/:programId/archive', ...authGuards, controller.archiveProgram);
  router.post('/:orgId/education/programs/:programId/restore', ...authGuards, controller.restoreProgram);

    // Cohorts
    router.get('/:orgId/education/cohorts', ...authGuards, controller.listCohorts);
    router.post('/:orgId/education/cohorts', ...authGuards, requireJsonContentType, validate({ body: educationRequests.cohort }), controller.createCohort);
    router.patch('/:orgId/education/cohorts/:cohortId', ...authGuards, requireJsonContentType, validate({ body: educationRequests.cohort }), controller.updateCohort);
    router.post('/:orgId/education/cohorts/:cohortId/archive', ...authGuards, controller.archiveCohort);
  router.post('/:orgId/education/cohorts/:cohortId/restore', ...authGuards, controller.restoreCohort);

    // Cohort Memberships
    router.get('/:orgId/education/cohorts/:cohortId/members', ...authGuards, controller.listCohortMembers);
    router.post('/:orgId/education/cohorts/:cohortId/members', ...authGuards, requireJsonContentType, validate({ body: educationRequests.cohortMember }), controller.addCohortMember);
    router.post('/:orgId/education/cohorts/:cohortId/members/:membershipId/revoke', ...authGuards, controller.revokeCohortMember);

    // Instructor Assignments
    router.get('/:orgId/education/cohorts/:cohortId/instructors', ...authGuards, controller.listCohortInstructors);
    router.post('/:orgId/education/cohorts/:cohortId/instructors', ...authGuards, requireJsonContentType, validate({ body: educationRequests.instructor }), controller.addInstructorAssignment);
    router.post('/:orgId/education/cohorts/:cohortId/instructors/:assignmentId/revoke', ...authGuards, controller.revokeInstructorAssignment);
  }

  return router;
}

/**
 * Express router for Education Intelligence endpoints mounted under `/api/v1/orgs`.
 * Optional `hierarchyService` mounts CRUD routes; optional `rl4IpLimiter`/`rl4UserLimiter`
 * apply the education read limit strictly to `GET /:orgId/education/reports` and `GET /:orgId/education/topics`.
 */
export function createEducationRouter({
  analyticsService,
  proposalsService,
  yswdService,
  hierarchyService = null,
  authenticateMiddleware,
  rateLimiter = null,
  rl4IpLimiter = null,
  rl4UserLimiter = null,
  now = () => new Date(),
} = {}) {
  const router = express.Router();
  return registerEducationRoutes(router, {
    analyticsService,
    proposalsService,
    yswdService,
    hierarchyService,
    authenticateMiddleware,
    requireJsonContentType: defaultRequireJsonContentType,
    sendSuccess: defaultSendSuccess,
    AppError: SharedAppError,
    rateLimiter,
    rl4IpLimiter,
    rl4UserLimiter,
    now,
  });
}
