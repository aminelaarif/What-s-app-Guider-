// SQL for user_sessions. We only ever store and look up the SHA-256 hash of
// the cookie token, never the token itself.
import { db } from '../../lib/db.js';

export async function create({ userId, tokenHash, csrfToken, ip, userAgent, expiresAt }, { trx } = {}) {
  const [session] = await (trx ?? db)('user_sessions')
    .insert({
      user_id: userId,
      token_hash: tokenHash,
      csrf_token: csrfToken,
      ip,
      user_agent: userAgent?.slice(0, 500),
      expires_at: expiresAt,
    })
    .returning('*');
  return session;
}

// A session is valid if it isn't revoked, isn't expired, and its user isn't disabled.
export async function findValidByTokenHash(tokenHash) {
  return db('user_sessions as s')
    .join('users as u', 'u.id', 's.user_id')
    .where('s.token_hash', tokenHash)
    .whereNull('s.revoked_at')
    .where('s.expires_at', '>', db.fn.now())
    .whereNull('u.disabled_at')
    .select('s.*')
    .first();
}

export async function extend(id, expiresAt) {
  await db('user_sessions').where({ id }).update({ last_used_at: db.fn.now(), expires_at: expiresAt });
}

export async function revoke(id) {
  await db('user_sessions').where({ id }).whereNull('revoked_at').update({ revoked_at: db.fn.now() });
}

export async function revokeAllForUserExcept(userId, keepSessionId, { trx } = {}) {
  await (trx ?? db)('user_sessions')
    .where({ user_id: userId })
    .whereNot({ id: keepSessionId })
    .whereNull('revoked_at')
    .update({ revoked_at: db.fn.now() });
}
