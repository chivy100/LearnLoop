import { createDbGateway } from '../db/gateway.js';
import { createDisabledMailer, createInMemoryTestMailer } from '../infra/mailer.port.js';
import { createFileSinkMailer, createMailpitMailer, createSmtpMailer } from '../infra/mail-transports.js';
import { createMailDispatcher } from '../modules/identity/mail-dispatcher.js';
import { createMailOutboxRepository } from '../modules/identity/mail-outbox.repository.js';
import { AppError } from '../shared/errors/app-error.js';
import { createAuthenticateMiddleware } from '../http/middleware/authenticate.js';
import { createAuthRateLimiters, createAiRateLimiters, createRl4RateLimiters } from '../http/middleware/rate-limiter.js';
import { createAuthRouter, createMeContextsRouter } from '../modules/identity/auth.routes.js';
import { createEducationRouter } from '../modules/education/education.routes.js';
import {
  createOrgAssignmentIpPreParserMiddleware,
  createOrgAssignmentRouter,
} from '../modules/trust-governance/org-assignment.routes.js';
import {
  createLivePlatformAdminActorLimiter,
  createPlatformAdminIpPreParserMiddleware,
  createPlatformAdminRouter,
} from '../modules/trust-governance/platform-admin.routes.js';
import { createAccountOwnerIpPreParserMiddleware, createAccountOwnerRouter } from '../modules/identity/account-owner.routes.js';
import { createEducationAnalyticsService } from '../modules/education/analytics.service.js';
import { createQueryLedger } from '../modules/education/query-ledger.js';
import { createEducationHierarchyService } from '../modules/education/hierarchy.service.js';
import { createLearningSupportAggregatePort } from '../modules/education/learning-support-aggregate.port.js';
import { createImprovementProposalsService } from '../modules/education/proposals.service.js';
import { createYswdService } from '../modules/education/yswd.service.js';
import { createAuthRepository } from '../modules/identity/auth.repository.js';
import { createAccountLifecycleService } from '../modules/identity/account-lifecycle.service.js';
import { createAuthService } from '../modules/identity/auth.service.js';
import { createJwtService } from '../modules/identity/jwt.service.js';
import { createMembershipClosureParticipant } from '../modules/trust-governance/membership-closure.participant.js';
import { createAuditWriter } from '../modules/trust-governance/audit-writer.js';
import { createAuthzTransactionCoordinator } from '../modules/trust-governance/authz-tx.js';
import { createOrgAssignmentService } from '../modules/trust-governance/org-assignment.service.js';
import { createPlatformGovernanceService } from '../modules/trust-governance/platform-governance.service.js';
import { createPlatformModeratorService } from '../modules/trust-governance/platform-moderator.service.js';
import { createPlatformOrganizationService } from '../modules/trust-governance/platform-organization.service.js';
import { createPlatformAdminReadService } from '../modules/trust-governance/platform-admin-read.service.js';
import { createAuditQueryService } from '../modules/trust-governance/audit-query.service.js';
import { createAuditViewerRouter } from '../modules/trust-governance/audit-viewer.routes.js';
import { evaluateAuthorization } from '../modules/trust-governance/permission-policy.js';
import { createCommunityService } from '../modules/community/community.service.js';
import {
  COMMUNITY_CLOSURE_PARTICIPANT_NAME,
  createCommunityClosureParticipant,
} from '../modules/community/community-closure.participant.js';
import { createCommunityRouter, createPlatformModerationRouter } from '../modules/community/community.routes.js';
import { createLearningPulseRepository } from '../modules/support/learning-pulse.repository.js';
import { createLearningPulseService } from '../modules/support/learning-pulse.service.js';
import { createLearningPulseRouter } from '../modules/support/learning-pulse.routes.js';
import { createOrgFeedbackRouter } from '../modules/support/org-feedback.routes.js';
import { createSupportCasesRouter } from '../modules/support/support-cases.routes.js';
import { createExceptionalAccessRouter } from '../modules/support/exceptional-access.routes.js';
import { createOrgFeedbackSubmissionService } from '../modules/support/feedback-submission.service.js';
import { createRecipientLookupRouter } from '../modules/support/recipient-lookup.routes.js';
import { createRecipientLookupService } from '../modules/support/recipient-lookup.service.js';
import { createSenderFeedbackCaseService, createSupportCaseService } from '../modules/support/support-case.service.js';
import { createExceptionalAccessService } from '../modules/support/exceptional-access.service.js';
import { createMysqlIdentityGate } from '../modules/support/mysql-identity-gate.js';
import { createSenderRefFactory } from '../modules/support/sender-ref.js';
import { createEvidenceService } from '../modules/growth/evidence.service.js';
import { createGrowthEvidenceRouter } from '../modules/growth/growth-evidence.routes.js';
import { createPersonalGrowthService } from '../modules/growth/personal-growth.service.js';
import { createSkillCheckService } from '../modules/growth/skill-check.service.js';
import { createPersonalGrowthRouter } from '../modules/growth/personal-growth.routes.js';
import { createMarketSourceRouter } from '../modules/market/market-source.routes.js';
import { createMarketSourceRepository } from '../modules/market/source-governance.repository.js';
import { createMarketSourceGovernanceService } from '../modules/market/source-governance.service.js';
import { createMarketImportBatchRepository } from '../modules/market/import-batch.repository.js';
import { createMarketImportBatchService } from '../modules/market/import-batch.service.js';
import { createMarketImportBatchRouter } from '../modules/market/market-import-batch.routes.js';
import { createWatchlistsRouter } from '../modules/market/watchlists.routes.js';
import { createWatchlistsRepository } from '../modules/market/watchlists.repository.js';
import { createWatchlistsService } from '../modules/market/watchlists.service.js';
import { createTaxonomyProposalsRouter, createTaxonomyRouter } from '../modules/market/taxonomy.routes.js';
import { createTaxonomyRepository } from '../modules/market/taxonomy.repository.js';
import { createTaxonomyService } from '../modules/market/taxonomy.service.js';
import { createPublicMarketRouter } from '../modules/market/public-market.routes.js';
import { createPublicMarketRepository } from '../modules/market/public-market.repository.js';
import { createPublicMarketService } from '../modules/market/public-market.service.js';
import { AiAdapterErrorCodes, sanitizeTelemetryIdentifier } from '../modules/ai-governance-gateway/ai-adapter-errors.js';
import { createAiInvocationRepository } from '../modules/ai-governance-gateway/ai-invocation.repository.js';
import { createAiUc01Gateway, createDisabledAiUc01Adapter } from '../modules/ai-governance-gateway/ai-uc01-gateway.js';
import { createAiUc02Gateway, createDisabledAiUc02Adapter, createMockDeterministicAiUc02Adapter } from '../modules/ai-governance-gateway/ai-uc02-gateway.js';
import { createLocalOllamaClient, DEFAULT_OLLAMA_MIN_FREE_RAM_BYTES, DEFAULT_OLLAMA_MIN_FREE_RAM_WHEN_LOADED_BYTES } from '../modules/ai-governance-gateway/local-ollama-client.js';
import { createLocalOllamaAiUc01Adapter } from '../modules/ai-governance-gateway/ollama-uc01-adapter.js';
import { createGroundedDeterministicAiUc01Adapter } from '../modules/ai-governance-gateway/uc01-deterministic-fixtures.js';
import { createNotificationRouter } from '../modules/notifications/notification.routes.js';
import { createNotificationService } from '../modules/notifications/notification.service.js';
import { createOnboardingRepository } from '../modules/onboarding/onboarding.repository.js';
import { createOnboardingService } from '../modules/onboarding/onboarding.service.js';
import {
  createOnboardingContextualDismissalRouter,
  createOnboardingRouter,
} from '../modules/onboarding/onboarding.routes.js';

function resolveServerMailer({ config, logger, mailer }) {
  if (mailer) return mailer;
  if (config.MAIL_TRANSPORT_MODE === 'disabled') {
    return createDisabledMailer();
  }
  if (config.MAIL_TRANSPORT_MODE === 'console_mock') {
    if (!['development', 'test'].includes(config.APP_ENV)) {
      throw new Error('console_mock mailer is forbidden outside development/test');
    }
    return createInMemoryTestMailer({ logger });
  }
  if (config.MAIL_TRANSPORT_MODE === 'file_sink') {
    return createFileSinkMailer({ config, logger });
  }
  if (config.MAIL_TRANSPORT_MODE === 'mailpit') {
    return createMailpitMailer({ config, logger });
  }
  // The queue retries with waits between attempts, so one call makes one attempt.
  return createSmtpMailer({ config, logger, attempts: 1 });
}

/**
 * Compose the identity and organization HTTP runtime over one DbGateway/JWT/coordinator.
 * Platform Admin and account-closure routes are opt-in and require separately approved limiters.
 * DbGateway is lazy: composition does not create a pool or open a MySQL connection.
 */
export function createAppRuntime({ config, logger, mailer = null, now = () => new Date(), accountClosureParticipants = [] } = {}) {
  if (!config) throw new Error('createAppRuntime requires validated config');
  if (!['development', 'test'].includes(config.APP_ENV) || config.TRUST_PROXY !== false) {
    throw new Error('direct-assignment limit in-memory Direct Assignment is approved only for Development/Academic-Demo with TRUST_PROXY=false');
  }

  const resolvedMailer = resolveServerMailer({ config, logger, mailer });
  const dbGateway = createDbGateway({ config, logger });
  const auditWriter = createAuditWriter();
  const authRepository = createAuthRepository({ dbGateway, auditWriter, logger });
  // Real mail servers are used through the queue; the in-process test mailers answer at once.
  const usesQueue = !mailer && ['smtp', 'mailpit'].includes(config.MAIL_TRANSPORT_MODE);
  const mailOutbox = usesQueue ? createMailOutboxRepository({ dbGateway, auditWriter }) : null;
  const mailDispatcher = usesQueue
    ? createMailDispatcher({ outbox: mailOutbox, authRepository, mailer: resolvedMailer, logger, now })
    : null;
  const jwtService = createJwtService({
    issuer: config.JWT_ISSUER,
    audience: config.JWT_AUDIENCE,
    ttlSeconds: config.ACCESS_JWT_TTL_SECONDS,
    clockToleranceSeconds: config.JWT_CLOCK_TOLERANCE_SECONDS,
    currentKeyId: config.JWT_KEY_ID,
    currentSigningKeyBase64Url: config.JWT_SIGNING_SECRET,
    previousKeyId: config.JWT_PREVIOUS_KEY_ID,
    previousSigningKeyBase64Url: config.JWT_PREVIOUS_SIGNING_SECRET,
    previousKeyValidUntilEpochMs: config.JWT_PREVIOUS_KEY_VALID_UNTIL_MS,
    previousKeyValidUntilUtc: config.JWT_PREVIOUS_KEY_VALID_UNTIL,
    now,
  });
  const authenticateMiddleware = createAuthenticateMiddleware({ jwtService, authRepository, now });
  const rateLimiters = createAuthRateLimiters({ now });
  const rl4RateLimiters = createRl4RateLimiters({ now });
  const aiRateLimiters = createAiRateLimiters({ now });
  const authService = createAuthService({
    config,
    authRepository,
    jwtService,
    mailer: resolvedMailer,
    outbox: mailOutbox,
    dispatcher: mailDispatcher,
    logger,
    now,
  });
  const authRouter = createAuthRouter({
    config,
    authService,
    authenticateMiddleware,
    rateLimiters,
    now,
  });
  const meContextsRouter = createMeContextsRouter({
    authService,
    authenticateMiddleware,
    rateLimiters,
    now,
  });
  const communityClosureParticipant = createCommunityClosureParticipant({ auditWriter });
  const callerClosureParticipants = Array.isArray(accountClosureParticipants) ? accountClosureParticipants : [];
  const hasCommunityClosureParticipant = callerClosureParticipants.some(
    (participant) => participant?.name?.trim() === COMMUNITY_CLOSURE_PARTICIPANT_NAME,
  );
  const composedAccountClosureParticipants = hasCommunityClosureParticipant
    ? [...callerClosureParticipants, createMembershipClosureParticipant()]
    : [communityClosureParticipant, ...callerClosureParticipants, createMembershipClosureParticipant()];
  const coordinator = createAuthzTransactionCoordinator({
    dbGateway,
    auditWriter,
    policyEvaluator: evaluateAuthorization,
    logger,
    accountClosureParticipants: composedAccountClosureParticipants,
  });
  const livePlatformAdminActorLimiter = createLivePlatformAdminActorLimiter({
    coordinator,
    actorLimiter: rateLimiters.platformAdminActorLimiter,
  });
  const orgAssignmentService = createOrgAssignmentService({ dbGateway, coordinator, auditWriter });
  const accountLifecycleService = createAccountLifecycleService({ coordinator });
  const evidenceService = createEvidenceService({ dbGateway });
  const personalGrowthService = createPersonalGrowthService({
    dbGateway,
    coordinator,
    auditWriter,
    aiUc03Enabled: config.AI_UC_03_ENABLED === true,
    now,
  });
  const skillCheckService = createSkillCheckService({ dbGateway, now });
  const growthEvidenceRouter = createGrowthEvidenceRouter({ evidenceService, authenticateMiddleware, rateLimiters, now });
  const personalGrowthRouter = createPersonalGrowthRouter({
    service: personalGrowthService,
    skillCheckService,
    authenticateMiddleware,
    rateLimiters,
    now,
  });
  const marketSourceRepository = createMarketSourceRepository({ dbGateway, logger });
  const marketSourceService = createMarketSourceGovernanceService({ repository: marketSourceRepository, auditWriter });
  const marketSourceRouter = createMarketSourceRouter({ service: marketSourceService, authenticateMiddleware, now });
  const marketImportBatchRepository = createMarketImportBatchRepository({ dbGateway, logger });
  const marketImportBatchService = createMarketImportBatchService({ repository: marketImportBatchRepository, auditWriter });
  const marketImportBatchRouter = createMarketImportBatchRouter({ service: marketImportBatchService, authenticateMiddleware, now });
  const watchlistsRepository = createWatchlistsRepository({ dbGateway });
  const watchlistsService = createWatchlistsService({ repository: watchlistsRepository });
  const watchlistsRouter = createWatchlistsRouter({ service: watchlistsService, authenticateMiddleware, now });
  const taxonomyRepository = createTaxonomyRepository({ dbGateway, logger });
  const localOllamaClient = config.AI_PROVIDER_MODE === 'local_ollama'
    ? createLocalOllamaClient({
      baseUrl: config.AI_LOCAL_BASE_URL,
      defaultModel: config.AI_LOCAL_MODEL,
      timeoutMs: config.AI_LOCAL_TIMEOUT_MS,
      maxConcurrent: config.AI_MAX_CONCURRENCY,
      maxWaiting: config.AI_QUEUE_MAX_WAITING,
      maxResponseBytes: config.AI_LOCAL_MAX_RESPONSE_BYTES,
      minFreeRamBytes: DEFAULT_OLLAMA_MIN_FREE_RAM_BYTES,
      minFreeRamBytesWhenLoaded: DEFAULT_OLLAMA_MIN_FREE_RAM_WHEN_LOADED_BYTES,
    })
    : null;
  const groundedUc01Fallback = createGroundedDeterministicAiUc01Adapter();
  const deterministicUc02Fallback = createMockDeterministicAiUc02Adapter();
  let uc01Adapter;
  let uc01Fallback = null;
  let uc02Adapter;
  let uc02Fallback = null;
  if (config.AI_PROVIDER_MODE === 'local_ollama') {
    uc01Adapter = createLocalOllamaAiUc01Adapter({ client: localOllamaClient, model: config.AI_LOCAL_MODEL });
    uc01Fallback = groundedUc01Fallback;
    // report-interpretation AI uses deterministic backend analysis in V1
    // rather than invoking Gemma 1B (failed semantic position-bias tests).
    uc02Adapter = deterministicUc02Fallback;
    uc02Fallback = null;
  } else if (config.AI_PROVIDER_MODE === 'disabled') {
    uc01Adapter = createDisabledAiUc01Adapter({ reasonCode: AiAdapterErrorCodes.AI_DISABLED });
    uc02Adapter = createDisabledAiUc02Adapter({ reasonCode: AiAdapterErrorCodes.AI_DISABLED });
  } else if (config.AI_PROVIDER_MODE === 'live_api') {
    uc01Adapter = createDisabledAiUc01Adapter({ reasonCode: AiAdapterErrorCodes.LIVE_API_NOT_AUTHORIZED, modelName: 'live_api_blocked' });
    uc02Adapter = createDisabledAiUc02Adapter({ reasonCode: AiAdapterErrorCodes.LIVE_API_NOT_AUTHORIZED, modelName: 'live_api_blocked' });
  } else {
    uc01Adapter = groundedUc01Fallback;
    uc02Adapter = deterministicUc02Fallback;
  }
  const aiInvocationRepository = createAiInvocationRepository({ dbGateway });
  const ALLOWED_AI_LOG_STATUSES = new Set(['success', 'fallback_deterministic', 'timeout', 'validation_failed', 'budget_blocked', 'error']);
  const recordAiInvocation = (useCaseId, defaultProvider, defaultModel) => async (entry, telemetry = null) => {
    const safeStatus = ALLOWED_AI_LOG_STATUSES.has(entry?.status) ? entry.status : 'error';
    const providerName = sanitizeTelemetryIdentifier(telemetry?.providerName ?? entry?.providerMode ?? defaultProvider, defaultProvider, 64);
    const modelName = sanitizeTelemetryIdentifier(telemetry?.modelName ?? defaultModel, defaultModel, 100);
    const latencyMs = Number.isInteger(entry?.latencyMs) && entry.latencyMs >= 0 ? entry.latencyMs : 0;
    const promptTokens = Number.isInteger(telemetry?.promptTokens) && telemetry.promptTokens >= 0 ? telemetry.promptTokens : null;
    const completionTokens = Number.isInteger(telemetry?.completionTokens) && telemetry.completionTokens >= 0 ? telemetry.completionTokens : null;
    return aiInvocationRepository.insertLog({
      requestId: entry.requestId,
      useCaseId,
      actorUserId: entry.actorUserId ?? null,
      providerName,
      modelName,
      status: safeStatus,
      latencyMs,
      promptTokens,
      completionTokens,
    });
  };
  const aiUc01Gateway = createAiUc01Gateway({
    authorizePlatformAdmin: (actorUserId) => taxonomyRepository.withPlatformAdmin(actorUserId, async () => true),
    loadCanonicalCatalog: () => taxonomyRepository.withRead(async (tx) => {
      const catalog = await taxonomyRepository.list(tx, false);
      const roles = catalog.roles.map((role) => ({
        id: Number(role.id), code: role.code, name: role.name, kind: 'ROLE', itDomain: role.domainTrack,
      }));
      const skills = catalog.skills.map((skill) => ({
        id: Number(skill.id),
        code: skill.code,
        name: skill.name,
        kind: 'SKILL',
        itDomain: 'skill',
        aliases: catalog.aliases.filter((alias) => alias.canonicalSkillId === skill.id).map((alias) => alias.alias),
      }));
      return [...roles, ...skills].filter((entry) => Number.isSafeInteger(entry.id) && entry.id > 0);
    }),
    adapter: uc01Adapter,
    fallbackAdapter: uc01Fallback,
    invocationLogger: {
      record: recordAiInvocation('AI-UC-01', uc01Adapter.providerName ?? config.AI_PROVIDER_MODE, uc01Adapter.modelName ?? 'taxonomy-suggest-v1'),
    },
  });
  const taxonomyService = createTaxonomyService({ repository: taxonomyRepository, auditWriter, aiUc01Gateway });
  const taxonomyRouter = createTaxonomyRouter({ service: taxonomyService, authenticateMiddleware, now });
  const taxonomyProposalsRouter = createTaxonomyProposalsRouter({
    service: taxonomyService,
    authenticateMiddleware,
    aiSuggestActorLimiter: aiRateLimiters.aiTaxonomySuggestActorLimiter,
    now,
  });
  const publicMarketRepository = createPublicMarketRepository({ dbGateway });
  const aiUc02Gateway = createAiUc02Gateway({
    adapter: uc02Adapter,
    fallbackAdapter: uc02Fallback,
    invocationLogger: {
      record: recordAiInvocation('AI-UC-02', uc02Adapter.providerName ?? config.AI_PROVIDER_MODE, uc02Adapter.modelName ?? 'market-summary-v1'),
    },
  });
  const publicMarketService = createPublicMarketService({ repository: publicMarketRepository, aiUc02Gateway });
  const publicMarketRouter = createPublicMarketRouter({
    service: publicMarketService,
    now,
  });
  const router = createOrgAssignmentRouter({
    orgAssignmentService,
    authenticateMiddleware,
    rateLimiters,
    jsonBodyLimit: config.JSON_BODY_LIMIT_BYTES,
    now,
  });
  const platformAdminRouter = createPlatformAdminRouter({
      platformModeratorService: createPlatformModeratorService({ coordinator }),
      platformOrganizationService: createPlatformOrganizationService({ coordinator, auditWriter }),
      platformGovernanceService: createPlatformGovernanceService({ coordinator }),
      platformAdminReadService: createPlatformAdminReadService({ coordinator }),
      accountLifecycleService,
      authenticateMiddleware,
      platformAdminIpLimiter: rateLimiters.platformAdminIpLimiter,
      platformAdminActorLimiter: livePlatformAdminActorLimiter,
      jsonBodyLimit: config.JSON_BODY_LIMIT_BYTES,
      now,
    });
  const orgAuditViewerRouter = createAuditViewerRouter({
    auditQueryService: createAuditQueryService({ coordinator }),
    authenticateMiddleware,
    scope: 'organization',
    now,
  });
  const platformAuditViewerRouter = createAuditViewerRouter({
    auditQueryService: createAuditQueryService({ coordinator }),
    authenticateMiddleware,
    scope: 'platform',
    now,
  });
  const accountOwnerRouter = createAccountOwnerRouter({
      accountLifecycleService,
      authService,
      authenticateMiddleware,
      accountClosureActorLimiter: rateLimiters.accountClosureActorLimiter,
      passwordChangeActorLimiter: rateLimiters.passwordChangeActorLimiter,
      allowedOrigins: config.CORS_ALLOWED_ORIGINS,
      cookieSecure: config.COOKIE_SECURE,
      jsonBodyLimit: config.JSON_BODY_LIMIT_BYTES,
      now,
    });
  const communityService = createCommunityService({ dbGateway, coordinator, auditWriter });
  const communityRouter = createCommunityRouter({ communityService, authenticateMiddleware, now });
  const platformModerationRouter = createPlatformModerationRouter({ communityService, authenticateMiddleware, now });
  const learningPulseService = createLearningPulseService({
    coordinator,
    repository: createLearningPulseRepository(),
  });
  const learningPulseRouter = createLearningPulseRouter({
    learningPulseService,
    authenticateMiddleware,
    jsonBodyLimit: config.JSON_BODY_LIMIT_BYTES,
    now,
  });
  const recipientLookupRouter = createRecipientLookupRouter({
    recipientService: createRecipientLookupService({ coordinator }),
    authenticateMiddleware,
    rateLimiters,
    now,
  });
  const senderRef = createSenderRefFactory(config.SUPPORT_SENDER_REF_KEY);
  const feedbackSubmissionService = createOrgFeedbackSubmissionService({ coordinator, senderRef });
  const orgFeedbackRouter = createOrgFeedbackRouter({
    feedbackService: feedbackSubmissionService,
    authenticateMiddleware,
    jsonBodyLimit: config.JSON_BODY_LIMIT_BYTES,
    now,
  });
  const supportCasesRouter = createSupportCasesRouter({
    handlerService: createSupportCaseService({ coordinator, senderRef }),
    senderService: createSenderFeedbackCaseService({ coordinator, senderRef }),
    authenticateMiddleware,
    jsonBodyLimit: config.JSON_BODY_LIMIT_BYTES,
    now,
  });
  const notificationRouter = createNotificationRouter({
    notificationService: createNotificationService({ dbGateway, senderRef }),
    authenticateMiddleware,
    jsonBodyLimit: config.JSON_BODY_LIMIT_BYTES,
    now,
  });
  // Requires migration 016 and db/provision/04_support_identity_boundary.sql; fails closed without them.
  const exceptionalAccessService = createExceptionalAccessService({
    coordinator,
    identityGate: createMysqlIdentityGate({ dbGateway }),
    dbGateway,
    auditWriter,
    logger,
  });
  const exceptionalAccessRouter = createExceptionalAccessRouter({
    exceptionalAccessService,
    authenticateMiddleware,
    jsonBodyLimit: config.JSON_BODY_LIMIT_BYTES,
    now,
  });
  const learningSupportAggregatePort = createLearningSupportAggregatePort({ AppError });
  const educationAnalyticsService = createEducationAnalyticsService({
    dbGateway,
    auditWriter,
    learningSupportAggregatePort,
    queryLedger: createQueryLedger({ secret: config.SUPPORT_SENDER_REF_KEY ?? config.JWT_SIGNING_SECRET, AppError }),
    now,
    AppError,
  });
  const improvementProposalsService = createImprovementProposalsService({
    dbGateway,
    auditWriter,
    AppError,
  });
  const yswdService = createYswdService({
    dbGateway,
    auditWriter,
    AppError,
  });
  const hierarchyService = createEducationHierarchyService({
    dbGateway,
    auditWriter,
    AppError,
  });
  const educationRouter = createEducationRouter({
    analyticsService: educationAnalyticsService,
    proposalsService: improvementProposalsService,
    yswdService,
    hierarchyService,
    authenticateMiddleware,
    rateLimiter: null,
    rl4IpLimiter: rl4RateLimiters.rl4Ip,
    rl4UserLimiter: rl4RateLimiters.rl4User,
    now,
  });
  const onboardingRepository = createOnboardingRepository();
  const onboardingService = createOnboardingService({ dbGateway, repository: onboardingRepository });
  const onboardingRouter = createOnboardingRouter({ onboardingService, authenticateMiddleware, jsonBodyLimit: config.JSON_BODY_LIMIT_BYTES, now });
  const contextualDismissalRouter = createOnboardingContextualDismissalRouter({ contextualDismissalService: onboardingService, authenticateMiddleware, jsonBodyLimit: config.JSON_BODY_LIMIT_BYTES, now });

  let closePromise = null;
  return Object.freeze({
    registerPreBodyMiddleware(app) {
      app.use(
        '/api/v1/orgs/:orgId/members',
        createOrgAssignmentIpPreParserMiddleware({ rateLimiters }),
      );
      app.post(
        '/api/v1/admin/market/taxonomy/proposals/ai-suggest',
        aiRateLimiters.aiTaxonomySuggestIpLimiter,
      );
      app.post(
        '/api/v1/market/reports/:reportId/interpret',
        aiRateLimiters.aiMarketInterpretIpLimiter,
      );
      app.use('/api/v1/admin', createPlatformAdminIpPreParserMiddleware({ platformAdminIpLimiter: rateLimiters.platformAdminIpLimiter }));
      app.use('/api/v1/users', createAccountOwnerIpPreParserMiddleware({
        accountClosureIpLimiter: rateLimiters.accountClosureIpLimiter,
        passwordChangeIpLimiter: rateLimiters.passwordChangeIpLimiter,
      }));
    },
    registerRoutes(app) {
      app.use('/api/v1/auth', authRouter);
      app.use('/api/v1/me/notifications', notificationRouter);
      app.use('/api/v1/me', meContextsRouter);
      app.use('/api/v1/orgs', router);
      app.use('/api/v1/admin/market/data-sources', marketSourceRouter);
      app.use('/api/v1/admin/market/import-batches', marketImportBatchRouter);
      app.use('/api/v1/admin/market/taxonomy/proposals', taxonomyProposalsRouter);
      app.use('/api/v1/me/market/watchlists', watchlistsRouter);
      app.use('/api/v1/market/taxonomy', taxonomyRouter);
      app.use('/api/v1/market', publicMarketRouter);
      app.use('/api/v1/admin', platformAdminRouter);
      app.use('/api/v1/admin', platformModerationRouter);
      app.use('/api/v1/admin', exceptionalAccessRouter);
      app.use('/api/v1/users', accountOwnerRouter);
      app.use('/api/v1/platform-admin', platformAuditViewerRouter);
      app.use('/api/v1/orgs', orgAuditViewerRouter);
      app.use('/api/v1/community', communityRouter);
      app.use('/api/v1/orgs', orgFeedbackRouter);
      app.use('/api/v1/orgs', recipientLookupRouter);
      app.use('/api/v1/orgs', educationRouter);
      app.use('/api/v1/growth', growthEvidenceRouter);
      app.use('/api/v1/onboarding', onboardingRouter);
      app.use('/api/v1/onboarding', contextualDismissalRouter);
      app.use('/api/v1', learningPulseRouter);
      app.use('/api/v1', supportCasesRouter);
      app.use('/api/v1', personalGrowthRouter);
    },
    getAiReadiness: () => {
      if (localOllamaClient) {
        return localOllamaClient.checkReadiness({ model: config.AI_LOCAL_MODEL });
      }
      if (config.AI_PROVIDER_MODE === 'disabled') {
        return Promise.resolve(Object.freeze({ state: 'unavailable', model: 'disabled' }));
      }
      if (config.AI_PROVIDER_MODE === 'live_api') {
        return Promise.resolve(Object.freeze({ state: 'unavailable', model: 'live_api_blocked' }));
      }
      return Promise.resolve(Object.freeze({ state: 'available', model: config.AI_PROVIDER_MODE }));
    },
    /** Starts sending queued email; refuses to start when the queue table is missing. */
    checkDatabase: () => dbGateway.withConnection((conn) => conn.query('SELECT 1')),
    async startMailDispatch() {
      if (!mailDispatcher) return;
      await mailOutbox.assertReady();
      mailDispatcher.start();
    },
    close() {
      if (!closePromise) {
        closePromise = (async () => {
          await mailDispatcher?.stop();
          localOllamaClient?.close();
          await rateLimiters.shutdown();
          await rl4RateLimiters.shutdown();
          await aiRateLimiters.shutdown();
          await dbGateway.close();
        })();
      }
      return closePromise;
    },
  });
}
