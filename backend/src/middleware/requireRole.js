// Allows the request only if the member has one of the given roles.
// Must run after requireMembership. Roles: owner > admin > agent.
import { errors } from '../lib/errors.js';

export function requireRole(...allowed) {
  return (req, _res, next) => {
    if (!req.membership || !allowed.includes(req.membership.role)) {
      return next(errors.forbidden());
    }
    next();
  };
}
