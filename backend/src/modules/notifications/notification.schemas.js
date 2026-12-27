import { z } from 'zod';

const id = z.string().regex(/^[1-9]\d{0,18}$/u);

export const notificationListQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  before: id.optional(),
  unread: z.enum(['true', 'false']).optional(),
});

export const notificationReadRequest = z.union([
  z.strictObject({ ids: z.array(id).min(1).max(100) }),
  z.strictObject({ upToId: id }),
]);
