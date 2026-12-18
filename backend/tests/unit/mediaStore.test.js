import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { saveMedia, mediaPath, deleteMediaOlderThan, MediaTooLargeError } from '../../src/providers/mediaStore.js';

const ACCOUNT = '7d3e4f60-1b2c-4d5e-8f9a-0b1c2d3e4f50';
let dir;
before(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), 'media-')); });
after(async () => { await fs.rm(dir, { recursive: true, force: true }); });

describe('mediaStore', () => {
  it('saves under a random name in the account folder', async () => {
    const key = await saveMedia(dir, ACCOUNT, Buffer.from('hello'), { maxBytes: 100 });
    assert.match(key, new RegExp(`^${ACCOUNT}/[0-9a-f-]{36}$`));
    assert.equal(await fs.readFile(mediaPath(dir, key), 'utf8'), 'hello');
    const other = await saveMedia(dir, ACCOUNT, Buffer.from('hello'), { maxBytes: 100 });
    assert.notEqual(other, key, 'two files never share a name');
  });

  it('refuses files over the size limit', async () => {
    await assert.rejects(saveMedia(dir, ACCOUNT, Buffer.alloc(101), { maxBytes: 100 }), MediaTooLargeError);
  });

  it('refuses bad account ids and storage keys (no path tricks)', async () => {
    await assert.rejects(saveMedia(dir, '../etc', Buffer.from('x'), { maxBytes: 100 }), /Invalid account id/);
    for (const key of ['../../etc/passwd', `${ACCOUNT}/../../x`, `${ACCOUNT}/file.pdf`, '', null]) {
      assert.throws(() => mediaPath(dir, key), /Invalid media storage key/);
    }
  });

  it('deletes only files older than the cutoff', async () => {
    const oldKey = await saveMedia(dir, ACCOUNT, Buffer.from('old'), { maxBytes: 100 });
    const newKey = await saveMedia(dir, ACCOUNT, Buffer.from('new'), { maxBytes: 100 });
    const longAgo = new Date(Date.now() - 100 * 24 * 3600_000);
    await fs.utimes(mediaPath(dir, oldKey), longAgo, longAgo);
    const deleted = await deleteMediaOlderThan(dir, new Date(Date.now() - 90 * 24 * 3600_000));
    assert.equal(deleted, 1);
    await assert.rejects(fs.access(mediaPath(dir, oldKey)));
    await fs.access(mediaPath(dir, newKey));
  });

  it('copes with a missing media folder', async () => {
    assert.equal(await deleteMediaOlderThan(path.join(dir, 'missing'), new Date()), 0);
  });
});
