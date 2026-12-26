import { z } from 'zod';
import { number, text } from '../../shared/request-fields.js';

export const supportCaseRequests = Object.freeze({
  verifyOrClose: z.strictObject({ action: text, rating: number, reason: text }),
  assign: z.strictObject({ assigneePublicId: text, reason: text }),
  transition: z.strictObject({ nextStatus: text, reason: text }),
  response: z.strictObject({ body: text }),
});
