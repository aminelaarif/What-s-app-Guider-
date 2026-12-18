// SQL for whatsapp_accounts and whatsapp_sessions.
// Tenant rule: every function that serves a dashboard request takes businessId first.
import { db } from '../../lib/db.js';

const WITH_SESSION = [
  'a.*',
  's.status',
  's.worker_id',
  's.last_qr_at',
  's.last_connected_at',
  's.last_disconnected_at',
  's.last_seen_at',
  's.last_error_code',
  's.last_error_message',
  's.reconnect_attempts',
  's.wwebjs_version',
];

function baseQuery() {
  return db('whatsapp_accounts as a')
    .leftJoin('whatsapp_sessions as s', 's.whatsapp_account_id', 'a.id')
    .whereNull('a.deleted_at')
    .select(WITH_SESSION);
}

export function listForBusiness(businessId) {
  return baseQuery().where('a.business_id', businessId).orderBy('a.created_at', 'asc');
}

export function findForBusiness(businessId, accountId) {
  return baseQuery().where('a.business_id', businessId).where('a.id', accountId).first();
}

// Only for gateway events: the gateway knows the account id but not the
// business. The business is looked up here, from our own database.
export function findByIdForGateway(accountId) {
  return baseQuery().where('a.id', accountId).first();
}

export async function countForBusiness(businessId) {
  const row = await db('whatsapp_accounts').where({ business_id: businessId }).whereNull('deleted_at').count('* as n').first();
  return Number(row.n);
}

export async function create(businessId, { label, authStorageRef }, { trx } = {}) {
  const q = trx ?? db;
  const [account] = await q('whatsapp_accounts').insert({ business_id: businessId, label }).returning('*');
  await q('whatsapp_sessions').insert({
    whatsapp_account_id: account.id,
    business_id: businessId,
    auth_storage_ref: authStorageRef(account.id),
  });
  return account;
}

export async function updateAccount(businessId, accountId, patch, { trx } = {}) {
  await (trx ?? db)('whatsapp_accounts').where({ business_id: businessId, id: accountId }).update(patch);
}

export async function updateSession(businessId, accountId, patch, { trx } = {}) {
  await (trx ?? db)('whatsapp_sessions').where({ business_id: businessId, whatsapp_account_id: accountId }).update(patch);
}

export async function insertConnectionEvent(businessId, accountId, row, { trx } = {}) {
  await (trx ?? db)('whatsapp_connection_events').insert({
    business_id: businessId,
    whatsapp_account_id: accountId,
    ...row,
    meta: row.meta ? JSON.stringify(row.meta) : null,
  });
}

// ---- Used by the gateway (it knows account ids, never business ids) ----

// Accounts the user wants connected, oldest first (restored in that order).
export async function listDesiredConnected() {
  const rows = await db('whatsapp_accounts')
    .where({ desired_state: 'connected', provider: 'wwebjs' })
    .whereNull('deleted_at')
    .orderBy('created_at', 'asc')
    .select('id');
  return rows.map((r) => r.id);
}

export async function getDesiredState(accountId) {
  const row = await db('whatsapp_accounts').where({ id: accountId }).whereNull('deleted_at').first('desired_state');
  return row?.desired_state ?? 'disconnected';
}

export const gatewayStore = { listDesiredConnected, getDesiredState };

// ---- Connection history ----

// Newest first, cursor = id of the last item already shown.
export async function listConnectionEvents(businessId, accountId, { cursor, limit }) {
  const q = db('whatsapp_connection_events')
    .where({ business_id: businessId, whatsapp_account_id: accountId })
    .orderBy('id', 'desc')
    .limit(limit + 1);
  if (cursor) q.where('id', '<', cursor);
  const rows = await q;
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  return { items, nextCursor: hasMore ? String(items[items.length - 1].id) : null };
}

export async function deleteConnectionEventsBefore(date) {
  return db('whatsapp_connection_events').where('created_at', '<', date).del();
}
