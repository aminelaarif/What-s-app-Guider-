import { z } from 'zod';

export const conversationParams = z.object({
  businessId: z.uuid(),
  conversationId: z.uuid({ error: 'Invalid conversation id' }),
});

export const messageParams = conversationParams.extend({
  messageId: z.uuid({ error: 'Invalid message id' }),
});

const cursor = z.string().max(200).optional();

export const listQuery = z.object({
  // Only one WhatsApp number's conversations (left out: all numbers).
  accountId: z.uuid({ error: 'Invalid account id' }).optional(),
  status: z.enum(['open', 'pending', 'resolved', 'all']).default('open'),
  unread: z.enum(['true', 'false']).optional().transform((v) => v === 'true'),
  q: z.string().trim().max(100).optional().transform((v) => v || undefined),
  // M12: who answers. mode: bot / human. assigned: me / none / a member id.
  mode: z.enum(['bot', 'human']).optional(),
  // Only customers marked as spammers.
  spam: z.enum(['true', 'false']).optional().transform((v) => v === 'true'),
  assigned: z.union([z.enum(['me', 'none']), z.uuid()], { error: 'Use me, none or a member id' }).optional(),
  cursor,
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

export const threadQuery = z.object({
  cursor,
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const updateConversationBody = z.object({
  status: z.enum(['open', 'pending', 'resolved']),
}).strict();

export const sendMessageBody = z.object({
  body: z.string().trim().min(1, 'Write a message first').max(4096),
}).strict();

// Header: a unique value per message, chosen by the client (a UUID is ideal).
export const idempotencyKey = z.string().regex(/^[A-Za-z0-9_-]{8,128}$/, 'Invalid Idempotency-Key header');

export const overviewQuery = z.object({
  accountId: z.uuid({ error: 'Invalid account id' }).optional(),
});

export const spamBody = z.object({ spam: z.boolean() }).strict();

// M12
export const handoffBody = z.object({
  reason: z.string().trim().max(200).optional(),
  assignToMe: z.boolean().default(true),
}).strict();

export const assignBody = z.object({
  memberId: z.uuid({ error: 'Invalid member id' }).nullable(),
}).strict();
