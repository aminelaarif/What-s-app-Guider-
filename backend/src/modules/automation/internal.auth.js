// Two checks on every internal call (n8n → API), docs/03 §10:
//
// 1. Authorization: Bearer <N8N_INTERNAL_API_KEY>: proves the caller is our n8n.
//    The previous key is accepted too, so the key can be rotated without downtime.
// 2. X-Context-Token: a short-lived token the API issued with ONE event. It says
//    which business and conversation n8n may act on. The business is taken only
//    from this token, never from the request body or URL.
import { env } from '../../config/env.js';
import { AppError } from '../../lib/errors.js';
import { safeEqual } from '../../lib/hmac.js';
import { verifyContextToken } from '../../lib/contextToken.js';
import * as businessesRepo from '../businesses/businesses.repository.js';

const unauthorized = (code, message) => new AppError(401, code, message);

export function requireInternalKey(req, _res, next) {
  const match = /^Bearer (.+)$/.exec(req.get('Authorization') ?? '');
  const key = match?.[1] ?? '';
  // Both comparisons always run, so timing doesn't reveal which key matched.
  const current = safeEqual(key, env.N8N_INTERNAL_API_KEY);
  const previous = env.N8N_INTERNAL_API_KEY_PREVIOUS ? safeEqual(key, env.N8N_INTERNAL_API_KEY_PREVIOUS) : false;
  if (!match || !(current || previous)) return next(unauthorized('INVALID_API_KEY', 'Missing or invalid internal API key.'));
  next();
}

export async function requireContextToken(req, _res, next) {
  try {
    const claims = verifyContextToken(env.CONTEXT_TOKEN_SECRET, req.get('X-Context-Token'));
    if (!claims) return next(unauthorized('INVALID_CONTEXT_TOKEN', 'Missing, invalid or expired context token.'));
    // A deleted business loses its automation at once, even with a valid token.
    const business = await businessesRepo.findById(claims.bus);
    if (!business) return next(unauthorized('INVALID_CONTEXT_TOKEN', 'Missing, invalid or expired context token.'));
    req.ctx = { businessId: claims.bus, conversationId: claims.conv, customerId: claims.cust ?? null, eventId: claims.evt ?? null, business };
    next();
  } catch (err) {
    next(err);
  }
}
