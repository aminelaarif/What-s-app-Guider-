import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { backoffDelay } from '../../src/providers/backoff.js';

describe('backoffDelay', () => {
  it('waits longer after each failed attempt, then stays at 15 minutes', () => {
    assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 20].map((n) => backoffDelay(n)), [5000, 15000, 45000, 120000, 300000, 900000, 900000, 900000]);
  });
  it('treats invalid input as the first attempt', () => {
    assert.equal(backoffDelay(0), 5000);
    assert.equal(backoffDelay(undefined), 5000);
  });
  it('accepts a custom schedule (used by tests)', () => {
    assert.equal(backoffDelay(2, [10, 20]), 20);
    assert.equal(backoffDelay(5, [10, 20]), 20);
  });
});
