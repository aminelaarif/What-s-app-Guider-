// Creates and resolves login sessions.
import { randomToken, sha256 } from '../../lib/crypto.js';
import * as sessionsRepo from './sessions.repository.js';
import * as usersRepo from './users.repository.js';
import { SESSION_TTL_MS } from './session.cookie.js';

// Don't write to the database on every request: only extend the session when
// it hasn't been extended for this long.
const EXTEND_AFTER_MS = 5 * 60 * 1000;

// Returns { token, session }. The token goes in the cookie; only its hash is stored.
export async function createSession({ userId, ip, userAgent }, { trx } = {}) {
  const token = randomToken();
  const session = await sessionsRepo.create(
    {
      userId,
      tokenHash: sha256(token),
      csrfToken: randomToken(),
      ip,
      userAgent,
      expiresAt: new Date(Date.now() + SESSION_TTL_MS),
    },
    { trx },
  );
  return { token, session };
}

// Returns { session, user, extended } or null if the token isn't valid.
export async function resolve(token) {
  if (typeof token !== 'string' || token.length > 100) return null;
  const session = await sessionsRepo.findValidByTokenHash(sha256(token));
  if (!session) return null;
  const user = await usersRepo.findById(session.user_id);
  if (!user) return null;

  let extended = false;
  if (Date.now() - new Date(session.last_used_at).getTime() > EXTEND_AFTER_MS) {
    await sessionsRepo.extend(session.id, new Date(Date.now() + SESSION_TTL_MS));
    extended = true;
  }
  return { session, user, extended };
}

export const revoke = (sessionId) => sessionsRepo.revoke(sessionId);
export const revokeOthers = (userId, keepSessionId, opts) => sessionsRepo.revokeAllForUserExcept(userId, keepSessionId, opts);
