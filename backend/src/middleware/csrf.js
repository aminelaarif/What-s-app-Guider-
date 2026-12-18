// CSRF protection for logged-in requests that change data.
// The browser gets a CSRF token from /auth/me (or login/register) and must send
// it back in the X-CSRF-Token header. Another website can make the browser send
// our cookie, but it can't read the token, so it can't forge the header.
// Must run after requireAuth.
import { errors } from '../lib/errors.js';
import { safeEqual } from '../lib/crypto.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function requireCsrf(req, _res, next) {
  if (SAFE_METHODS.has(req.method)) return next();
  const header = req.get('x-csrf-token');
  if (!req.session || !safeEqual(header, req.session.csrf_token)) {
    return next(errors.csrf());
  }
  next();
}
