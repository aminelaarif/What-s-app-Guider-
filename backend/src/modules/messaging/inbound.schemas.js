// Shape of a message coming from the gateway (wa-inbound queue). The gateway
// is ours, but the data crosses Redis, so it's checked like any other input.
import { z } from 'zod';

export const inboundMessage = z.object({
  accountId: z.uuid(),
  workerId: z.string().optional(),
  providerMessageId: z.string().min(1).max(256),
  direction: z.enum(['inbound', 'outbound']),
  senderType: z.enum(['customer', 'phone']),
  customer: z.object({
    waId: z.string().min(3).max(128),
    phone: z.string().regex(/^\+\d{6,15}$/).nullable(),
    profileName: z.string().max(256).nullable(),
  }),
  type: z.enum(['text', 'image', 'audio', 'video', 'document', 'sticker', 'location', 'contact', 'poll', 'unsupported']),
  body: z.string().max(65_536).nullable(),
  media: z
    .object({
      mimetype: z.string().max(256).nullable(),
      filename: z.string().max(512).nullable(),
      size: z.number().int().nonnegative().nullable(),
      // M6: where the gateway saved the downloaded file (accountId/uuid on the media volume).
      storageKey: z.string().regex(/^[0-9a-f-]{36}\/[0-9a-f-]{36}$/i).nullable().optional(),
      downloadStatus: z.enum(['stored', 'too_large', 'failed']).optional(),
    })
    .nullable(),
  quotedProviderMessageId: z.string().max(256).nullable(),
  timestamp: z.iso.datetime({ offset: true }),
});
