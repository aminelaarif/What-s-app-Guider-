// Queries for the Customers pages. Tenant rule: businessId always comes first.
// Each WhatsApp number has its own customers: someone who writes to two
// numbers is two customers (same wa_id), each with their own name, notes, tags.
import { prisma, Prisma } from '../../lib/db.js';
import { isoMicros } from '../../lib/cursor.js';

const escapeLike = (text) => text.replace(/[\\%_]/g, (ch) => `\\${ch}`);

// Customers of removed numbers aren't shown.
const LIVE = Prisma.sql`JOIN whatsapp_accounts a ON a.id = cu.whatsapp_account_id AND a.deleted_at IS NULL`;

const FILTERS = {
  all: Prisma.sql`true`,
  blocked: Prisma.sql`cu.is_blocked`,
  spam: Prisma.sql`cu.spam_at IS NOT NULL`,
};

function scope(businessId, accountId) {
  const where = [Prisma.sql`cu.business_id = CAST(${businessId} AS uuid)`];
  if (accountId) where.push(Prisma.sql`cu.whatsapp_account_id = CAST(${accountId} AS uuid)`);
  return where;
}

// Latest contact first. `before` is a decoded cursor.
export function list(businessId, { accountId, filter, tag, q, before, limit }) {
  const where = [...scope(businessId, accountId), FILTERS[filter]];
  if (tag) where.push(Prisma.sql`${tag} = ANY(cu.tags)`);
  if (q) {
    const pattern = `%${escapeLike(q)}%`;
    const digits = q.replace(/\D/g, '');
    const search = [
      Prisma.sql`cu.display_name ILIKE ${pattern}`,
      Prisma.sql`cu.profile_name ILIKE ${pattern}`,
      Prisma.sql`cu.notes ILIKE ${pattern}`,
      Prisma.sql`EXISTS (SELECT 1 FROM unnest(cu.tags) AS tag WHERE tag ILIKE ${pattern})`,
    ];
    if (digits.length >= 3) search.push(Prisma.sql`cu.phone_number LIKE ${`%${digits}%`}`);
    where.push(Prisma.sql`(${Prisma.join(search, ' OR ')})`);
  }
  if (before) where.push(Prisma.sql`(cu.last_contact_at, cu.id) < (CAST(${before.sortKey} AS timestamptz), CAST(${before.id} AS uuid))`);
  return prisma.$queryRaw`
    SELECT cu.*, ${Prisma.raw(isoMicros('cu.last_contact_at'))} AS sort_key
    FROM customers cu ${LIVE}
    WHERE ${Prisma.join(where, ' AND ')}
    ORDER BY cu.last_contact_at DESC, cu.id DESC
    LIMIT ${limit + 1}`;
}

// Per number: how many customers, how many blocked, how many marked as spammers.
export function counts(businessId) {
  return prisma.$queryRaw`
    SELECT cu.whatsapp_account_id AS account_id, count(*)::int AS all,
           count(*) FILTER (WHERE cu.is_blocked)::int AS blocked,
           count(*) FILTER (WHERE cu.spam_at IS NOT NULL)::int AS spam
    FROM customers cu ${LIVE}
    WHERE cu.business_id = CAST(${businessId} AS uuid)
    GROUP BY cu.whatsapp_account_id`;
}

// Tags in use, most used first.
export function tags(businessId, { accountId, limit = 50 } = {}) {
  return prisma.$queryRaw`
    SELECT tag, count(*)::int AS count
    FROM customers cu ${LIVE}, unnest(cu.tags) AS tag
    WHERE ${Prisma.join(scope(businessId, accountId), ' AND ')}
    GROUP BY tag ORDER BY count(*) DESC, tag LIMIT ${limit}`;
}

export async function find(businessId, customerId, { trx } = {}) {
  const rows = await (trx ?? prisma).$queryRaw`
    SELECT cu.* FROM customers cu ${LIVE}
    WHERE cu.business_id = CAST(${businessId} AS uuid) AND cu.id = CAST(${customerId} AS uuid)`;
  return rows[0] ?? null;
}

export function update(businessId, customerId, data, { trx } = {}) {
  return (trx ?? prisma).customers.updateMany({
    where: { business_id: businessId, id: customerId },
    data: { ...data, updated_at: new Date() },
  });
}

export function conversations(businessId, customerId, { limit = 20 } = {}) {
  return prisma.conversations.findMany({
    where: { business_id: businessId, customer_id: customerId, last_message_at: { not: null } },
    orderBy: { last_message_at: 'desc' },
    take: limit,
    select: { id: true, status: true, last_message_at: true, last_message_preview: true, created_at: true },
  });
}

export function orders(businessId, customerId, { limit = 20 } = {}) {
  return prisma.orders.findMany({
    where: { business_id: businessId, customer_id: customerId },
    orderBy: { created_at: 'desc' },
    take: limit,
    select: { id: true, number: true, status: true, items: true, created_at: true },
  });
}

// The same person on the business's other numbers.
export function sameOnOtherNumbers(businessId, customer) {
  return prisma.$queryRaw`
    SELECT cu.id, cu.whatsapp_account_id FROM customers cu ${LIVE}
    WHERE cu.business_id = CAST(${businessId} AS uuid) AND cu.wa_id = ${customer.wa_id}
      AND cu.id <> CAST(${customer.id} AS uuid)
    ORDER BY cu.last_contact_at DESC`;
}
