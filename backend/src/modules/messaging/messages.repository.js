// SQL for messages. Tenant rule: businessId always comes first.
import { db } from '../../lib/db.js';
import { isoMicros } from '../../lib/cursor.js';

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

// ------------------------------------------------------------------ M6 inbox


// Forward-only status: a late "delivered" never overwrites "read".
const STATUS_ORDER = "CAST(ARRAY['queued','sending','sent','delivered','read','played'] AS text[])";

function selectWithSender(q = db) {
  return q('messages as m')
    .leftJoin('business_members as bm', function joinMember() {
      this.on('bm.business_id', 'm.business_id').andOn('bm.id', 'm.sender_member_id');
    })
    .leftJoin('users as u', 'u.id', 'bm.user_id')
    .select('m.*', db.raw('coalesce(bm.display_name, u.full_name) AS sender_name'), db.raw(`${isoMicros('m.provider_timestamp')} AS sort_key`));
}

export function findById(businessId, messageId, { trx } = {}) {
  return selectWithSender(trx ?? db).where('m.business_id', businessId).where('m.id', messageId).first();
}

export function findInConversation(businessId, conversationId, messageId) {
  return selectWithSender().where({ 'm.business_id': businessId, 'm.conversation_id': conversationId, 'm.id': messageId }).first();
}

// Newest first. `before` is a decoded cursor ({ sortKey, id }).
export function listThread(businessId, conversationId, { before, limit }) {
  const q = selectWithSender()
    .where({ 'm.business_id': businessId, 'm.conversation_id': conversationId })
    .orderBy([{ column: 'm.provider_timestamp', order: 'desc' }, { column: 'm.id', order: 'desc' }])
    .limit(limit + 1);
  if (before) q.whereRaw('(m.provider_timestamp, m.id) < (CAST(? AS timestamptz), CAST(? AS uuid))', [before.sortKey, before.id]);
  return q;
}

export function findByIdempotencyKey(businessId, key, { trx } = {}) {
  return (trx ?? db)('messages').where({ business_id: businessId, idempotency_key: key }).first();
}

// A reply written in the dashboard (or, from M7, by n8n). Returns null if a
// message with the same idempotency key already exists.
export async function insertOutbound(businessId, row, { trx } = {}) {
  const q = trx ?? db;
  const { rows } = await q.raw(
    `INSERT INTO messages (business_id, conversation_id, whatsapp_account_id, direction, sender_type, sender_member_id,
                           automation_source, webhook_event_id, type, body, status, idempotency_key, provider_timestamp)
     VALUES (:businessId, :conversationId, :accountId, 'outbound', :senderType, :senderMemberId,
             :automationSource, :webhookEventId, 'text', :body, 'queued', :idempotencyKey, now())
     ON CONFLICT (business_id, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
     RETURNING *`,
    {
      businessId,
      conversationId: row.conversationId,
      accountId: row.accountId,
      senderType: row.senderType,
      senderMemberId: row.senderMemberId ?? null,
      automationSource: row.automationSource ?? null,
      webhookEventId: row.webhookEventId ?? null,
      body: row.body,
      idempotencyKey: row.idempotencyKey ?? null,
    },
  );
  return rows[0] ?? null;
}

// The gateway sent our message. If WhatsApp's echo of it was already stored as
// a "phone" reply (it can arrive first), that copy is removed: the agent's
// message is the real one. Returns { message, removedId } or null.
export async function markSent(accountId, messageId, { providerMessageId, status }) {
  return db.transaction(async (trx) => {
    const echo = await trx('messages')
      .where({ whatsapp_account_id: accountId, provider_message_id: providerMessageId, sender_type: 'phone' })
      .whereNot('id', messageId)
      .first('id');
    if (echo) await trx('messages').where({ id: echo.id }).delete();
    const { rows } = await trx.raw(
      `UPDATE messages SET
         provider_message_id = COALESCE(provider_message_id, :providerMessageId),
         status = CASE WHEN status = 'failed' OR array_position(${STATUS_ORDER}, :status) > array_position(${STATUS_ORDER}, status)
                       THEN :status ELSE status END,
         error_code = NULL, error_message = NULL
       WHERE whatsapp_account_id = :accountId AND id = :messageId AND direction = 'outbound'
       RETURNING id, business_id`,
      { accountId, messageId, providerMessageId, status },
    );
    return rows[0] ? { ...rows[0], removedId: echo?.id ?? null } : null;
  });
}

export async function markFailed(accountId, messageId, { errorCode, errorMessage }) {
  const { rows } = await db.raw(
    `UPDATE messages SET status = 'failed', error_code = :errorCode, error_message = :errorMessage
     WHERE whatsapp_account_id = :accountId AND id = :messageId AND status IN ('queued', 'sending')
     RETURNING id, business_id`,
    { accountId, messageId, errorCode, errorMessage },
  );
  return rows[0] ?? null;
}

// An ack from WhatsApp. Only moves the status forward; -1 (error) marks a
// message failed only if it wasn't delivered yet.
export async function applyAck(accountId, providerMessageId, status) {
  const sql = status === 'failed'
    ? `UPDATE messages SET status = 'failed', error_code = 'WHATSAPP_ERROR', error_message = 'WhatsApp reported an error for this message'
       WHERE whatsapp_account_id = :accountId AND provider_message_id = :providerMessageId AND status IN ('queued', 'sending', 'sent')
       RETURNING id, business_id`
    : `UPDATE messages SET status = :status
       WHERE whatsapp_account_id = :accountId AND provider_message_id = :providerMessageId AND direction = 'outbound'
         AND (status = 'failed' OR array_position(${STATUS_ORDER}, :status) > array_position(${STATUS_ORDER}, status))
       RETURNING id, business_id`;
  const { rows } = await db.raw(sql, { accountId, providerMessageId, status });
  return rows[0] ?? null;
}

export async function resetForRetry(businessId, messageId) {
  const [row] = await db('messages')
    .where({ business_id: businessId, id: messageId, status: 'failed', direction: 'outbound' })
    .whereNull('provider_message_id')
    .update({ status: 'queued', error_code: null, error_message: null })
    .returning('*');
  return row ?? null;
}
