// Queries for whatsapp_accounts and whatsapp_sessions.
// Tenant rule: every function that serves a dashboard request takes businessId first.
import { prisma } from '../../lib/db.js';

// Session columns shown next to the account (the row looks like the old JOIN).
const SESSION_FIELDS = {
  status: true,
  worker_id: true,
  last_qr_at: true,
  last_connected_at: true,
  last_disconnected_at: true,
  last_seen_at: true,
  last_error_code: true,
  last_error_message: true,
  reconnect_attempts: true,
  wwebjs_version: true,
};
const EMPTY_SESSION = Object.fromEntries(Object.keys(SESSION_FIELDS).map((k) => [k, null]));

function flatten(account) {
  if (!account) return undefined;
  const { whatsapp_sessions: sessions, ...rest } = account;
  return { ...rest, ...EMPTY_SESSION, ...(sessions?.[0] ?? {}) };
}

function findAccounts(where, options = {}) {
  return prisma.whatsapp_accounts.findMany({
    where: { ...where, deleted_at: null },
    include: { whatsapp_sessions: { select: SESSION_FIELDS } },
    ...options,
  });
}

export async function listForBusiness(businessId) {
  return (await findAccounts({ business_id: businessId }, { orderBy: { created_at: 'asc' } })).map(flatten);
}

export async function findForBusiness(businessId, accountId) {
  return flatten((await findAccounts({ business_id: businessId, id: accountId }))[0]);
}

// Only for gateway events: the gateway knows the account id but not the
// business. The business is looked up here, from our own database.
export async function findByIdForGateway(accountId) {
  return flatten((await findAccounts({ id: accountId }))[0]);
}

export function countForBusiness(businessId) {
  return prisma.whatsapp_accounts.count({ where: { business_id: businessId, deleted_at: null } });
}

export async function create(businessId, { label, authStorageRef }, { trx } = {}) {
  const run = async (q) => {
    const account = await q.whatsapp_accounts.create({ data: { business_id: businessId, label } });
    await q.whatsapp_sessions.create({
      data: { whatsapp_account_id: account.id, business_id: businessId, auth_storage_ref: authStorageRef(account.id) },
    });
    return account;
  };
  return trx ? run(trx) : prisma.$transaction(run);
}

// "Remove" keeps the row (old conversations still point to it) but hides it
// everywhere. The phone number becomes free to be connected again.
export async function softDelete(businessId, accountId) {
  await prisma.whatsapp_accounts.updateMany({
    where: { business_id: businessId, id: accountId, deleted_at: null },
    data: { deleted_at: new Date(), desired_state: 'disconnected' },
  });
}

export async function updateAccount(businessId, accountId, patch, { trx } = {}) {
  await (trx ?? prisma).whatsapp_accounts.updateMany({ where: { business_id: businessId, id: accountId }, data: patch });
}

export async function updateSession(businessId, accountId, patch, { trx } = {}) {
  await (trx ?? prisma).whatsapp_sessions.updateMany({
    where: { business_id: businessId, whatsapp_account_id: accountId },
    data: patch,
  });
}

export async function insertConnectionEvent(businessId, accountId, row, { trx } = {}) {
  await (trx ?? prisma).whatsapp_connection_events.create({
    data: { business_id: businessId, whatsapp_account_id: accountId, ...row, meta: row.meta ?? undefined },
  });
}

// ---- Used by the gateway (it knows account ids, never business ids) ----

// Accounts the user wants connected, oldest first (restored in that order).
// provider 'wwebjs' in the database means "linked by QR code" (an unofficial
// WhatsApp Web client), whichever library the gateway uses: Baileys or
// whatsapp-web.js. The official Cloud API will get its own value.
export async function listDesiredConnected() {
  const rows = await prisma.whatsapp_accounts.findMany({
    where: { desired_state: 'connected', provider: 'wwebjs', deleted_at: null },
    orderBy: { created_at: 'asc' },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

export async function getDesiredState(accountId) {
  const row = await prisma.whatsapp_accounts.findFirst({
    where: { id: accountId, deleted_at: null },
    select: { desired_state: true },
  });
  return row?.desired_state ?? 'disconnected';
}

export const gatewayStore = { listDesiredConnected, getDesiredState };

// ---- Connection history ----

// Newest first, cursor = id of the last item already shown.
export async function listConnectionEvents(businessId, accountId, { cursor, limit }) {
  const rows = await prisma.whatsapp_connection_events.findMany({
    where: {
      business_id: businessId,
      whatsapp_account_id: accountId,
      ...(cursor ? { id: { lt: BigInt(cursor) } } : {}),
    },
    orderBy: { id: 'desc' },
    take: limit + 1,
  });
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  return { items, nextCursor: hasMore ? String(items[items.length - 1].id) : null };
}

export async function deleteConnectionEventsBefore(date) {
  const { count } = await prisma.whatsapp_connection_events.deleteMany({ where: { created_at: { lt: date } } });
  return count;
}
