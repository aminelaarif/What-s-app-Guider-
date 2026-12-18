// SQL for the users table. Users are global (not tied to one business).
import { db } from '../../lib/db.js';

export async function findById(id, { trx } = {}) {
  return (trx ?? db)('users').where({ id }).whereNull('disabled_at').first();
}

export async function findByEmail(email, { trx } = {}) {
  // email is citext, so this comparison is case-insensitive.
  return (trx ?? db)('users').where({ email }).first();
}

export async function create({ email, passwordHash, fullName, preferredLanguage }, { trx } = {}) {
  const [user] = await (trx ?? db)('users')
    .insert({ email, password_hash: passwordHash, full_name: fullName, preferred_language: preferredLanguage })
    .returning('*');
  return user;
}

export async function updatePassword(id, passwordHash, { trx } = {}) {
  await (trx ?? db)('users').where({ id }).update({ password_hash: passwordHash });
}

export async function touchLogin(id, { trx } = {}) {
  await (trx ?? db)('users').where({ id }).update({ last_login_at: db.fn.now() });
}

export async function updateProfile(id, patch, { trx } = {}) {
  const [user] = await (trx ?? db)('users').where({ id }).update(patch).returning('*');
  return user;
}
