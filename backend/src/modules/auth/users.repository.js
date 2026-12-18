// Queries for the users table. Users are global (not tied to one business).
import { prisma } from '../../lib/db.js';

export function findById(id, { trx } = {}) {
  return (trx ?? prisma).users.findFirst({ where: { id, disabled_at: null } });
}

export function findByEmail(email, { trx } = {}) {
  // email is citext, so this comparison is case-insensitive.
  return (trx ?? prisma).users.findUnique({ where: { email } });
}

export function create({ email, passwordHash, fullName, preferredLanguage }, { trx } = {}) {
  return (trx ?? prisma).users.create({
    data: { email, password_hash: passwordHash, full_name: fullName, preferred_language: preferredLanguage },
  });
}

export async function updatePassword(id, passwordHash, { trx } = {}) {
  await (trx ?? prisma).users.update({ where: { id }, data: { password_hash: passwordHash } });
}

export async function touchLogin(id, { trx } = {}) {
  await (trx ?? prisma).users.update({ where: { id }, data: { last_login_at: new Date() } });
}

export function updateProfile(id, patch, { trx } = {}) {
  return (trx ?? prisma).users.update({ where: { id }, data: patch });
}
