// Queries for the businesses table.
// Tenant rule: functions that act on one business take businessId as the
// first argument, and callers get it from req.business (already verified).
import { prisma } from '../../lib/db.js';

export function findById(businessId, { trx } = {}) {
  return (trx ?? prisma).businesses.findFirst({ where: { id: businessId, deleted_at: null } });
}

export function create(data, { trx } = {}) {
  return (trx ?? prisma).businesses.create({ data });
}

export async function update(businessId, patch, { trx } = {}) {
  const q = trx ?? prisma;
  const { count } = await q.businesses.updateMany({ where: { id: businessId, deleted_at: null }, data: patch });
  return count ? q.businesses.findUnique({ where: { id: businessId } }) : undefined;
}

// Every business the user is an active member of, with their role.
export async function listForUser(userId) {
  const members = await prisma.business_members.findMany({
    where: { user_id: userId, is_active: true, businesses: { deleted_at: null } },
    include: { businesses: true },
    orderBy: { businesses: { created_at: 'asc' } },
  });
  return members.map((m) => ({ ...m.businesses, member_role: m.role, member_id: m.id }));
}
