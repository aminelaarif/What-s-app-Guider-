// Reads the session cookie, finds the matching session and user, and puts
// them on req.session / req.user. Responds 401 if there's no valid session.
import { errors } from '../lib/errors.js';
import { SESSION_COOKIE, sessionCookieOptions } from '../modules/auth/session.cookie.js';
import * as sessionService from '../modules/auth/session.service.js';

export async function requireAuth(req, res, next) {
  const token = req.cookies?.[SESSION_COOKIE];
  if (!token) return next(errors.unauthenticated());

  const found = await sessionService.resolve(token);
  if (!found) {
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    return next(errors.unauthenticated());
  }
  // Sliding expiry: the session was extended, so extend the cookie too.
  if (found.extended) res.cookie(SESSION_COOKIE, token, sessionCookieOptions());

  req.session = found.session;
  req.user = found.user;
  next();
}
