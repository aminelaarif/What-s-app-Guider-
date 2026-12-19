import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createWatchdog } from '../../src/providers/watchdog.js';

const quiet = { warn() {}, debug() {} };

function setup() {
  const restarts = [];
  const watchdog = createWatchdog({
    maxMemoryMb: 1000,
    logger: quiet,
    onHealthy: async () => {},
    onRestartNeeded: async (id, reason) => restarts.push(reason),
  });
  let memoryMb = 500;
  const client = { healthCheck: async () => true, memoryUsageMb: async () => memoryMb };
  return { watchdog, client, restarts, setMemory: (mb) => { memoryMb = mb; } };
}

describe('watchdog memory limit', () => {
  it('ignores a short spike above the limit', async () => {
    const { watchdog, client, restarts, setMemory } = setup();
    setMemory(1800);
    await watchdog.check('a', client);
    await watchdog.check('a', client);
    setMemory(600); // back to normal: the count starts again
    await watchdog.check('a', client);
    setMemory(1800);
    await watchdog.check('a', client);
    await watchdog.check('a', client);
    assert.deepEqual(restarts, []);
  });
  it('restarts after 3 checks in a row above the limit', async () => {
    const { watchdog, client, restarts, setMemory } = setup();
    setMemory(1800);
    for (let i = 0; i < 3; i += 1) await watchdog.check('a', client);
    assert.deepEqual(restarts, ['MEMORY_LIMIT']);
  });
});
