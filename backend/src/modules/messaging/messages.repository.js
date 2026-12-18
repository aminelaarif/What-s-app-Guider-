// Queries for messages. Tenant rule: businessId always comes first.
// Raw SQL (Prisma tagged templates) where Prisma's model API can't express
// the query: ON CONFLICT on partial unique indexes, and status updates that
// only move forward.
import { prisma, Prisma, transaction } from '../../lib/db.js';
import { isoMicros } from '../../lib/cursor.js';

// Inserts the message unless this WhatsApp number already has a message with
// the same provider id. Returns the new row, or null for a duplicate.
export async function insertIfNew(businessId, row, { trx } = {}) {
  const rows = await (trx ?? prisma).$queryRaw`
    INSERT INTO messages (business_id, conversation_id, whatsapp_account_id, direction, sender_type,
                          type, body, media, provider_message_id, quoted_provider_message_id, status, provider_timestamp)
    VALUES (CAST(${businessId} AS uuid), CAST(${row.conversationId} AS uuid), CAST(${row.accountId} AS uuid),
            ${row.direction}, ${row.senderType}, ${row.type}, ${row.body ?? null},
            CAST(${row.media ? JSON.stringify(row.media) : null} AS jsonb), ${row.providerMessageId},
            ${row.quotedProviderMessageId ?? null}, ${row.status}, ${new Date(row.providerTimestamp)})
    ON CONFLICT (whatsapp_account_id, provider_message_id) WHERE provider_message_id IS NOT NULL DO NOTHING
    RETURNING *`;
  return rows[0] ?? null;
}

// ------------------------------------------------------------------ M6 inbox

// Forward-only status: a late "delivered" never overwrites "read".
const STATUS_ORDER = Prisma.raw("CAST(ARRAY['queued','sending','sent','delivered','read','played'] AS text[])");

// Messages with the name of the team member who wrote them (if any).
const WITH_SENDER = Prisma.sql`
  SELECT m.*,
         coalesce(bm.display_name, u.full_name) AS sender_name,
         ${Prisma.raw(isoMicros('m.provider_timestamp'))} AS sort_key
  FROM messages m
  LEFT JOIN business_members bm ON bm.business_id = m.business_id AND bm.id = m.sender_member_id
  LEFT JOIN users u ON u.id = bm.user_id`;

export async function findById(businessId, messageId, { trx } = {}) {
  const rows = await (trx ?? prisma).$queryRaw`
    ${WITH_SENDER}
    WHERE m.business_id = CAST(${businessId} AS uuid) AND m.id = CAST(${messageId} AS uuid)`;
  return rows[0];
}

export async function findInConversation(businessId, conversationId, messageId) {
  const rows = await prisma.$queryRaw`
    ${WITH_SENDER}
    WHERE m.business_id = CAST(${businessId} AS uuid) AND m.conversation_id = CAST(${conversationId} AS uuid)
      AND m.id = CAST(${messageId} AS uuid)`;
  return rows[0];
}

// Newest first. `before` is a decoded cursor ({ sortKey, id }).
export function listThread(businessId, conversationId, { before, limit }) {
  const after = before
    ? Prisma.sql`AND (m.provider_timestamp, m.id) < (CAST(${before.sortKey} AS timestamptz), CAST(${before.id} AS uuid))`
    : Prisma.empty;
  return prisma.$queryRaw`
    ${WITH_SENDER}
    WHERE m.business_id = CAST(${businessId} AS uuid) AND m.conversation_id = CAST(${conversationId} AS uuid) ${after}
    ORDER BY m.provider_timestamp DESC, m.id DESC
    LIMIT ${limit + 1}`;
}

export function findByIdempotencyKey(businessId, key, { trx } = {}) {
  return (trx ?? prisma).messages.findFirst({ where: { business_id: businessId, idempotency_key: key } });
}

// A reply written in the dashboard (or, from M7, by n8n). Returns null if a
// message with the same idempotency key already exists.
export async function insertOutbound(businessId, row, { trx } = {}) {
  const rows = await (trx ?? prisma).$queryRaw`
    INSERT INTO messages (business_id, conversation_id, whatsapp_account_id, direction, sender_type, sender_member_id,
                          automation_source, webhook_event_id, type, body, status, idempotency_key, provider_timestamp)
    VALUES (CAST(${businessId} AS uuid), CAST(${row.conversationId} AS uuid), CAST(${row.accountId} AS uuid), 'outbound',
            ${row.senderType}, CAST(${row.senderMemberId ?? null} AS uuid), ${row.automationSource ?? null},
            CAST(${row.webhookEventId ?? null} AS uuid), 'text', ${row.body}, 'queued', ${row.idempotencyKey ?? null}, now())
    ON CONFLICT (business_id, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
    RETURNING *`;
  return rows[0] ?? null;
}

// The gateway sent our message. If WhatsApp's echo of it was already stored as
// a "phone" reply (it can arrive first), that copy is removed: the agent's
// message is the real one. Returns { message, removedId } or null.
export async function markSent(accountId, messageId, { providerMessageId, status }) {
  return transaction(async (trx) => {
    const echo = await trx.messages.findFirst({
      where: { whatsapp_account_id: accountId, provider_message_id: providerMessageId, sender_type: 'phone', id: { not: messageId } },
      select: { id: true },
    });
    if (echo) await trx.messages.delete({ where: { id: echo.id } });
    const rows = await trx.$queryRaw`
      UPDATE messages SET
        provider_message_id = COALESCE(provider_message_id, ${providerMessageId}),
        status = CASE WHEN status = 'failed' OR array_position(${STATUS_ORDER}, ${status}) > array_position(${STATUS_ORDER}, status)
                      THEN ${status} ELSE status END,
        error_code = NULL, error_message = NULL
      WHERE whatsapp_account_id = CAST(${accountId} AS uuid) AND id = CAST(${messageId} AS uuid) AND direction = 'outbound'
      RETURNING id, business_id`;
    return rows[0] ? { ...rows[0], removedId: echo?.id ?? null } : null;
  });
}

export async function markFailed(accountId, messageId, { errorCode, errorMessage }) {
  const rows = await prisma.$queryRaw`
    UPDATE messages SET status = 'failed', error_code = ${errorCode}, error_message = ${errorMessage}
    WHERE whatsapp_account_id = CAST(${accountId} AS uuid) AND id = CAST(${messageId} AS uuid) AND status IN ('queued', 'sending')
    RETURNING id, business_id`;
  return rows[0] ?? null;
}

// An ack from WhatsApp. Only moves the status forward; -1 (error) marks a
// message failed only if it wasn't delivered yet.
export async function applyAck(accountId, providerMessageId, status) {
  const rows = status === 'failed'
    ? await prisma.$queryRaw`
        UPDATE messages SET status = 'failed', error_code = 'WHATSAPP_ERROR', error_message = 'WhatsApp reported an error for this message'
        WHERE whatsapp_account_id = CAST(${accountId} AS uuid) AND provider_message_id = ${providerMessageId}
          AND status IN ('queued', 'sending', 'sent')
        RETURNING id, business_id`
    : await prisma.$queryRaw`
        UPDATE messages SET status = ${status}
        WHERE whatsapp_account_id = CAST(${accountId} AS uuid) AND provider_message_id = ${providerMessageId} AND direction = 'outbound'
          AND (status = 'failed' OR array_position(${STATUS_ORDER}, ${status}) > array_position(${STATUS_ORDER}, status))
        RETURNING id, business_id`;
  return rows[0] ?? null;
}

export async function resetForRetry(businessId, messageId) {
  const { count } = await prisma.messages.updateMany({
    where: { business_id: businessId, id: messageId, status: 'failed', direction: 'outbound', provider_message_id: null },
    data: { status: 'queued', error_code: null, error_message: null },
  });
  return count ? prisma.messages.findUnique({ where: { id: messageId } }) : null;
}
