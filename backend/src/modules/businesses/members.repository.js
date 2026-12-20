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

// M12: an active member of this business, by member id.
export async function findActiveById(businessId, memberId, { trx } = {}) {
  return (trx ?? prisma).business_members.findFirst({
    where: { business_id: businessId, id: memberId, is_active: true },
  });
}

export async function findById(businessId, memberId, { trx } = {}) {
  return (trx ?? prisma).business_members.findFirst({
    where: { business_id: businessId, id: memberId },
    include: { user: { select: { id: true, email: true, full_name: true, last_login_at: true } } },
  });
}

export async function findByUser(businessId, userId, { trx } = {}) {
  return (trx ?? prisma).business_members.findFirst({ where: { business_id: businessId, user_id: userId } });
}

// Everyone in the business with their name and email: owners first, then
// admins, then agents; removed members last.
export async function listForBusiness(businessId) {
  const rows = await prisma.business_members.findMany({
    where: { business_id: businessId },
    include: { user: { select: { id: true, email: true, full_name: true, last_login_at: true } } },
    orderBy: [{ created_at: 'asc' }],
  });
  const rank = { owner: 0, admin: 1, agent: 2 };
  return rows.sort((a, b) => Number(b.is_active) - Number(a.is_active) || rank[a.role] - rank[b.role]);
}

export async function update(businessId, memberId, patch, { trx } = {}) {
  const { count } = await (trx ?? prisma).business_members.updateMany({
    where: { business_id: businessId, id: memberId },
    data: { ...patch, updated_at: new Date() },
  });
  return count > 0;
}

// Open conversations each member has (for the Team page).
export async function openAssignedCounts(businessId) {
  const rows = await prisma.$queryRaw`
    SELECT assigned_member_id AS member_id, count(*)::int AS open
    FROM conversations
    WHERE business_id = CAST(${businessId} AS uuid) AND assigned_member_id IS NOT NULL AND status <> 'resolved'
    GROUP BY assigned_member_id`;
  return Object.fromEntries(rows.map((r) => [r.member_id, r.open]));
}
