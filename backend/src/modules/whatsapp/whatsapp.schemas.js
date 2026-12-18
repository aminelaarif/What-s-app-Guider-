import { z } from 'zod';

export const createAccountBody = z.object({
  label: z.string().trim().min(1).max(60).default('Main number'),
}).strict();

export const accountParams = z.object({
  businessId: z.uuid(),
  accountId: z.uuid({ error: 'Invalid account id' }),
});

export const eventsQuery = z.object({
  cursor: z.string().regex(/^\d+$/).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
