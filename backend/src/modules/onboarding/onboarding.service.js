import { AppError } from '../../shared/errors/app-error.js';
import { normalizeTokenVersionDecimal } from '../identity/jwt.service.js';
import { evaluateAuthorization } from '../trust-governance/permission-policy.js';
import {
  createOnboardingCatalogPort,
  invalidOnboardingRequest,
  ONBOARDING_MAJOR_VERSION,
  ONBOARDING_PROGRAM_KEY,
  ONBOARDING_PROGRAM_VERSION,
} from './onboarding.catalog.js';
import { createOnboardingRepository } from './onboarding.repository.js';
import { parseOnboardingProgressBody } from './onboarding.schemas.js';
import { parseContextualDismissalBody } from './contextual-dismissal.schemas.js';

const ORG_ROLE_PRIORITY = Object.freeze(['org_admin', 'instructor', 'mentor', 'employer', 'learner']);

function scopedContextKey({ organizationId, contextKey }) {
  const scoped = organizationId === null ? `personal:${contextKey}` : `org:${organizationId}:${contextKey}`;
  if (scoped.length > 100) throw invalidOnboardingRequest('Khóa ngữ cảnh hướng dẫn vượt quá giới hạn.');
  return scoped;
}

export function buildOnboardingProgramKey({ contextType = 'personal', organizationId = null, groupId = null, effectiveRole = null } = {}) {
  if (contextType === 'organization' && organizationId !== null && effectiveRole) {
    return `${ONBOARDING_PROGRAM_KEY}:org:${organizationId}:${effectiveRole}`;
  }
  if (contextType === 'platform' && effectiveRole) {
    return `${ONBOARDING_PROGRAM_KEY}:platform:${effectiveRole}`;
  }
  if (contextType === 'group' && groupId !== null) {
    return `${ONBOARDING_PROGRAM_KEY}:group:${groupId}:group_moderator`;
  }
  return ONBOARDING_PROGRAM_KEY;
}

function selectPrimaryOrgRole(orgRoleCodes, requestedRole = null) {
  const activeSet = new Set(orgRoleCodes);
  if (requestedRole) {
    if (!activeSet.has(requestedRole)) return null;
    return requestedRole;
  }
  for (const candidate of ORG_ROLE_PRIORITY) {
    if (activeSet.has(candidate)) return candidate;
  }
  return null;
}

function selectPrimaryPlatformRole(platformRoleCodes, requestedRole = null) {
  const activeSet = new Set(platformRoleCodes);
  if (requestedRole) {
    if (!activeSet.has(requestedRole)) return null;
    return requestedRole;
  }
  if (activeSet.has('platform_admin')) return 'platform_admin';
  if (activeSet.has('platform_moderator')) return 'platform_moderator';
  return null;
}

async function loadContext(repository, tx, authContext, { contextType = 'personal', organizationPublicId = null, groupPublicId = null, requestedRole = null } = {}) {
  const userRow = await repository.findUserById(tx, authContext.userId);
  if (!userRow) {
    return {
      user: null,
      orgScope: organizationPublicId
        ? { requestedOrgId: null, organization: null, membership: null, organizationPublicId }
        : null,
      contextType,
      contextId: null,
      groupPublicId,
      roles: [],
      effectiveRole: null,
    };
  }
  const platformRoles = await repository.findActivePlatformRoles(tx, authContext.userId);
  const user = {
    id: userRow.id,
    status: userRow.status,
    tokenVersion: normalizeTokenVersionDecimal(userRow.token_version),
    platformRoles,
  };

  if (contextType === 'group' && groupPublicId) {
    const group = await repository.findGroupByPublicId(tx, groupPublicId);
    if (!group || group.status !== 'active') {
      throw new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Nhóm cộng đồng không tồn tại hoặc không còn hoạt động.' });
    }
    const membership = await repository.findGroupMembership(tx, group.id, authContext.userId);
    if (!membership || membership.status !== 'active' || !['group_owner', 'group_moderator'].includes(membership.role_code)) {
      throw new AppError({ statusCode: 403, code: 'FORBIDDEN', message: 'Bạn không có quyền điều phối nhóm này.' });
    }
    return {
      user,
      orgScope: null,
      contextType: 'group',
      contextId: group.id,
      groupPublicId,
      roles: ['group_moderator'],
      effectiveRole: 'group_moderator',
    };
  }

  if (contextType === 'platform') {
    const effectivePlatformRole = selectPrimaryPlatformRole(platformRoles, requestedRole);
    if (!effectivePlatformRole) {
      throw new AppError({ statusCode: 403, code: 'FORBIDDEN', message: 'Bạn không có quyền truy cập khu vực quản trị nền tảng.' });
    }
    return {
      user,
      orgScope: null,
      contextType: 'platform',
      contextId: null,
      groupPublicId: null,
      roles: [effectivePlatformRole],
      effectiveRole: effectivePlatformRole,
    };
  }

  if (contextType === 'personal' || !organizationPublicId) {
    return {
      user,
      orgScope: null,
      contextType: 'personal',
      contextId: null,
      groupPublicId: null,
      roles: ['learner'],
      effectiveRole: 'learner',
    };
  }

  const organization = await repository.findOrganizationByPublicId(tx, organizationPublicId);
  if (!organization) {
    return {
      user,
      orgScope: { requestedOrgId: null, organization: null, membership: null, organizationPublicId },
      contextType: 'organization',
      contextId: null,
      groupPublicId: null,
      roles: [],
      effectiveRole: null,
    };
  }
  const membership = await repository.findOrgMembership(tx, organization.id, authContext.userId);
  const orgRoleCodes = membership ? await repository.findActiveOrgRoles(tx, membership.id) : [];
  const primaryOrgRole = selectPrimaryOrgRole(orgRoleCodes, requestedRole);
  if (requestedRole && !primaryOrgRole) {
    throw new AppError({ statusCode: 403, code: 'FORBIDDEN', message: 'Bạn không có vai trò được yêu cầu trong tổ chức này.' });
  }
  return {
    user,
    orgScope: {
      requestedOrgId: organization.id,
      organization: { id: organization.id, status: organization.status },
      membership: membership
        ? {
            organizationId: membership.organization_id,
            userId: membership.user_id,
            status: membership.status,
            permissionVersion: normalizeTokenVersionDecimal(membership.permission_version),
            roles: orgRoleCodes,
          }
        : null,
      organizationPublicId,
    },
    contextType: 'organization',
    contextId: organization.id,
    groupPublicId: null,
    roles: primaryOrgRole ? [primaryOrgRole] : [],
    effectiveRole: primaryOrgRole,
  };
}

function authorize(context, authContext, isMutation) {
  evaluateAuthorization({
    user: context.user,
    expectedTokenVersion: authContext.tokenVersion,
    orgScope: context.orgScope,
    isMutation,
  });
}

/** A tour step about an organization page has nowhere to go outside an organization, so it is not offered there. */
function offeredSteps(catalog, context) {
  return catalog.listForRoles(context.roles)
    .filter((step) => step.kind !== 'tour' || context.orgScope || !step.routePath?.includes(':orgId'));
}

export function shouldShowMajorUpdatePrompt() {
  return false;
}

export function computeOnboardingLifecycle({
  progress = null,
  tourSteps = [],
  stepMap = new Map(),
  currentVersion = ONBOARDING_PROGRAM_VERSION,
  currentMajor = ONBOARDING_MAJOR_VERSION,
} = {}) {
  const totalTourSteps = tourSteps.length;
  let completedTourSteps = 0;
  let skippedTourSteps = 0;
  let firstIncompleteStepKey = null;
  const completedSectionsSet = new Set();
  const incompleteSectionsSet = new Set();

  for (const step of tourSteps) {
    const status = stepMap.get(`${currentVersion}:${step.key}`) ?? null;
    if (status === 'completed') {
      completedTourSteps += 1;
      if (step.section) completedSectionsSet.add(step.section);
    } else if (status === 'skipped') {
      skippedTourSteps += 1;
      if (step.section) completedSectionsSet.add(step.section);
    } else {
      if (firstIncompleteStepKey === null) firstIncompleteStepKey = step.key;
      if (step.section) incompleteSectionsSet.add(step.section);
    }
  }

  const completedSections = [...completedSectionsSet].filter((s) => !incompleteSectionsSet.has(s));
  const doneCount = completedTourSteps + skippedTourSteps;
  const percentComplete = totalTourSteps > 0 ? Math.round((doneCount / totalTourSteps) * 100) : 100;

  const latestCompletedVersion = progress?.latestCompletedVersion ?? null;
  const dismissedMajorVersion = progress?.dismissedMajorVersion === null || progress?.dismissedMajorVersion === undefined
    ? null
    : Number(progress.dismissedMajorVersion);

  const showMajorUpdatePrompt = false;

  if (!progress) {
    return Object.freeze({
      cohort: 'EXISTING',
      onboardingStatus: 'NOT_APPLICABLE',
      showWelcome: false,
      showMajorUpdatePrompt,
      shouldAutoStart: false,
      resumeStepKey: null,
      totalTourSteps,
      completedTourSteps,
      skippedTourSteps,
      percentComplete: 0,
      completedSections: Object.freeze([]),
      dismissedMajorVersion: null,
    });
  }

  const hasPriorCompletion = typeof latestCompletedVersion === 'string' && latestCompletedVersion.trim() !== '';
  const isDismissed = dismissedMajorVersion !== null && dismissedMajorVersion >= currentMajor;
  const isAllStepsDone = totalTourSteps > 0 && doneCount === totalTourSteps;

  if (hasPriorCompletion || isDismissed || isAllStepsDone) {
    return Object.freeze({
      cohort: hasPriorCompletion && latestCompletedVersion !== currentVersion ? 'EXISTING' : 'ENROLLED',
      onboardingStatus: 'COMPLETED',
      showWelcome: false,
      showMajorUpdatePrompt,
      shouldAutoStart: false,
      resumeStepKey: null,
      totalTourSteps,
      completedTourSteps,
      skippedTourSteps,
      percentComplete: hasPriorCompletion || isDismissed ? 100 : percentComplete,
      completedSections: Object.freeze(completedSections),
      dismissedMajorVersion,
    });
  }

  if (doneCount === 0) {
    return Object.freeze({
      cohort: 'NEW',
      onboardingStatus: 'PENDING',
      showWelcome: true,
      showMajorUpdatePrompt,
      shouldAutoStart: true,
      resumeStepKey: null,
      totalTourSteps,
      completedTourSteps: 0,
      skippedTourSteps: 0,
      percentComplete: 0,
      completedSections: Object.freeze([]),
      dismissedMajorVersion,
    });
  }

  return Object.freeze({
    cohort: 'NEW',
    onboardingStatus: 'IN_PROGRESS',
    showWelcome: true,
    showMajorUpdatePrompt,
    shouldAutoStart: true,
    resumeStepKey: firstIncompleteStepKey,
    totalTourSteps,
    completedTourSteps,
    skippedTourSteps,
    percentComplete,
    completedSections: Object.freeze(completedSections),
    dismissedMajorVersion,
  });
}

function normalizeScopeArgs({ contextType = null, organizationPublicId = null, groupPublicId = null, requestedRole = null } = {}) {
  const resolvedType = contextType || (groupPublicId ? 'group' : (organizationPublicId ? 'organization' : 'personal'));
  return {
    contextType: resolvedType,
    organizationPublicId: resolvedType === 'organization' ? organizationPublicId : null,
    groupPublicId: resolvedType === 'group' ? groupPublicId : null,
    requestedRole,
  };
}

export function createOnboardingService({
  dbGateway,
  repository = createOnboardingRepository(),
  catalog = createOnboardingCatalogPort(),
} = {}) {
  if (typeof dbGateway?.withTransaction !== 'function') {
    throw new Error('Onboarding service requires a transaction-capable DbGateway');
  }
  if (typeof catalog?.listForRoles !== 'function') {
    throw new Error('Onboarding service requires the static catalog port');
  }

  const currentMajor = catalog.majorVersion ?? ONBOARDING_MAJOR_VERSION;

  return Object.freeze({
    async active({ authContext, contextType = null, organizationPublicId = null, groupPublicId = null, requestedRole = null } = {}) {
      if (authContext?.userId === null || authContext?.userId === undefined) {
        throw new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Vui lòng đăng nhập để tiếp tục.' });
      }
      const scope = normalizeScopeArgs({ contextType, organizationPublicId, groupPublicId, requestedRole });
      return dbGateway.withTransaction(async (tx) => {
        const context = await loadContext(repository, tx, authContext, scope);
        authorize(context, authContext, false);
        const programKey = buildOnboardingProgramKey({
          contextType: context.contextType,
          organizationId: context.orgScope?.requestedOrgId ?? null,
          groupId: context.contextType === 'group' ? context.contextId : null,
          effectiveRole: context.effectiveRole,
        });
        const steps = offeredSteps(catalog, context);
        const progress = await repository.findProgress(tx, authContext.userId, programKey);
        const stepRows = progress ? await repository.listStepProgress(tx, progress.id) : [];
        const stepMap = new Map(stepRows.map((row) => [`${row.programVersion}:${row.stepKey}`, row.status]));
        const hintSteps = steps.filter((step) => step.kind === 'hint');
        const dismissalKeys = hintSteps.map((hint) =>
          scopedContextKey({ organizationId: context.orgScope?.requestedOrgId ?? null, contextKey: hint.contextKey }),
        );
        const dismissals = await repository.listContextualDismissals(tx, authContext.userId, dismissalKeys);
        const visibleSteps = steps.map((step) => ({
          ...step,
          ...(step.kind === 'tour' || step.kind === 'checklist'
            ? { progressStatus: stepMap.get(`${catalog.version}:${step.key}`) ?? null }
            : {}),
          ...(step.kind === 'hint'
            ? {
                dismissed: dismissals.includes(
                  scopedContextKey({
                    organizationId: context.orgScope?.requestedOrgId ?? null,
                    contextKey: step.contextKey,
                  }),
                ),
              }
            : {}),
        }));
        const tourSteps = visibleSteps.filter((step) => step.kind === 'tour');
        const lifecycle = computeOnboardingLifecycle({
          progress,
          tourSteps,
          stepMap,
          currentVersion: catalog.version,
          currentMajor,
        });
        const contextualDismissals = hintSteps
          .filter((hint) =>
            dismissals.includes(
              scopedContextKey({
                organizationId: context.orgScope?.requestedOrgId ?? null,
                contextKey: hint.contextKey,
              }),
            ),
          )
          .map((hint) => hint.contextKey);

        const responseContext = context.contextType === 'organization'
          ? { type: 'organization', organizationPublicId: scope.organizationPublicId, role: context.effectiveRole }
          : context.contextType === 'group'
            ? { type: 'group', groupPublicId: scope.groupPublicId, role: context.effectiveRole }
            : context.contextType === 'platform'
              ? { type: 'platform', role: context.effectiveRole }
              : { type: 'personal', role: context.effectiveRole };

        return {
          programKey,
          programVersion: catalog.version,
          cohort: lifecycle.cohort,
          onboardingStatus: lifecycle.onboardingStatus,
          latestCompletedVersion: progress?.latestCompletedVersion ?? null,
          dismissedMajorVersion: lifecycle.dismissedMajorVersion,
          showWelcome: lifecycle.showWelcome,
          showMajorUpdatePrompt: false,
          shouldAutoStart: lifecycle.shouldAutoStart,
          resumeStepKey: lifecycle.resumeStepKey,
          progressSummary: {
            totalTourSteps: lifecycle.totalTourSteps,
            completedTourSteps: lifecycle.completedTourSteps,
            skippedTourSteps: lifecycle.skippedTourSteps,
            percentComplete: lifecycle.percentComplete,
            completedSections: lifecycle.completedSections,
          },
          context: responseContext,
          contextualDismissals,
          filteredSteps: visibleSteps,
        };
      });
    },

    async updateProgress({ authContext, contextType = null, organizationPublicId = null, groupPublicId = null, requestedRole = null, payload } = {}) {
      if (authContext?.userId === null || authContext?.userId === undefined) {
        throw new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Vui lòng đăng nhập để tiếp tục.' });
      }
      const scope = normalizeScopeArgs({ contextType, organizationPublicId, groupPublicId, requestedRole });
      const input = parseOnboardingProgressBody(payload);

      if (input.action === 'replay') {
        const snapshot = await dbGateway.withTransaction(async (tx) => {
          const ctx = await loadContext(repository, tx, authContext, scope);
          authorize(ctx, authContext, false);
          return ctx;
        });
        const programKey = buildOnboardingProgramKey({
          contextType: snapshot.contextType,
          organizationId: snapshot.orgScope?.requestedOrgId ?? null,
          groupId: snapshot.contextType === 'group' ? snapshot.contextId : null,
          effectiveRole: snapshot.effectiveRole,
        });
        return { programKey, programVersion: catalog.version, replay: true };
      }

      return dbGateway.withTransaction(async (tx) => {
        const context = await loadContext(repository, tx, authContext, scope);
        authorize(context, authContext, true);
        const programKey = buildOnboardingProgramKey({
          contextType: context.contextType,
          organizationId: context.orgScope?.requestedOrgId ?? null,
          groupId: context.contextType === 'group' ? context.contextId : null,
          effectiveRole: context.effectiveRole,
        });
        const availableSteps = offeredSteps(catalog, context);
        const step = input.stepKey
          ? availableSteps.find(
              (candidate) => candidate.key === input.stepKey && ['tour', 'checklist', 'welcome'].includes(candidate.kind),
            )
          : null;
        if (input.stepKey && !step) {
          throw invalidOnboardingRequest('Bước hướng dẫn này không khả dụng trong ngữ cảnh hiện tại.');
        }

        const progress = await repository.ensureAndLockProgress(tx, authContext.userId, programKey);
        if (!progress) {
          throw new AppError({ statusCode: 500, code: 'INTERNAL_ERROR', message: 'Chưa thể tải tiến độ hướng dẫn. Vui lòng thử lại.' });
        }

        const tourSteps = availableSteps.filter((entry) => entry.kind === 'tour');
        const tourKeys = tourSteps.map((entry) => entry.key);
        let onboardingStatus =
          typeof progress.latestCompletedVersion === 'string' && progress.latestCompletedVersion.trim() !== ''
            ? 'COMPLETED'
            : 'IN_PROGRESS';

        if (input.action === 'start_tour' || input.action === 'pause_tour') {
          if (onboardingStatus !== 'COMPLETED') {
            const recorded = await repository.listRecordedStepKeys(tx, progress.id, input.programVersion, tourKeys);
            onboardingStatus = recorded.length > 0 ? 'IN_PROGRESS' : 'PENDING';
          }
        } else if (input.action === 'complete_step' || input.action === 'skip_step') {
          const status = input.action === 'complete_step' ? 'completed' : 'skipped';
          await repository.upsertStepStatus(tx, progress.id, input.programVersion, input.stepKey, status);
          if (step.kind === 'tour' && tourKeys.length) {
            const recorded = await repository.listRecordedStepKeys(tx, progress.id, input.programVersion, tourKeys);
            if (recorded.length === tourKeys.length) {
              await repository.markCompletedVersion(tx, progress.id, input.programVersion);
              onboardingStatus = 'COMPLETED';
            } else {
              onboardingStatus = 'IN_PROGRESS';
            }
          }
        } else if (input.action === 'dismiss_major_tour') {
          for (const tourStep of tourSteps) {
            await repository.skipTourStepIfUnset(tx, progress.id, input.programVersion, tourStep.key);
          }
          await repository.markMajorTourDismissed(tx, progress.id, input.programVersion, currentMajor);
          onboardingStatus = 'COMPLETED';
        }

        return {
          programKey,
          programVersion: input.programVersion,
          action: input.action,
          onboardingStatus,
          ...(input.stepKey ? { stepKey: input.stepKey } : {}),
        };
      });
    },

    async dismissContextualHint({ authContext, organizationPublicId = null, payload } = {}) {
      if (authContext?.userId === null || authContext?.userId === undefined) {
        throw new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Vui lòng đăng nhập để tiếp tục.' });
      }
      const { contextKey } = parseContextualDismissalBody(payload);
      return dbGateway.withTransaction(async (tx) => {
        const context = await loadContext(repository, tx, authContext, {
          contextType: organizationPublicId ? 'organization' : 'personal',
          organizationPublicId,
        });
        authorize(context, authContext, true);
        const hint = catalog.listForRoles(context.roles).find((entry) => entry.kind === 'hint' && entry.contextKey === contextKey);
        if (!hint) throw invalidOnboardingRequest('Gợi ý này không khả dụng trong ngữ cảnh hiện tại.');
        const persistedKey = scopedContextKey({ organizationId: context.orgScope?.requestedOrgId ?? null, contextKey });
        await repository.insertContextualDismissalIfMissing(tx, authContext.userId, persistedKey);
        return { contextKey, dismissed: true };
      });
    },
  });
}
