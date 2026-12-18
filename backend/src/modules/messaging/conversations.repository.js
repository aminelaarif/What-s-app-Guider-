// SQL for conversations. Tenant rule: businessId always comes first.
import { db } from '../../lib/db.js';
import { isoMicros } from '../../lib/cursor.js';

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

// ------------------------------------------------------------------ M6 inbox

// Conversations with the few customer fields the inbox needs.
function withCustomer(q = db) {
  return q('conversations as c')
    .join('customers as cu', function joinCustomer() {
      this.on('cu.business_id', 'c.business_id').andOn('cu.id', 'c.customer_id');
    })
    .select(
      'c.*',
      'cu.display_name as customer_display_name',
      'cu.profile_name as customer_profile_name',
      'cu.phone_number as customer_phone_number',
      'cu.wa_id as customer_wa_id',
      'cu.is_blocked as customer_is_blocked',
      'cu.first_contact_at as customer_first_contact_at',
      db.raw(`${isoMicros('c.last_message_at')} AS sort_key`),
    );
}

export function findWithCustomer(businessId, conversationId, { trx } = {}) {
  return withCustomer(trx ?? db).where({ 'c.business_id': businessId, 'c.id': conversationId }).first();
}

const escapeLike = (text) => text.replace(/[\\%_]/g, (ch) => `\\${ch}`);

// The inbox: newest activity first. `before` is a decoded cursor.
export function listInbox(businessId, { status, unread, q, before, limit }) {
  const query = withCustomer()
    .where('c.business_id', businessId)
    .whereNotNull('c.last_message_at')
    .orderBy([{ column: 'c.last_message_at', order: 'desc' }, { column: 'c.id', order: 'desc' }])
    .limit(limit + 1);
  if (status && status !== 'all') query.where('c.status', status);
  if (unread) query.where('c.unread_count', '>', 0);
  if (q) {
    const pattern = `%${escapeLike(q)}%`;
    const digits = q.replace(/\D/g, '');
    query.where((w) => {
      w.whereILike('cu.display_name', pattern)
        .orWhereILike('cu.profile_name', pattern)
        .orWhereExists(
          db('messages as m')
            .select(db.raw('1'))
            .whereRaw('m.business_id = c.business_id AND m.conversation_id = c.id')
            .whereILike('m.body', pattern),
        );
      if (digits.length >= 3) w.orWhere('cu.phone_number', 'like', `%${digits}%`);
    });
  }
  if (before) query.whereRaw('(c.last_message_at, c.id) < (CAST(? AS timestamptz), CAST(? AS uuid))', [before.sortKey, before.id]);
  return query;
}

export async function markRead(businessId, conversationId) {
  const [row] = await db('conversations')
    .where({ business_id: businessId, id: conversationId })
    .update({ unread_count: 0 })
    .returning('id');
  return row ?? null;
}

// Throws a 23505 error if reopening would make a second active conversation.
export async function setStatus(businessId, conversationId, status) {
  const [row] = await db('conversations')
    .where({ business_id: businessId, id: conversationId })
    .update({ status, resolved_at: status === 'resolved' ? db.fn.now() : null })
    .returning('id');
  return row ?? null;
}

export async function unreadTotal(businessId) {
  const row = await db('conversations')
    .where({ business_id: businessId })
    .whereNot('status', 'resolved')
    .sum({ n: 'unread_count' })
    .first();
  return Number(row?.n ?? 0);
}
