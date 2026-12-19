import { z } from 'zod';

export const createAccountBody = z.object({
  label: z.string().trim().min(1).max(60).default('Main number'),
}).strict();

export const updateAccountBody = z.object({
  label: z.string().trim().min(1).max(60),
}).strict();

export const accountParams = z.object({
  businessId: z.uuid(),
  accountId: z.uuid({ error: 'Invalid account id' }),
});

export const eventsQuery = z.object({
  cursor: z.string().regex(/^\d+$/).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

// Development helper (WA_PROVIDER=fake): a pretend customer message.
export const simulateMessageBody = z.object({
  from: z.string().regex(/^\+?\d{6,15}$/).default('+21655123456'),
  body: z.string().trim().min(1).max(4096).default('Aslema, 9adeh soum terrain?'),
  profileName: z.string().trim().min(1).max(60).default('Test customer'),
  type: z.enum(['chat', 'image']).default('chat'), // 'image' sends a small test picture
}).strict();
