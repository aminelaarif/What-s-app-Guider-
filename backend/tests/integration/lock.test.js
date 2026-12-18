import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupTestApp } from '../helpers/testApp.js';
import { acquireLock, releaseLock, renewLock } from '../../src/lib/lock.js';

let t;
before(async () => { t = await setupTestApp(); await t.reset(); });
after(async () => { await t.close(); });

describe('Redis lock', () => {
  it('only one owner can hold it; only the owner can renew or release it', async () => {
    const key = 'test:lock';
    assert.equal(await acquireLock(t.redis, key, 'gw-1', 5000), true);
    assert.equal(await acquireLock(t.redis, key, 'gw-1', 5000), true, 're-acquire by owner');
    assert.equal(await acquireLock(t.redis, key, 'gw-2', 5000), false);
    assert.equal(await renewLock(t.redis, key, 'gw-2', 5000), false);
    assert.equal(await releaseLock(t.redis, key, 'gw-2'), false);
    assert.equal(await renewLock(t.redis, key, 'gw-1', 5000), true);
    assert.equal(await releaseLock(t.redis, key, 'gw-1'), true);
    assert.equal(await acquireLock(t.redis, key, 'gw-2', 5000), true);
  });

  it('expires if the owner stops renewing it', async () => {
    const key = 'test:lock2';
    await acquireLock(t.redis, key, 'gw-1', 100);
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(await acquireLock(t.redis, key, 'gw-2', 5000), true);
  });
});
