// Queries for business_members.
import { prisma } from '../../lib/db.js';

export async function findActiveMembership(businessId, userId, { trx } = {}) {
  return (trx ?? prisma).business_members.findFirst({
    where: { business_id: businessId, user_id: userId, is_active: true },
  });
}

export async function create(businessId, { userId, role, displayName = null, invitedBy = null }, { trx } = {}) {
  return (trx ?? prisma).business_members.create({
    data: { business_id: businessId, user_id: userId, role, display_name: displayName, invited_by: invitedBy },
  });
}
