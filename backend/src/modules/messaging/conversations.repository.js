// Queries for conversations. Tenant rule: businessId always comes first.
// Most of these are raw SQL (through Prisma's safe tagged templates): row
// locks, ON CONFLICT, and updates that depend on the row's current values
// can't be written with Prisma's model API.
import { prisma, Prisma } from '../../lib/db.js';
import { isoMicros } from '../../lib/cursor.js';

const PREVIEW_LENGTH = 120;

// The customer's active (not resolved) conversation on this number, or a new
// one. A unique index allows only one active conversation per customer per
// number: if two messages race, the second INSERT waits for the first, does
// nothing, and the SELECT that follows finds the row the first one created.
export async function findOrOpen(businessId, { customerId, accountId }, { trx } = {}) {
  const q = trx ?? prisma;
  const findActive = async () =>
    (await q.$queryRaw`
      SELECT * FROM conversations
      WHERE business_id = CAST(${businessId} AS uuid) AND customer_id = CAST(${customerId} AS uuid)
        AND whatsapp_account_id = CAST(${accountId} AS uuid) AND status <> 'resolved'
      LIMIT 1
      FOR UPDATE`)[0];

  const existing = await findActive();
  if (existing) return { conversation: existing, opened: false };

  const rows = await q.$queryRaw`
    INSERT INTO conversations (business_id, customer_id, whatsapp_account_id)
    VALUES (CAST(${businessId} AS uuid), CAST(${customerId} AS uuid), CAST(${accountId} AS uuid))
    ON CONFLICT (whatsapp_account_id, customer_id) WHERE status <> 'resolved' DO NOTHING
    RETURNING *`;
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
  const q = trx ?? prisma;
  const inbound = direction === 'inbound';
  const when = new Date(at);
  const rows = await q.$queryRaw`
    UPDATE conversations SET
      last_message_preview = CASE WHEN last_message_at IS NULL OR ${when} >= last_message_at
                                  THEN ${preview} ELSE last_message_preview END,
      last_message_at = GREATEST(COALESCE(last_message_at, ${when}), ${when}),
      last_inbound_at = CASE WHEN CAST(${inbound} AS boolean) THEN GREATEST(COALESCE(last_inbound_at, ${when}), ${when})
                             ELSE last_inbound_at END,
      unread_count = CASE WHEN CAST(${inbound} AS boolean) THEN unread_count + 1
                          WHEN last_message_at IS NULL OR ${when} >= last_message_at THEN 0
                          ELSE unread_count END
    WHERE business_id = CAST(${businessId} AS uuid) AND id = CAST(${conversationId} AS uuid)
    RETURNING *`;
  return rows[0];
}

// For the whole business, or only one number (accountId).
export async function overviewCounts(businessId, { accountId } = {}) {
  const forNumber = accountId ? Prisma.sql`AND whatsapp_account_id = CAST(${accountId} AS uuid)` : Prisma.empty;
  const [row] = await prisma.$queryRaw`
    SELECT count(*)::int AS open, coalesce(sum(unread_count), 0)::int AS unread
    FROM conversations
    WHERE business_id = CAST(${businessId} AS uuid) AND status <> 'resolved' ${forNumber}`;
  return { openConversations: row.open, unreadMessages: row.unread };
}

// Open conversations and unread messages for each WhatsApp number of the
// business (numbers with nothing open are left out). Feeds the badges in the
// inbox's number picker.
export async function countsByNumber(businessId) {
  const rows = await prisma.$queryRaw`
    SELECT whatsapp_account_id AS account_id, count(*)::int AS open, coalesce(sum(unread_count), 0)::int AS unread
    FROM conversations
    WHERE business_id = CAST(${businessId} AS uuid) AND status <> 'resolved'
    GROUP BY whatsapp_account_id`;
  return rows.map((r) => ({ accountId: r.account_id, openConversations: r.open, unreadMessages: r.unread }));
}

// ------------------------------------------------------------------ M6 inbox

// Conversations with the few customer fields the inbox needs.
const WITH_CUSTOMER = Prisma.sql`
  SELECT c.*,
         cu.display_name AS customer_display_name,
         cu.profile_name AS customer_profile_name,
         cu.phone_number AS customer_phone_number,
         cu.wa_id AS customer_wa_id,
         cu.is_blocked AS customer_is_blocked,
         cu.spam_at AS customer_spam_at,
         cu.spam_source AS customer_spam_source,
         cu.flood_count AS customer_flood_count,
         cu.last_flood_at AS customer_last_flood_at,
         cu.first_contact_at AS customer_first_contact_at,
         cu.language AS customer_language,
         cu.welcomed_at AS customer_welcomed_at,
         COALESCE(am.display_name, au.full_name) AS assignee_name,
         la.intent AS ai_intent,
         la.urgent AS ai_urgent,
         ${Prisma.raw(isoMicros('c.last_message_at'))} AS sort_key
  FROM conversations c
  JOIN customers cu ON cu.business_id = c.business_id AND cu.id = c.customer_id
  LEFT JOIN business_members am ON am.business_id = c.business_id AND am.id = c.assigned_member_id
  LEFT JOIN users au ON au.id = am.user_id
  -- What n8n understood from the latest customer message (inbox chip).
  LEFT JOIN LATERAL (
    SELECT ma.intent, ma.urgent FROM message_analyses ma
    WHERE ma.business_id = c.business_id AND ma.conversation_id = c.id
    ORDER BY ma.created_at DESC, ma.id DESC LIMIT 1
  ) la ON true`;

export async function findWithCustomer(businessId, conversationId, { trx } = {}) {
  const rows = await (trx ?? prisma).$queryRaw`
    ${WITH_CUSTOMER}
    WHERE c.business_id = CAST(${businessId} AS uuid) AND c.id = CAST(${conversationId} AS uuid)`;
  return rows[0];
}

const escapeLike = (text) => text.replace(/[\\%_]/g, (ch) => `\\${ch}`);

// The inbox: newest activity first. `before` is a decoded cursor.
// M12: mode = 'bot' | 'human'; assigned = 'me' | 'none' | <member id>
// (me = memberId, the member asking).
export function listInbox(businessId, { accountId, status, unread, q, mode, spam, assigned, memberId, before, limit }) {
  const where = [Prisma.sql`c.business_id = CAST(${businessId} AS uuid)`, Prisma.sql`c.last_message_at IS NOT NULL`];
  if (accountId) where.push(Prisma.sql`c.whatsapp_account_id = CAST(${accountId} AS uuid)`);
  if (status && status !== 'all') where.push(Prisma.sql`c.status = ${status}`);
  if (unread) where.push(Prisma.sql`c.unread_count > 0`);
  if (spam) where.push(Prisma.sql`cu.spam_at IS NOT NULL`);
  if (mode) where.push(Prisma.sql`c.handling_mode = ${mode}`);
  if (assigned === 'none') where.push(Prisma.sql`c.assigned_member_id IS NULL`);
  else if (assigned) {
    const who = assigned === 'me' ? memberId : assigned;
    where.push(Prisma.sql`c.assigned_member_id = CAST(${who} AS uuid)`);
  }
  if (q) {
    const pattern = `%${escapeLike(q)}%`;
    const digits = q.replace(/\D/g, '');
    const search = [
      Prisma.sql`cu.display_name ILIKE ${pattern}`,
      Prisma.sql`cu.profile_name ILIKE ${pattern}`,
      Prisma.sql`EXISTS (SELECT 1 FROM messages m
                         WHERE m.business_id = c.business_id AND m.conversation_id = c.id AND m.body ILIKE ${pattern})`,
    ];
    if (digits.length >= 3) search.push(Prisma.sql`cu.phone_number LIKE ${`%${digits}%`}`);
    where.push(Prisma.sql`(${Prisma.join(search, ' OR ')})`);
  }
  if (before) {
    where.push(Prisma.sql`(c.last_message_at, c.id) < (CAST(${before.sortKey} AS timestamptz), CAST(${before.id} AS uuid))`);
  }
  return prisma.$queryRaw`
    ${WITH_CUSTOMER}
    WHERE ${Prisma.join(where, ' AND ')}
    ORDER BY c.last_message_at DESC, c.id DESC
    LIMIT ${limit + 1}`;
}

export async function markRead(businessId, conversationId) {
  const { count } = await prisma.conversations.updateMany({
    where: { business_id: businessId, id: conversationId },
    data: { unread_count: 0 },
  });
  return count ? { id: conversationId } : null;
}

// Throws a unique-violation error if reopening would make a second active conversation.
export async function setStatus(businessId, conversationId, status, { trx } = {}) {
  const { count } = await (trx ?? prisma).conversations.updateMany({
    where: { business_id: businessId, id: conversationId },
    data: { status, resolved_at: status === 'resolved' ? new Date() : null },
  });
  return count ? { id: conversationId } : null;
}

// M12: badges on the inbox filters. needsPerson = a person must answer and
// nobody has it yet; mine = open conversations assigned to this member.
export async function handoffCounts(businessId, { accountId, memberId } = {}) {
  const forNumber = accountId ? Prisma.sql`AND whatsapp_account_id = CAST(${accountId} AS uuid)` : Prisma.empty;
  const [row] = await prisma.$queryRaw`
    SELECT count(*) FILTER (WHERE handling_mode = 'human' AND assigned_member_id IS NULL)::int AS needs_person,
           count(*) FILTER (WHERE handling_mode = 'human')::int AS human,
           count(*) FILTER (WHERE assigned_member_id = CAST(${memberId} AS uuid))::int AS mine,
           count(*) FILTER (WHERE EXISTS (SELECT 1 FROM customers cu
             WHERE cu.id = conversations.customer_id AND cu.spam_at IS NOT NULL))::int AS spammers
    FROM conversations
    WHERE business_id = CAST(${businessId} AS uuid) AND status <> 'resolved' AND last_message_at IS NOT NULL ${forNumber}`;
  return { needsPerson: row.needs_person, human: row.human, mine: row.mine, spammers: row.spammers };
}

export async function unreadTotal(businessId) {
  const { _sum } = await prisma.conversations.aggregate({
    where: { business_id: businessId, status: { not: 'resolved' } },
    _sum: { unread_count: true },
  });
  return _sum.unread_count ?? 0;
}
