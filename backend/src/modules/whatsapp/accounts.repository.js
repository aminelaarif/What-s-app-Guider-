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
