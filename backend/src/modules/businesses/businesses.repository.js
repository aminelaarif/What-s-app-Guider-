// SQL for the businesses table.
// Tenant rule: functions that act on one business take businessId as the
// first argument, and callers get it from req.business (already verified).
import { db } from '../../lib/db.js';

export async function findById(businessId, { trx } = {}) {
  return (trx ?? db)('businesses').where({ id: businessId }).whereNull('deleted_at').first();
}

export async function create(data, { trx } = {}) {
  const [business] = await (trx ?? db)('businesses').insert(data).returning('*');
  return business;
}

export async function update(businessId, patch, { trx } = {}) {
  const [business] = await (trx ?? db)('businesses')
    .where({ id: businessId })
    .whereNull('deleted_at')
    .update(patch)
    .returning('*');
  return business;
}

// Every business the user is an active member of, with their role.
export async function listForUser(userId) {
  return db('businesses as b')
    .join('business_members as m', 'm.business_id', 'b.id')
    .where('m.user_id', userId)
    .where('m.is_active', true)
    .whereNull('b.deleted_at')
    .select('b.*', 'm.role as member_role', 'm.id as member_id')
    .orderBy('b.created_at', 'asc');
}
