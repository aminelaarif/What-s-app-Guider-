import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { signBody, verifySignature, safeEqual } from '../../src/lib/hmac.js';

const SECRET = 'a'.repeat(64);

describe('webhook signatures', () => {
  it('signs timestamp.body with HMAC-SHA256', () => {
    const expected = createHmac('sha256', SECRET).update('1766058000.{"a":1}').digest('hex');
    assert.equal(signBody(SECRET, 1766058000, '{"a":1}'), `sha256=${expected}`);
  });

  it('verifies a fresh, untouched request', () => {
    const now = Date.now();
    const ts = Math.floor(now / 1000);
    const sig = signBody(SECRET, ts, '{"x":1}');
    assert.equal(verifySignature(SECRET, { timestamp: ts, signature: sig, rawBody: '{"x":1}', now }), true);
  });

  it('rejects a changed body, a wrong secret and an old timestamp', () => {
    const now = Date.now();
    const ts = Math.floor(now / 1000);
    const sig = signBody(SECRET, ts, '{"x":1}');
    assert.equal(verifySignature(SECRET, { timestamp: ts, signature: sig, rawBody: '{"x":2}', now }), false);
    assert.equal(verifySignature('b'.repeat(64), { timestamp: ts, signature: sig, rawBody: '{"x":1}', now }), false);
    const old = ts - 301;
    assert.equal(verifySignature(SECRET, { timestamp: old, signature: signBody(SECRET, old, '{}'), rawBody: '{}', now }), false);
    assert.equal(verifySignature(SECRET, { timestamp: 'abc', signature: sig, rawBody: '{"x":1}', now }), false);
  });

  it('compares safely, including different lengths and missing values', () => {
    assert.equal(safeEqual('abc', 'abc'), true);
    assert.equal(safeEqual('abc', 'abcd'), false);
    assert.equal(safeEqual(undefined, 'abc'), false);
  });
});
