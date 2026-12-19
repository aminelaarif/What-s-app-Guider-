// Queries for customers. Tenant rule: businessId always comes first.
// Each WhatsApp number has its own customers: the same phone writing to two
// of the business's numbers is two customers (one per number).
import { prisma } from '../../lib/db.js';

// Creates the customer on first contact, otherwise refreshes what WhatsApp
// tells us about them. `is_new` says whether this message created them
// (PostgreSQL's xmax is 0 for a freshly inserted row): used later for welcome
// messages. Only inbound messages count as "contact" from the customer.
// When the business writes first (a reply typed on the phone creates the
// customer), welcomed_at is set straight away: they already talked, so the
// customer's answer shouldn't get a "Welcome!" (M8).
// Raw SQL: Prisma's upsert can't keep the existing phone number with COALESCE
// or tell us whether the row was just created.
export async function upsertFromMessage(businessId, accountId, { waId, phone, profileName, at, inbound }, { trx } = {}) {
  const when = new Date(at);
  const rows = await (trx ?? prisma).$queryRaw`
    INSERT INTO customers (business_id, whatsapp_account_id, wa_id, phone_number, profile_name, first_contact_at, last_contact_at, welcomed_at)
    VALUES (CAST(${businessId} AS uuid), CAST(${accountId} AS uuid), ${waId}, ${phone ?? null}, ${profileName ?? null}, ${when}, ${when},
            ${inbound ? null : when})
    ON CONFLICT (whatsapp_account_id, wa_id) DO UPDATE SET
      phone_number = COALESCE(customers.phone_number, EXCLUDED.phone_number),
      profile_name = COALESCE(EXCLUDED.profile_name, customers.profile_name),
      last_contact_at = CASE WHEN ${Boolean(inbound)} THEN GREATEST(customers.last_contact_at, EXCLUDED.last_contact_at)
                             ELSE customers.last_contact_at END
    RETURNING *, (xmax = 0) AS is_new`;
  return rows[0];
}

// All the business's customers, or only one number's (accountId).
export function countForBusiness(businessId, { accountId } = {}) {
  return prisma.customers.count({
    where: { business_id: businessId, ...(accountId ? { whatsapp_account_id: accountId } : {}) },
  });
}
