// Requests that send a body must be JSON. HTML forms on other websites can't
// send JSON without the browser asking our permission first (CORS preflight),
// so this also blocks "login CSRF" on routes that run before a session exists.
import { errors } from '../lib/errors.js';

const METHODS_WITH_BODY = new Set(['POST', 'PUT', 'PATCH']);

export function requireJson(req, _res, next) {
  if (METHODS_WITH_BODY.has(req.method) && !req.is('application/json')) {
    return next(errors.unsupportedMediaType());
  }
  next();
}
