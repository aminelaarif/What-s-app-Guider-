// Where WhatsApp session files live, and how to delete them safely.
//
// LocalAuth keeps each account's login in <WA_AUTH_DIR>/session-<accountId>.
// That folder IS the login: anyone with a copy can use the WhatsApp account.
// It is only ever mounted in the gateway container.
import path from 'node:path';
import fs from 'node:fs/promises';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function sessionDir(baseDir, accountId) {
  if (!UUID_RE.test(accountId)) throw new Error('Invalid account id');
  const base = path.resolve(baseDir);
  const dir = path.resolve(base, `session-${accountId}`);
  // Defence in depth: never touch anything outside the session directory.
  if (path.dirname(dir) !== base) throw new Error('Refusing to use a path outside the session directory');
  return dir;
}

export function storageRef(accountId) {
  return `local:session-${accountId}`;
}

export async function hasSession(baseDir, accountId) {
  try {
    await fs.access(sessionDir(baseDir, accountId));
    return true;
  } catch {
    return false;
  }
}

export async function deleteSession(baseDir, accountId) {
  await fs.rm(sessionDir(baseDir, accountId), { recursive: true, force: true, maxRetries: 3, retryDelay: 500 });
}

// Chromium leaves SingletonLock/Socket/Cookie in the profile folder while it runs.
// If the container was killed (out of memory, docker kill, power cut) they stay
// behind, and the next Chromium refuses to open the profile ("already in use")
// because the container keeps the same hostname. Only one Chromium per account
// ever runs (Redis lock), so leftovers are always stale: remove them before start.
const CHROMIUM_LOCKS = ['SingletonLock', 'SingletonSocket', 'SingletonCookie'];

export async function clearStaleBrowserLocks(baseDir, accountId) {
  const dir = sessionDir(baseDir, accountId);
  await Promise.allSettled(CHROMIUM_LOCKS.map((name) => fs.rm(path.join(dir, name), { force: true })));
}
