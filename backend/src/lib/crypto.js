// Small crypto helpers. Uses only Node's built-in crypto module.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

// 32 random bytes = 256 bits, URL-safe text. Impossible to guess.
export function randomToken(bytes = 32) {
  return randomBytes(bytes).toString('base64url');
}

export function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

// Compares two strings in constant time, so an attacker can't learn a secret
// one character at a time by measuring how long the comparison takes.
export function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}
