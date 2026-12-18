// SQL for conversations. Tenant rule: businessId always comes first.
import { db } from '../../lib/db.js';

const PREVIEW_LENGTH = 120;

// The customer's active (not resolved) conversation on this number, or a new
// one. A unique index allows only one active conversation per customer per
// number: if two messages race, the second INSERT waits for the first, does
// nothing, and the SELECT that follows finds the row the first one created.
export async function findOrOpen(businessId, { customerId, accountId }, { trx } = {}) {
  const q = trx ?? db;
  const findActive = () =>
    q('conversations')
      .where({ business_id: businessId, customer_id: customerId, whatsapp_account_id: accountId })
      .whereNot('status', 'resolved')
      .forUpdate()
      .first();

  const existing = await findActive();
  if (existing) return { conversation: existing, opened: false };

  const { rows } = await q.raw(
    `INSERT INTO conversations (business_id, customer_id, whatsapp_account_id)
     VALUES (?, ?, ?)
     ON CONFLICT (whatsapp_account_id, customer_id) WHERE status <> 'resolved' DO NOTHING
     RETURNING *`,
    [businessId, customerId, accountId],
  );
  if (rows[0]) return { conversation: rows[0], opened: true };
  return { conversation: await findActive(), opened: false };
}

export function previewFor({ body, type }) {
  if (body) return body.length > PREVIEW_LENGTH ? `${body.slice(0, PREVIEW_LENGTH - 1)}…` : body;
  return `[${type}]`; // the dashboard shows a translated label for media without a caption
}

// Updates the conversation after a new message. Messages can arrive out of
// order (catch-up after a reconnect), so the preview only changes when this
// message is the newest one. An inbound message adds one unread; a reply typed
// on the business phone means someone has seen the conversation: unread → 0.
export async function recordMessage(businessId, conversationId, { direction, at, preview }, { trx } = {}) {
  const q = trx ?? db;
  const inbound = direction === 'inbound';
  const { rows } = await q.raw(
    `UPDATE conversations SET
       last_message_preview = CASE WHEN last_message_at IS NULL OR :at >= last_message_at
                                   THEN :preview ELSE last_message_preview END,
       last_message_at = GREATEST(COALESCE(last_message_at, :at), :at),
       last_inbound_at = CASE WHEN :inbound THEN GREATEST(COALESCE(last_inbound_at, :at), :at)
                              ELSE last_inbound_at END,
       unread_count = CASE WHEN :inbound THEN unread_count + 1
                           WHEN last_message_at IS NULL OR :at >= last_message_at THEN 0
                           ELSE unread_count END
     WHERE business_id = :businessId AND id = :conversationId
     RETURNING *`,
    { businessId, conversationId, at, preview, inbound },
  );
  return rows[0];
}

export async function overviewCounts(businessId) {
  const row = await db('conversations')
    .where({ business_id: businessId })
    .whereNot('status', 'resolved')
    .select(db.raw('count(*)::int AS open'), db.raw('coalesce(sum(unread_count), 0)::int AS unread'))
    .first();
  return { openConversations: row.open, unreadMessages: row.unread };
}
