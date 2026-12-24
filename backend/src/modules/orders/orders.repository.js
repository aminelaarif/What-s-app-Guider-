// Queries for orders and their settings. Tenant rule: businessId always comes first.
import { prisma, Prisma } from '../../lib/db.js';
import { isoMicros } from '../../lib/cursor.js';

const db = (trx) => trx ?? prisma;

// ------------------------------------------------------------ settings

export function listSettings(businessId, { trx } = {}) {
  return db(trx).order_settings.findMany({ where: { business_id: businessId } });
}

// The number's own settings, else the shared ones (either can be missing).
export async function findSettingsRows(businessId, accountId, { trx } = {}) {
  const rows = await db(trx).order_settings.findMany({
    where: {
      business_id: businessId,
      OR: [{ whatsapp_account_id: null }, ...(accountId ? [{ whatsapp_account_id: accountId }] : [])],
    },
  });
  return {
    shared: rows.find((r) => !r.whatsapp_account_id) ?? null,
    own: accountId ? rows.find((r) => r.whatsapp_account_id === accountId) ?? null : null,
  };
}

// Insert or update the row of one scope (accountId null = shared).
export async function saveSettings(businessId, accountId, data, { trx } = {}) {
  const q = db(trx);
  const values = {
    enabled: data.enabled,
    keywords: data.keywords,
    keywords_normalized: data.keywordsNormalized,
    messages: data.messages,
    updated_at: new Date(),
  };
  const { count } = await q.order_settings.updateMany({
    where: { business_id: businessId, whatsapp_account_id: accountId ?? null },
    data: values,
  });
  if (!count) {
    await q.order_settings.create({ data: { business_id: businessId, whatsapp_account_id: accountId ?? null, ...values } });
  }
}

export async function deleteOwnSettings(businessId, accountId, { trx } = {}) {
  const { count } = await db(trx).order_settings.deleteMany({ where: { business_id: businessId, whatsapp_account_id: accountId } });
  return count > 0;
}

// ------------------------------------------------------------ collecting the details

export async function getState(trx, businessId, conversationId) {
  const row = await trx.conversations.findFirst({ where: { business_id: businessId, id: conversationId }, select: { automation_state: true } });
  return row?.automation_state ?? {};
}

export async function setState(trx, businessId, conversationId, state) {
  await trx.conversations.updateMany({ where: { business_id: businessId, id: conversationId }, data: { automation_state: state, updated_at: new Date() } });
}

// What the customer wrote between two of their messages (both included), oldest first.
export async function customerMessages(trx, businessId, conversationId, { from, to, limit = 20 }) {
  const rows = await trx.messages.findMany({
    where: { business_id: businessId, conversation_id: conversationId, direction: 'inbound', provider_timestamp: { gte: from, lte: to } },
    orderBy: [{ provider_timestamp: 'desc' }, { id: 'desc' }],
    take: limit,
    select: { type: true, body: true, provider_timestamp: true },
  });
  return rows.reverse().map((m) => ({ type: m.type, text: m.body, at: m.provider_timestamp.toISOString() }));
}

// ------------------------------------------------------------ orders

export function findByEvent(businessId, eventId, { trx } = {}) {
  return db(trx).orders.findFirst({ where: { business_id: businessId, webhook_event_id: eventId } });
}

// The conversation's latest order the team hasn't decided yet.
export function findOpen(businessId, conversationId, { trx } = {}) {
  return db(trx).orders.findFirst({
    where: { business_id: businessId, conversation_id: conversationId, status: 'new' },
    orderBy: [{ created_at: 'desc' }, { number: 'desc' }],
  });
}

// The next number is taken under a lock per business, so two orders at the
// same moment get different numbers.
export async function insertOrder(trx, businessId, data) {
  await trx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('orders'), hashtext(${businessId}))`;
  const { _max } = await trx.orders.aggregate({ where: { business_id: businessId }, _max: { number: true } });
  return trx.orders.create({ data: { business_id: businessId, number: (_max.number ?? 0) + 1, ...data } });
}

export function updateOrder(trx, orderId, data) {
  return trx.orders.update({ where: { id: orderId }, data: { ...data, updated_at: new Date() } });
}

// new → confirmed / rejected. Returns false if the team already decided.
export async function decide(trx, businessId, orderId, { status, reason, memberId }) {
  const now = new Date();
  const { count } = await trx.orders.updateMany({
    where: { business_id: businessId, id: orderId, status: 'new' },
    data: { status, reject_reason: reason, decided_at: now, decided_by_member_id: memberId, updated_at: now },
  });
  return count > 0;
}

// notice_*: the message that told the customer about the decision. Its key
// says which order it is about (noticeKey in orders.service.js).
const WITH_DETAILS = Prisma.sql`
  SELECT o.*, cu.display_name, cu.profile_name, cu.phone_number,
         COALESCE(bm.display_name, u.full_name) AS decided_by_name,
         m.id AS notice_message_id, m.status AS notice_status, m.conversation_id AS notice_conversation_id,
         ${Prisma.raw(isoMicros('o.created_at'))} AS sort_key
  FROM orders o
  JOIN customers cu ON cu.business_id = o.business_id AND cu.id = o.customer_id
  LEFT JOIN business_members bm ON bm.business_id = o.business_id AND bm.id = o.decided_by_member_id
  LEFT JOIN users u ON u.id = bm.user_id
  LEFT JOIN messages m ON m.business_id = o.business_id AND m.idempotency_key = 'order:' || o.id || ':' || o.status`;

export async function findWithDetails(businessId, orderId) {
  const rows = await prisma.$queryRaw`
    ${WITH_DETAILS}
    WHERE o.business_id = CAST(${businessId} AS uuid) AND o.id = CAST(${orderId} AS uuid)`;
  return rows[0] ?? null;
}

// Newest first. `before` is a decoded cursor.
export function list(businessId, { accountId, status, before, limit }) {
  const where = [Prisma.sql`o.business_id = CAST(${businessId} AS uuid)`];
  if (accountId) where.push(Prisma.sql`o.whatsapp_account_id = CAST(${accountId} AS uuid)`);
  if (status !== 'all') where.push(Prisma.sql`o.status = ${status}`);
  if (before) where.push(Prisma.sql`(o.created_at, o.id) < (CAST(${before.sortKey} AS timestamptz), CAST(${before.id} AS uuid))`);
  return prisma.$queryRaw`
    ${WITH_DETAILS}
    WHERE ${Prisma.join(where, ' AND ')}
    ORDER BY o.created_at DESC, o.id DESC
    LIMIT ${limit + 1}`;
}

export function countByNumber(businessId) {
  return prisma.$queryRaw`
    SELECT whatsapp_account_id AS account_id, status, count(*)::int AS n
    FROM orders WHERE business_id = CAST(${businessId} AS uuid)
    GROUP BY whatsapp_account_id, status`;
}

// Where to write to the customer now: their open conversation on this number
// (the order's own may be resolved since), else the latest one.
export function currentConversation(businessId, { customerId, accountId }) {
  return prisma.$queryRaw`
    SELECT id FROM conversations
    WHERE business_id = CAST(${businessId} AS uuid) AND customer_id = CAST(${customerId} AS uuid)
      AND whatsapp_account_id = CAST(${accountId} AS uuid)
    ORDER BY (status <> 'resolved') DESC, last_message_at DESC NULLS LAST LIMIT 1`.then((rows) => rows[0] ?? null);
}
