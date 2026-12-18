// Session cookie settings in one place.
import { isProduction } from '../../config/env.js';

export const SESSION_COOKIE = 'sid';
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days, renewed while the user is active

export const sessionCookieOptions = () => ({
  httpOnly: true, // JavaScript in the page can't read it (protects against XSS token theft)
  secure: isProduction, // HTTPS only in production
  sameSite: 'lax', // not sent on cross-site POSTs (first line of CSRF defence)
  path: '/',
  maxAge: SESSION_TTL_MS,
});
