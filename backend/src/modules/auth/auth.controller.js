// HTTP layer for auth: cookies in and out, JSON responses.
import * as authService from './auth.service.js';
import * as businessesRepo from '../businesses/businesses.repository.js';
import { toMembershipDto, toBusinessDto } from '../businesses/businesses.serializers.js';
import { SESSION_COOKIE, sessionCookieOptions } from './session.cookie.js';

export function toUserDto(u) {
  return {
    id: u.id,
    email: u.email,
    fullName: u.full_name,
    preferredLanguage: u.preferred_language,
    createdAt: u.created_at,
  };
}

async function meBody(user, session) {
  const memberships = await businessesRepo.listForUser(user.id);
  return {
    user: toUserDto(user),
    memberships: memberships.map(toMembershipDto),
    // The dashboard sends this back in the X-CSRF-Token header.
    csrfToken: session.csrf_token,
  };
}

export async function register(req, res) {
  const { user, business, token, session } = await authService.register(req.body, req);
  res.cookie(SESSION_COOKIE, token, sessionCookieOptions());
  res.status(201).json({ ...(await meBody(user, session)), business: toBusinessDto(business) });
}

export async function login(req, res) {
  const { user, token, session } = await authService.login(req.body, req);
  res.cookie(SESSION_COOKIE, token, sessionCookieOptions());
  res.json(await meBody(user, session));
}

export async function logout(req, res) {
  await authService.logout(req);
  res.clearCookie(SESSION_COOKIE, { path: '/' });
  res.status(204).end();
}

export async function me(req, res) {
  res.json(await meBody(req.user, req.session));
}

export async function changePassword(req, res) {
  await authService.changePassword(req.body, req);
  res.status(204).end();
}

export async function updateMe(req, res) {
  const user = await authService.updateMe(req.body, req);
  res.json(await meBody(user, req.session));
}
