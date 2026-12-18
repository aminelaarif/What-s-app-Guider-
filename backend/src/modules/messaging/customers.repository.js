// Queries for customers. Tenant rule: businessId always comes first.
import { prisma } from '../../lib/db.js';

// Creates the customer on first contact, otherwise refreshes what WhatsApp
// tells us about them. `is_new` says whether this message created them
// (PostgreSQL's xmax is 0 for a freshly inserted row): used later for welcome
// messages. Only inbound messages count as "contact" from the customer.
// Raw SQL: Prisma's upsert can't keep the existing phone number with COALESCE
// or tell us whether the row was just created.
export async function upsertFromMessage(businessId, { waId, phone, profileName, at, inbound }, { trx } = {}) {
  const when = new Date(at);
  const rows = await (trx ?? prisma).$queryRaw`
    INSERT INTO customers (business_id, wa_id, phone_number, profile_name, first_contact_at, last_contact_at)
    VALUES (CAST(${businessId} AS uuid), ${waId}, ${phone ?? null}, ${profileName ?? null}, ${when}, ${when})
    ON CONFLICT (business_id, wa_id) DO UPDATE SET
      phone_number = COALESCE(customers.phone_number, EXCLUDED.phone_number),
      profile_name = COALESCE(EXCLUDED.profile_name, customers.profile_name),
      last_contact_at = CASE WHEN ${Boolean(inbound)} THEN GREATEST(customers.last_contact_at, EXCLUDED.last_contact_at)
                             ELSE customers.last_contact_at END
    RETURNING *, (xmax = 0) AS is_new`;
  return rows[0];
}

export function countForBusiness(businessId) {
  return prisma.customers.count({ where: { business_id: businessId } });
}
