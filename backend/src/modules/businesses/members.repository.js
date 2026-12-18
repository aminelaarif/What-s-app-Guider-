// SQL for business_members.
import { db } from '../../lib/db.js';

export async function findActiveMembership(businessId, userId, { trx } = {}) {
  return (trx ?? db)('business_members')
    .where({ business_id: businessId, user_id: userId, is_active: true })
    .first();
}

export async function create(businessId, { userId, role, displayName = null, invitedBy = null }, { trx } = {}) {
  const [member] = await (trx ?? db)('business_members')
    .insert({ business_id: businessId, user_id: userId, role, display_name: displayName, invited_by: invitedBy })
    .returning('*');
  return member;
}
