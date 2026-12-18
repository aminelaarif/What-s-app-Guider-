// Context tokens: what lets n8n act on ONE conversation, for a short time.
//
// A compact JWT (HS256) signed with CONTEXT_TOKEN_SECRET, issued per event:
//   { bus: businessId, conv: conversationId, cust: customerId, evt: eventId, iat, exp }
// The internal API takes the business and conversation only from a valid
// token, never from the request body. Built with node:crypto to avoid a
// dependency for ~40 lines; the format is standard JWT, so n8n or jwt.io can read it.
import { createHmac } from 'node:crypto';
import { safeEqual } from './hmac.js';

const HEADER = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
export const CONTEXT_TOKEN_TTL_SECONDS = 15 * 60;

const sign = (secret, data) => createHmac('sha256', secret).update(data).digest('base64url');

export function issueContextToken(secret, { businessId, conversationId, customerId, eventId }, { ttlSeconds = CONTEXT_TOKEN_TTL_SECONDS, now = Date.now() } = {}) {
  const iat = Math.floor(now / 1000);
  const payload = Buffer.from(JSON.stringify({
    bus: businessId, conv: conversationId, cust: customerId, evt: eventId, iat, exp: iat + ttlSeconds,
  })).toString('base64url');
  return `${HEADER}.${payload}.${sign(secret, `${HEADER}.${payload}`)}`;
}

// Returns the claims, or null if the token is malformed, forged, uses another
// algorithm, or has expired.
export function verifyContextToken(secret, token, { now = Date.now() } = {}) {
  if (typeof token !== 'string' || token.length > 2048) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, payload, signature] = parts;
  // Only our exact header is accepted: no "alg: none", no algorithm switching.
  if (!safeEqual(header, HEADER)) return null;
  if (!safeEqual(signature, sign(secret, `${header}.${payload}`))) return null;
  let claims;
  try {
    claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!claims || typeof claims.exp !== 'number' || claims.exp <= Math.floor(now / 1000)) return null;
  if (typeof claims.bus !== 'string' || typeof claims.conv !== 'string') return null;
  return claims;
}
