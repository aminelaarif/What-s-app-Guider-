import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { checkPassword } from '../../src/modules/auth/passwordPolicy.js';

describe('checkPassword', () => {
  it('accepts a long passphrase', () => {
    assert.equal(checkPassword('correct-horse-battery'), null);
  });
  it('rejects short, common, repetitive and email-based passwords', () => {
    assert.match(checkPassword('short'), /at least 10/);
    assert.match(checkPassword('Password123'), /too common/);
    assert.match(checkPassword('abababababab'), /repetitive/);
    assert.match(checkPassword('amine-secret-2026', { email: 'amine@example.com' }), /email/);
  });
  it('rejects passwords over the maximum length', () => {
    assert.match(checkPassword('x'.repeat(100) + 'abcdefghijklmnopqrstuvwxyz1234'), /at most/);
  });
});
