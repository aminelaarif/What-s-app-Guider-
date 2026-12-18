// The tenant gate. Takes :businessId from the URL, checks the logged-in user is
// an active member of that business, and sets req.business + req.membership.
//
// Non-members get 404 (not 403), so the API never confirms that a business ID
// exists to someone outside it. Everything after this middleware must use
// req.business.id, never an ID from the request body.
import { errors } from '../lib/errors.js';
import * as businessesRepo from '../modules/businesses/businesses.repository.js';
import * as membersRepo from '../modules/businesses/members.repository.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function requireMembership(req, _res, next) {
  const { businessId } = req.params;
  if (!UUID_RE.test(businessId ?? '')) return next(errors.notFound('Business'));

  const membership = await membersRepo.findActiveMembership(businessId, req.user.id);
  if (!membership) return next(errors.notFound('Business'));

  const business = await businessesRepo.findById(businessId);
  if (!business) return next(errors.notFound('Business'));

  req.business = business;
  req.membership = membership;
  next();
}
