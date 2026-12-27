import { z } from 'zod';
import { number, text } from '../../shared/request-fields.js';

export const supportCaseRequests = Object.freeze({
  verifyOrClose: z.strictObject({ action: text, rating: number, reason: text, message: text }),
  seen: z.strictObject({ caseRefs: z.array(z.uuid()).min(1).max(100) }),
  assign: z.strictObject({ assigneePublicId: text, reason: text }),
  transition: z.strictObject({ nextStatus: text, reason: text, internalNote: text }),
  response: z.strictObject({ body: text, internalNote: text }),
  identityRequest: z.strictObject({ reason: text }),
});
