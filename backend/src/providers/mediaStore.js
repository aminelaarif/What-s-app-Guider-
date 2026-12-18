// Where downloaded media (photos, voice notes, documents) is kept.
//
//   <MEDIA_DIR>/<accountId>/<random uuid>
//
// The gateway writes here; the API mounts the same volume read-only and
// serves files only after checking the member's business. Files are named by
// random ids, never by the customer's file name, so a file name can't be used
// to reach another folder. The database keeps "storage keys" (accountId/uuid).
import path from 'node:path';
import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const UUID_RE = new RegExp(`^${UUID}$`, 'i');
const STORAGE_KEY_RE = new RegExp(`^(${UUID})/(${UUID})$`, 'i');

export class MediaTooLargeError extends Error {}

export function mediaPath(baseDir, storageKey) {
  if (!STORAGE_KEY_RE.test(storageKey ?? '')) throw new Error('Invalid media storage key');
  const base = path.resolve(baseDir);
  const file = path.resolve(base, storageKey);
  // Defence in depth: the file must sit exactly two levels under the media folder.
  if (path.dirname(path.dirname(file)) !== base) throw new Error('Refusing a path outside the media directory');
  return file;
}

// Saves a file for an account and returns its storage key.
export async function saveMedia(baseDir, accountId, buffer, { maxBytes }) {
  if (!UUID_RE.test(accountId ?? '')) throw new Error('Invalid account id');
  if (!Buffer.isBuffer(buffer)) throw new Error('Media must be a Buffer');
  if (maxBytes && buffer.length > maxBytes) throw new MediaTooLargeError(`File is larger than ${maxBytes} bytes`);
  const storageKey = `${accountId.toLowerCase()}/${randomUUID()}`;
  const file = mediaPath(baseDir, storageKey);
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o750 });
  await fs.writeFile(file, buffer, { mode: 0o640, flag: 'wx' }); // wx: never overwrite
  return storageKey;
}

// Deletes files last modified before `cutoff` (a Date). Returns how many.
export async function deleteMediaOlderThan(baseDir, cutoff) {
  let deleted = 0;
  let accounts;
  try {
    accounts = await fs.readdir(baseDir, { withFileTypes: true });
  } catch (err) {
    if (err.code === 'ENOENT') return 0;
    throw err;
  }
  for (const dir of accounts) {
    if (!dir.isDirectory() || !UUID_RE.test(dir.name)) continue;
    const accountDir = path.join(baseDir, dir.name);
    for (const name of await fs.readdir(accountDir)) {
      if (!UUID_RE.test(name)) continue;
      const file = path.join(accountDir, name);
      const stat = await fs.stat(file).catch(() => null);
      if (stat?.isFile() && stat.mtime < cutoff) {
        await fs.rm(file, { force: true });
        deleted += 1;
      }
    }
  }
  return deleted;
}
