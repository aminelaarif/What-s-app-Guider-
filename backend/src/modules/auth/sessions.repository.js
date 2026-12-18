// Queries for user_sessions. We only ever store and look up the SHA-256 hash
// of the cookie token, never the token itself.
import { prisma } from '../../lib/db.js';

export function create({ userId, tokenHash, csrfToken, ip, userAgent, expiresAt }, { trx } = {}) {
  return (trx ?? prisma).user_sessions.create({
    data: {
      user_id: userId,
      token_hash: tokenHash,
      csrf_token: csrfToken,
      ip: ip ?? null,
      user_agent: userAgent?.slice(0, 500) ?? null,
      expires_at: expiresAt,
    },
  });
}

// A session is valid if it isn't revoked, isn't expired, and its user isn't disabled.
export function findValidByTokenHash(tokenHash) {
  return prisma.user_sessions.findFirst({
    where: { token_hash: tokenHash, revoked_at: null, expires_at: { gt: new Date() }, users: { disabled_at: null } },
  });
}

export async function extend(id, expiresAt) {
  await prisma.user_sessions.update({ where: { id }, data: { last_used_at: new Date(), expires_at: expiresAt } });
}

export async function revoke(id) {
  await prisma.user_sessions.updateMany({ where: { id, revoked_at: null }, data: { revoked_at: new Date() } });
}

export async function revokeAllForUserExcept(userId, keepSessionId, { trx } = {}) {
  await (trx ?? prisma).user_sessions.updateMany({
    where: { user_id: userId, id: { not: keepSessionId }, revoked_at: null },
    data: { revoked_at: new Date() },
  });
}
