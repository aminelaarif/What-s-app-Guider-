// Business rules for authentication.
import { isUniqueViolation, transaction } from '../../lib/db.js';
import { errors } from '../../lib/errors.js';
import * as usersRepo from './users.repository.js';
import * as sessionService from './session.service.js';
import { hashPassword, verifyPassword, verifyAgainstDummy } from './password.js';
import { checkPassword } from './passwordPolicy.js';
import { createBusinessWithOwner } from '../businesses/businesses.service.js';
import * as audit from '../audit/audit.service.js';

function weakPassword(message, field) {
  return errors.validation([{ location: 'body', path: field, message }]);
}

// Creates the user, their first business (they become owner) and a session,
// all in one transaction: either everything is created or nothing is.
export async function register(input, req) {
  const problem = checkPassword(input.password, { email: input.email });
  if (problem) throw weakPassword(problem, 'password');

  // Hash before opening the transaction (it's slow and needs no database).
  const passwordHash = await hashPassword(input.password);

  try {
    return await transaction(async (trx) => {
      const user = await usersRepo.create(
        {
          email: input.email,
          passwordHash,
          fullName: input.fullName,
          preferredLanguage: input.preferredLanguage ?? input.businessDefaultLanguage ?? 'en',
        },
        { trx },
      );
      const { business } = await createBusinessWithOwner(
        {
          userId: user.id,
          input: {
            name: input.businessName,
            timezone: input.businessTimezone,
            defaultLanguage: input.businessDefaultLanguage,
          },
          req,
        },
        { trx },
      );
      const { token, session } = await sessionService.createSession(
        { userId: user.id, ip: req.ip, userAgent: req.get('user-agent') },
        { trx },
      );
      await audit.record({ actorUserId: user.id, action: 'auth.register', targetType: 'user', targetId: user.id, req }, { trx });
      return { user, business, token, session };
    });
  } catch (err) {
    // The unique index on email refused it: the email is already registered.
    if (isUniqueViolation(err, 'email')) {
      throw errors.conflict('EMAIL_TAKEN', 'An account with this email already exists.');
    }
    throw err;
  }
}

export async function login({ email, password }, req) {
  const user = await usersRepo.findByEmail(email);

  // Same generic error whether the email is unknown, the password is wrong or
  // the account is disabled, so the response doesn't reveal which accounts exist.
  const ok = user ? await verifyPassword(user.password_hash, password) : await verifyAgainstDummy(password);
  if (!user || !ok || user.disabled_at) {
    await audit.record({
      actorUserId: user?.id ?? null,
      action: 'auth.login_failed',
      targetType: 'user',
      targetId: user?.id ?? null,
      changes: { email },
      req,
    });
    throw errors.invalidCredentials();
  }

  const { token, session } = await sessionService.createSession({
    userId: user.id,
    ip: req.ip,
    userAgent: req.get('user-agent'),
  });
  await usersRepo.touchLogin(user.id);
  await audit.record({ actorUserId: user.id, action: 'auth.login', targetType: 'user', targetId: user.id, req });
  return { user, token, session };
}

export async function logout(req) {
  await sessionService.revoke(req.session.id);
  await audit.record({ actorUserId: req.user.id, action: 'auth.logout', targetType: 'user', targetId: req.user.id, req });
}

// Changing the password logs out every other browser, in case someone else had access.
export async function changePassword({ currentPassword, newPassword }, req) {
  const user = await usersRepo.findById(req.user.id);
  if (!(await verifyPassword(user.password_hash, currentPassword))) {
    throw errors.validation([{ location: 'body', path: 'currentPassword', message: 'Current password is incorrect.' }]);
  }
  const problem = checkPassword(newPassword, { email: user.email });
  if (problem) throw weakPassword(problem, 'newPassword');
  if (currentPassword === newPassword) {
    throw weakPassword('New password must be different from the current one.', 'newPassword');
  }

  const passwordHash = await hashPassword(newPassword);
  await transaction(async (trx) => {
    await usersRepo.updatePassword(user.id, passwordHash, { trx });
    await sessionService.revokeOthers(user.id, req.session.id, { trx });
    await audit.record({ actorUserId: user.id, action: 'auth.password_change', targetType: 'user', targetId: user.id, req }, { trx });
  });
}

// Profile fields the user can change themselves (name, UI language).
export async function updateMe(input, req) {
  const patch = {};
  if (input.fullName !== undefined) patch.full_name = input.fullName;
  if (input.preferredLanguage !== undefined) patch.preferred_language = input.preferredLanguage;
  if (Object.keys(patch).length === 0) return req.user;
  return usersRepo.updateProfile(req.user.id, patch);
}
