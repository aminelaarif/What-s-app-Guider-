import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { clearStaleBrowserLocks, sessionDir, storageRef } from '../../src/providers/authStore.js';

describe('authStore', () => {
  const id = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
  it('builds the LocalAuth session folder path', () => {
    assert.equal(sessionDir('/data/wwebjs-auth', id), `/data/wwebjs-auth/session-${id}`);
    assert.equal(storageRef(id), `local:session-${id}`);
  });
  it('refuses anything that is not a UUID (no path tricks)', () => {
    assert.throws(() => sessionDir('/data/wwebjs-auth', '../etc'));
    assert.throws(() => sessionDir('/data/wwebjs-auth', `${id}/../../x`));
    assert.throws(() => sessionDir('/data/wwebjs-auth', ''));
  });
  it('removes stale Chromium lock files but keeps the login', async () => {
    const base = await fs.mkdtemp(path.join(os.tmpdir(), 'wa-auth-'));
    const dir = sessionDir(base, id);
    await fs.mkdir(path.join(dir, 'Default'), { recursive: true });
    await fs.writeFile(path.join(dir, 'Default', 'Cookies'), 'x');
    // Chromium's SingletonLock is a symlink to "<hostname>-<pid>", usually dangling.
    await fs.symlink('old-host-123', path.join(dir, 'SingletonLock'));
    await fs.writeFile(path.join(dir, 'SingletonCookie'), 'x');
    await clearStaleBrowserLocks(base, id);
    const left = await fs.readdir(dir);
    assert.deepEqual(left, ['Default']);
    await fs.access(path.join(dir, 'Default', 'Cookies'));
    await fs.rm(base, { recursive: true, force: true });
  });
  it('does nothing when there is no session folder yet', async () => {
    await clearStaleBrowserLocks(path.join(os.tmpdir(), 'wa-auth-missing'), id);
  });
});
