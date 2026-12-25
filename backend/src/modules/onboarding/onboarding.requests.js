import { z } from 'zod';
import { any, text } from '../../shared/request-fields.js';

export const onboardingRequests = Object.freeze({
  progress: z.strictObject({ programVersion: any, action: any, stepKey: text }),
  contextualDismissal: z.strictObject({ contextKey: text }),
});
