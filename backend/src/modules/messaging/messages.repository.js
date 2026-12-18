// SQL for messages. Tenant rule: businessId always comes first.
import { db } from '../../lib/db.js';

// Inserts the message unless this WhatsApp number already has a message with
// the same provider id. Returns the new row, or null for a duplicate.
export async function insertIfNew(businessId, row, { trx } = {}) {
  const q = trx ?? db;
  const { rows } = await q.raw(
    `INSERT INTO messages (business_id, conversation_id, whatsapp_account_id, direction, sender_type,
                           type, body, media, provider_message_id, quoted_provider_message_id, status, provider_timestamp)
     VALUES (:businessId, :conversationId, :accountId, :direction, :senderType,
             :type, :body, :media, :providerMessageId, :quotedProviderMessageId, :status, :providerTimestamp)
     ON CONFLICT (whatsapp_account_id, provider_message_id) WHERE provider_message_id IS NOT NULL DO NOTHING
     RETURNING *`,
    {
      businessId,
      conversationId: row.conversationId,
      accountId: row.accountId,
      direction: row.direction,
      senderType: row.senderType,
      type: row.type,
      body: row.body ?? null,
      media: row.media ? JSON.stringify(row.media) : null,
      providerMessageId: row.providerMessageId,
      quotedProviderMessageId: row.quotedProviderMessageId ?? null,
      status: row.status,
      providerTimestamp: row.providerTimestamp,
    },
  );
  return rows[0] ?? null;
}
