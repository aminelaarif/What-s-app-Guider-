// SQL for customers. Tenant rule: businessId always comes first.
import { db } from '../../lib/db.js';

// Creates the customer on first contact, otherwise refreshes what WhatsApp
// tells us about them. `is_new` says whether this message created them
// (PostgreSQL's xmax is 0 for a freshly inserted row): used later for welcome
// messages. Only inbound messages count as "contact" from the customer.
export async function upsertFromMessage(businessId, { waId, phone, profileName, at, inbound }, { trx } = {}) {
  const q = trx ?? db;
  const { rows } = await q.raw(
    `INSERT INTO customers (business_id, wa_id, phone_number, profile_name, first_contact_at, last_contact_at)
     VALUES (:businessId, :waId, :phone, :profileName, :at, :at)
     ON CONFLICT (business_id, wa_id) DO UPDATE SET
       phone_number = COALESCE(customers.phone_number, EXCLUDED.phone_number),
       profile_name = COALESCE(EXCLUDED.profile_name, customers.profile_name),
       last_contact_at = CASE WHEN :inbound THEN GREATEST(customers.last_contact_at, EXCLUDED.last_contact_at)
                              ELSE customers.last_contact_at END
     RETURNING *, (xmax = 0) AS is_new`,
    { businessId, waId, phone, profileName, at, inbound },
  );
  return rows[0];
}

export async function countForBusiness(businessId) {
  const row = await db('customers').where({ business_id: businessId }).count('* as n').first();
  return Number(row.n);
}
