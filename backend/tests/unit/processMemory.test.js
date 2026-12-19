import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { processTreeMemoryMb } from '../../src/providers/processMemory.js';

describe('processTreeMemoryMb', { skip: process.platform !== 'linux' }, () => {
  it('returns null without a process id', async () => {
    assert.equal(await processTreeMemoryMb(undefined), null);
  });
  it('counts a process and its children', async () => {
    const alone = await processTreeMemoryMb(process.pid);
    assert.ok(alone > 0);
    const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 5000)']);
    await once(child, 'spawn');
    await new Promise((r) => setTimeout(r, 300));
    try {
      const withChild = await processTreeMemoryMb(process.pid);
      assert.ok(withChild > alone, `${withChild} MB should be more than ${alone} MB`);
    } finally {
      child.kill();
    }
  });
});
