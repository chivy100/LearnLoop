import { z } from 'zod';
import { any, id, text } from '../../shared/request-fields.js';

const acknowledged = (shape = {}) => z.strictObject({ ...shape, charterAcknowledged: any });

export const communityRequests = Object.freeze({
  createGroup: acknowledged({ name: text, topic: text, description: text, visibility: any, organizationId: any }),
  updateGroup: acknowledged({ name: text, topic: text, description: text }),
  charterOnly: acknowledged(),
  membershipDecision: acknowledged({ decision: any }),
  moderatorRole: acknowledged({ roleCode: any }),
  post: acknowledged({ postType: any, title: text, body: text }),
  comment: acknowledged({ body: text, parentCommentId: id }),
  reaction: acknowledged({ reactionType: any }),
  report: z.strictObject({ groupId: text, postId: id, commentId: id, reasonCategory: text, details: text }),
  claim: z.looseObject({ severity: any, takeOver: any }),
  moderation: z.strictObject({ action: any, moderatorReason: text }),
});
