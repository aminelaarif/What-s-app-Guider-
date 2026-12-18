import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomToken, sha256, safeEqual } from '../../src/lib/crypto.js';
import { makeSlug } from '../../src/modules/businesses/businesses.service.js';
import { redact } from '../../src/modules/audit/audit.service.js';

describe('crypto helpers', () => {
  it('randomToken is URL-safe and unique', () => {
    const a = randomToken();
    assert.match(a, /^[A-Za-z0-9_-]{43}$/);
    assert.notEqual(a, randomToken());
  });
  it('sha256 is a stable 64-char hex digest', () => {
    assert.equal(sha256('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
  it('safeEqual compares correctly, including different lengths and non-strings', () => {
    assert.equal(safeEqual('abc', 'abc'), true);
    assert.equal(safeEqual('abc', 'abd'), false);
    assert.equal(safeEqual('abc', 'abcd'), false);
    assert.equal(safeEqual(undefined, 'abc'), false);
  });
});

describe('makeSlug', () => {
  it('builds a readable slug with a random suffix', () => {
    assert.match(makeSlug('Padel Club Lac 2'), /^padel-club-lac-2-[0-9a-f]{6}$/);
    assert.match(makeSlug('Café Étoile'), /^cafe-etoile-[0-9a-f]{6}$/);
  });
  it('falls back for names without Latin letters', () => {
    assert.match(makeSlug('مطعم الياسمين'), /^business-[0-9a-f]{6}$/);
  });
});

describe('audit redact', () => {
  it('hides secret-looking keys at any depth', () => {
    assert.deepEqual(redact({ email: 'a@b.c', password: 'x', nested: { apiToken: 'y', ok: 1 } }), {
      email: 'a@b.c',
      password: '[redacted]',
      nested: { apiToken: '[redacted]', ok: 1 },
    });
  });
});
