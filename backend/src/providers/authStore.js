// Where WhatsApp session files live, and how to delete them safely.
//
// Each account's login lives in its own folder under WA_AUTH_DIR:
//   whatsapp-web.js (LocalAuth): <WA_AUTH_DIR>/session-<accountId>
//   Baileys:                     <WA_AUTH_DIR>/baileys-<accountId>
// The two formats are different, so each provider uses its own prefix.
// That folder IS the login: anyone with a copy can use the WhatsApp account.
// It is only ever mounted in the gateway container.
import path from 'node:path';
import fs from 'node:fs/promises';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const PREFIXES = new Set(['session', 'baileys']);

export function sessionDir(baseDir, accountId, prefix = 'session') {
  if (!UUID_RE.test(accountId)) throw new Error('Invalid account id');
  if (!PREFIXES.has(prefix)) throw new Error('Invalid session prefix');
  const base = path.resolve(baseDir);
  const dir = path.resolve(base, `${prefix}-${accountId}`);
  // Defence in depth: never touch anything outside the session directory.
  if (path.dirname(dir) !== base) throw new Error('Refusing to use a path outside the session directory');
  return dir;
}

export function storageRef(accountId) {
  return `local:session-${accountId}`;
}

export async function hasSession(baseDir, accountId, prefix = 'session') {
  try {
    await fs.access(sessionDir(baseDir, accountId, prefix));
    return true;
  } catch {
    return false;
  }
}

export async function deleteSession(baseDir, accountId, prefix = 'session') {
  await fs.rm(sessionDir(baseDir, accountId, prefix), { recursive: true, force: true, maxRetries: 3, retryDelay: 500 });
}
