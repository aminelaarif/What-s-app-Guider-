// Password hashing with argon2id, the current recommendation for storing
// passwords. Hashing is deliberately slow and memory-hungry, which makes
// guessing passwords from a stolen database very expensive.
import argon2 from 'argon2';

export function hashPassword(password) {
  return argon2.hash(password, { type: argon2.argon2id });
}

export async function verifyPassword(hash, password) {
  try {
    return await argon2.verify(hash, password);
  } catch {
    return false;
  }
}

// Used when the email doesn't exist: we still run a verification so the
// response takes the same time, and attackers can't discover which emails
// have accounts by measuring response times.
let dummyHash;
export async function verifyAgainstDummy(password) {
  dummyHash ??= await hashPassword('dummy-password-for-timing');
  await verifyPassword(dummyHash, password);
  return false;
}
