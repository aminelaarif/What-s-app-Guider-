import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { sessionDir, storageRef } from '../../src/providers/authStore.js';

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
});
