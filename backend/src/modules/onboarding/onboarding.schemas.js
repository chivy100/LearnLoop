import { z } from 'zod';
import { AppError } from '../../shared/errors/app-error.js';
import { any, text } from '../../shared/request-fields.js';
import { ONBOARDING_PROGRAM_VERSION } from './onboarding.catalog.js';

export const onboardingRequests = Object.freeze({
  progress: z.strictObject({ programVersion: any, action: any, stepKey: text }),
  contextualDismissal: z.strictObject({ contextKey: text }),
});

const SUPPORTED_ACTIONS = new Set([
  'start_tour',
  'pause_tour',
  'complete_step',
  'skip_step',
  'dismiss_major_tour',
  'replay',
]);

const STEP_REQUIRED_ACTIONS = new Set(['complete_step', 'skip_step']);

function invalid(message) {
  return new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message });
}

export function parseOnboardingProgressBody(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw invalid('An onboarding progress object is required');
  }
  const keys = Object.keys(input);
  if (keys.some((key) => !['programVersion', 'action', 'stepKey'].includes(key))) {
    throw invalid('Unsupported onboarding progress field');
  }
  if (input.programVersion !== ONBOARDING_PROGRAM_VERSION) {
    throw new AppError({
      statusCode: 409,
      code: 'ONBOARDING_VERSION_STALE',
      message: 'The onboarding program changed. Refresh the page and try again.',
    });
  }
  if (!SUPPORTED_ACTIONS.has(input.action)) {
    throw invalid('Unsupported onboarding action');
  }
  if (
    STEP_REQUIRED_ACTIONS.has(input.action)
    && (typeof input.stepKey !== 'string' || !/^[a-z][a-z0-9_.-]{0,79}$/u.test(input.stepKey))
  ) {
    throw invalid('A valid stepKey is required');
  }
  if (!STEP_REQUIRED_ACTIONS.has(input.action) && input.stepKey !== undefined) {
    throw invalid('stepKey is not accepted for this action');
  }
  return Object.freeze({
    programVersion: input.programVersion,
    action: input.action,
    ...(input.stepKey ? { stepKey: input.stepKey } : {}),
  });
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const VALID_ORG_ROLES = new Set(['learner', 'instructor', 'mentor', 'employer', 'org_admin']);
const VALID_PLATFORM_ROLES = new Set(['platform_admin', 'platform_moderator']);

export function parseOnboardingContextQuery(input) {
  if (input === undefined || input === null || input === '') return null;
  if (typeof input !== 'string' || !UUID_REGEX.test(input)) {
    throw invalid('orgId must be a valid organization identifier');
  }
  return input;
}

export function parseOnboardingScopeQuery(query = {}) {
  const rawContext = query?.context === undefined || query?.context === null || query?.context === ''
    ? null
    : String(query.context).trim().toLowerCase();
  const orgId = parseOnboardingContextQuery(query?.orgId);
  const rawGroupId = query?.groupId === undefined || query?.groupId === null || query?.groupId === ''
    ? null
    : query.groupId;
  const groupId = rawGroupId !== null && (typeof rawGroupId === 'string' && UUID_REGEX.test(rawGroupId))
    ? rawGroupId
    : null;
  if (rawGroupId !== null && !groupId) {
    throw invalid('groupId must be a valid community group identifier');
  }
  const rawRole = query?.role === undefined || query?.role === null || query?.role === ''
    ? null
    : String(query.role).trim().toLowerCase();

  if (orgId && groupId) throw invalid('Specify either orgId or groupId, not both');
  if (rawContext && !['personal', 'organization', 'platform', 'group'].includes(rawContext)) {
    throw invalid('Unsupported onboarding context');
  }

  const contextType = rawContext || (groupId ? 'group' : (orgId ? 'organization' : 'personal'));
  if (contextType === 'organization' && !orgId) throw invalid('orgId is required for organization context');
  if (contextType === 'group' && !groupId) throw invalid('groupId is required for group context');
  if (rawRole && contextType === 'organization' && !VALID_ORG_ROLES.has(rawRole)) {
    throw invalid('Unsupported organization onboarding role');
  }
  if (rawRole && contextType === 'platform' && !VALID_PLATFORM_ROLES.has(rawRole)) {
    throw invalid('Unsupported platform onboarding role');
  }

  return Object.freeze({
    contextType,
    organizationPublicId: contextType === 'organization' ? orgId : null,
    groupPublicId: contextType === 'group' ? groupId : null,
    requestedRole: rawRole,
  });
}
