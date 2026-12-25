import { AppError } from '../../http/error-envelope.js';
import { normalizeTokenVersionDecimal } from '../identity/jwt.service.js';
import { evaluateAuthorization } from '../trust-governance/permission-policy.js';
import {
  createOnboardingCatalogPort,
  invalidOnboardingRequest,
  ONBOARDING_MAJOR_VERSION,
  ONBOARDING_PROGRAM_KEY,
  ONBOARDING_PROGRAM_VERSION,
} from './onboarding.catalog.js';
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

async function loadContext(tx, authContext, { contextType = 'personal', organizationPublicId = null, groupPublicId = null, requestedRole = null } = {}) {
  const [users] = await tx.execute(
    'SELECT id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ? LIMIT 1',
    [authContext.userId],
  );
  const userRow = users[0] ?? null;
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
  const [platformRows] = await tx.execute(
    "SELECT role_code FROM platform_role_grants WHERE user_id = ? AND status = 'active' ORDER BY role_code ASC",
    [authContext.userId],
  );
  const platformRoles = platformRows.map((row) => row.role_code);
  const user = {
    id: userRow.id,
    status: userRow.status,
    tokenVersion: normalizeTokenVersionDecimal(userRow.token_version),
    platformRoles,
  };

  // Context 4: Community Group Moderation
  if (contextType === 'group' && groupPublicId) {
    const [groups] = await tx.execute(
      'SELECT id, public_id, status FROM study_groups WHERE public_id = ? LIMIT 1',
      [groupPublicId],
    );
    const group = groups[0] ?? null;
    if (!group || group.status !== 'active') {
      throw new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Nhóm cộng đồng không tồn tại hoặc không còn hoạt động.' });
    }
    const [memberships] = await tx.execute(
      `SELECT role_code, status FROM group_memberships
       WHERE study_group_id = ? AND user_id = ? LIMIT 1`,
      [group.id, authContext.userId],
    );
    const membership = memberships[0] ?? null;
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

  // Context 3: Platform Administration (Platform Admin / Platform Moderator)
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

  // Context 1: Personal Workspace
  if (contextType === 'personal' || !organizationPublicId) {
    // Every registered account has a personal workspace. 'learner' here only picks its guided tour.
    const personalRoles = ['learner'];
    return {
      user,
      orgScope: null,
      contextType: 'personal',
      contextId: null,
      groupPublicId: null,
      roles: personalRoles,
      effectiveRole: 'learner',
    };
  }

  // Context 2: Organization Workspace (strictly scoped to active org role — NO learner union bloat!)
  const [orgs] = await tx.execute(
    'SELECT id, public_id, status FROM organizations WHERE public_id = ? LIMIT 1',
    [organizationPublicId],
  );
  const organization = orgs[0] ?? null;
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
  const [memberships] = await tx.execute(
    `SELECT id, organization_id, user_id, status, CAST(permission_version AS CHAR) AS permission_version
     FROM org_memberships WHERE organization_id = ? AND user_id = ? LIMIT 1`,
    [organization.id, authContext.userId],
  );
  const membership = memberships[0] ?? null;
  const [roleRows] = membership
    ? await tx.execute(
        "SELECT role_code FROM membership_roles WHERE org_membership_id = ? AND status = 'active' ORDER BY role_code ASC",
        [membership.id],
      )
    : [[]];
  const orgRoleCodes = roleRows.map((row) => row.role_code);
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

/**
 * No product update / version announcement may EVER be shown in LearnLoop.
 */
export function shouldShowMajorUpdatePrompt() {
  return false;
}

/**
 * Authoritative cohort & context-aware onboarding lifecycle computation.
 * NEVER infers "new user" solely from a missing DB row.
 */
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

export function createOnboardingService({ dbGateway, catalog = createOnboardingCatalogPort() } = {}) {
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
        const context = await loadContext(tx, authContext, scope);
        authorize(context, authContext, false);
        const programKey = buildOnboardingProgramKey({
          contextType: context.contextType,
          organizationId: context.orgScope?.requestedOrgId ?? null,
          groupId: context.contextType === 'group' ? context.contextId : null,
          effectiveRole: context.effectiveRole,
        });
        const steps = catalog.listForRoles(context.roles);
        const [progressRows] = await tx.execute(
          `SELECT id, latest_completed_version AS latestCompletedVersion,
              dismissed_major_version AS dismissedMajorVersion
           FROM user_onboarding_progress WHERE user_id = ? AND program_key = ? LIMIT 1`,
          [authContext.userId, programKey],
        );
        const progress = progressRows[0] ?? null;
        const stepProgress = progress
          ? await tx.execute(
              `SELECT program_version AS programVersion, step_key AS stepKey, status, completed_at AS completedAt
               FROM user_onboarding_step_progress WHERE user_onboarding_progress_id = ?
               ORDER BY program_version ASC, step_key ASC`,
              [progress.id],
            )
          : [[]];
        const stepMap = new Map(stepProgress[0].map((row) => [`${row.programVersion}:${row.stepKey}`, row.status]));
        const hintSteps = steps.filter((step) => step.kind === 'hint');
        const dismissalKeys = hintSteps.map((hint) =>
          scopedContextKey({ organizationId: context.orgScope?.requestedOrgId ?? null, contextKey: hint.contextKey }),
        );
        let dismissals = [];
        if (dismissalKeys.length) {
          const placeholders = dismissalKeys.map(() => '?').join(', ');
          const [rows] = await tx.execute(
            `SELECT context_key AS contextKey FROM user_contextual_dismissals
             WHERE user_id = ? AND context_key IN (${placeholders})`,
            [authContext.userId, ...dismissalKeys],
          );
          dismissals = rows.map((row) => row.contextKey);
        }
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
        await dbGateway.withTransaction(async (tx) => {
          const snapshot = await loadContext(tx, authContext, scope);
          authorize(snapshot, authContext, false);
          return snapshot;
        });
        return { programKey: ONBOARDING_PROGRAM_KEY, programVersion: catalog.version, replay: true };
      }

      return dbGateway.withTransaction(async (tx) => {
        const context = await loadContext(tx, authContext, scope);
        authorize(context, authContext, true);
        const programKey = buildOnboardingProgramKey({
          contextType: context.contextType,
          organizationId: context.orgScope?.requestedOrgId ?? null,
          groupId: context.contextType === 'group' ? context.contextId : null,
          effectiveRole: context.effectiveRole,
        });
        const availableSteps = catalog.listForRoles(context.roles);
        const step = input.stepKey
          ? availableSteps.find(
              (candidate) => candidate.key === input.stepKey && ['tour', 'checklist', 'welcome'].includes(candidate.kind),
            )
          : null;
        if (input.stepKey && !step) {
          throw invalidOnboardingRequest('Bước hướng dẫn này không khả dụng trong ngữ cảnh hiện tại.');
        }

        await tx.execute(
          `INSERT INTO user_onboarding_progress (user_id, program_key, created_at, updated_at)
           VALUES (?, ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))
           ON DUPLICATE KEY UPDATE updated_at = updated_at`,
          [authContext.userId, programKey],
        );
        const [progressRows] = await tx.execute(
          `SELECT id, latest_completed_version AS latestCompletedVersion,
              dismissed_major_version AS dismissedMajorVersion
           FROM user_onboarding_progress WHERE user_id = ? AND program_key = ? LIMIT 1 FOR UPDATE`,
          [authContext.userId, programKey],
        );
        const progress = progressRows[0];
        if (!progress) {
          throw new AppError({ statusCode: 500, code: 'INTERNAL_ERROR', message: 'Chưa thể tải tiến độ hướng dẫn. Vui lòng thử lại.' });
        }

        const tourSteps = availableSteps.filter((entry) => entry.kind === 'tour');
        let onboardingStatus =
          typeof progress.latestCompletedVersion === 'string' && progress.latestCompletedVersion.trim() !== ''
            ? 'COMPLETED'
            : 'IN_PROGRESS';

        if (input.action === 'start_tour' || input.action === 'pause_tour') {
          if (onboardingStatus !== 'COMPLETED') {
            const keys = tourSteps.map((entry) => entry.key);
            if (keys.length) {
              const placeholders = keys.map(() => '?').join(', ');
              const [recorded] = await tx.execute(
                `SELECT step_key FROM user_onboarding_step_progress
                 WHERE user_onboarding_progress_id = ? AND program_version = ? AND status IN ('completed', 'skipped') AND step_key IN (${placeholders})`,
                [progress.id, input.programVersion, ...keys],
              );
              onboardingStatus = recorded.length > 0 ? 'IN_PROGRESS' : 'PENDING';
            }
          }
        } else if (input.action === 'complete_step' || input.action === 'skip_step') {
          const status = input.action === 'complete_step' ? 'completed' : 'skipped';
          await tx.execute(
            `INSERT INTO user_onboarding_step_progress (user_onboarding_progress_id, program_version, step_key, status, completed_at, created_at, updated_at)
             VALUES (?, ?, ?, ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))
             ON DUPLICATE KEY UPDATE status = VALUES(status), completed_at = UTC_TIMESTAMP(3), updated_at = UTC_TIMESTAMP(3)`,
            [progress.id, input.programVersion, input.stepKey, status],
          );
          if (step.kind === 'tour') {
            const keys = tourSteps.map((entry) => entry.key);
            if (keys.length) {
              const placeholders = keys.map(() => '?').join(', ');
              const [recorded] = await tx.execute(
                `SELECT step_key FROM user_onboarding_step_progress
                 WHERE user_onboarding_progress_id = ? AND program_version = ? AND status IN ('completed', 'skipped') AND step_key IN (${placeholders})`,
                [progress.id, input.programVersion, ...keys],
              );
              if (recorded.length === keys.length) {
                await tx.execute(
                  `UPDATE user_onboarding_progress SET latest_completed_version = ?, updated_at = UTC_TIMESTAMP(3) WHERE id = ?`,
                  [input.programVersion, progress.id],
                );
                onboardingStatus = 'COMPLETED';
              } else {
                onboardingStatus = 'IN_PROGRESS';
              }
            }
          }
        } else if (input.action === 'dismiss_major_tour') {
          for (const tourStep of tourSteps) {
            await tx.execute(
              `INSERT INTO user_onboarding_step_progress (user_onboarding_progress_id, program_version, step_key, status, completed_at, created_at, updated_at)
               VALUES (?, ?, ?, 'skipped', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))
               ON DUPLICATE KEY UPDATE status = IF(status = 'completed', status, 'skipped'), updated_at = UTC_TIMESTAMP(3)`,
              [progress.id, input.programVersion, tourStep.key],
            );
          }
          await tx.execute(
            `UPDATE user_onboarding_progress SET latest_completed_version = ?, dismissed_major_version = GREATEST(COALESCE(dismissed_major_version, 0), ?), updated_at = UTC_TIMESTAMP(3) WHERE id = ?`,
            [input.programVersion, currentMajor, progress.id],
          );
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
        const context = await loadContext(tx, authContext, {
          contextType: organizationPublicId ? 'organization' : 'personal',
          organizationPublicId,
        });
        authorize(context, authContext, true);
        const hint = catalog.listForRoles(context.roles).find((entry) => entry.kind === 'hint' && entry.contextKey === contextKey);
        if (!hint) throw invalidOnboardingRequest('Gợi ý này không khả dụng trong ngữ cảnh hiện tại.');
        const persistedKey = scopedContextKey({ organizationId: context.orgScope?.requestedOrgId ?? null, contextKey });
        await tx.execute(
          `INSERT INTO user_contextual_dismissals (user_id, context_key, dismissed_at, created_at, updated_at)
           VALUES (?, ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))
           ON DUPLICATE KEY UPDATE dismissed_at = dismissed_at`,
          [authContext.userId, persistedKey],
        );
        return { contextKey, dismissed: true };
      });
    },
  });
}
