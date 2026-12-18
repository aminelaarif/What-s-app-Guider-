import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { issueContextToken, verifyContextToken } from '../../src/lib/contextToken.js';

const SECRET = 's'.repeat(64);
const CLAIMS = { businessId: 'b-1', conversationId: 'c-1', customerId: 'u-1', eventId: 'e-1' };

describe('context tokens', () => {
  it('round-trips the claims', () => {
    const claims = verifyContextToken(SECRET, issueContextToken(SECRET, CLAIMS));
    assert.equal(claims.bus, 'b-1');
    assert.equal(claims.conv, 'c-1');
    assert.equal(claims.cust, 'u-1');
    assert.equal(claims.evt, 'e-1');
    assert.equal(claims.exp - claims.iat, 15 * 60);
  });

  it('expires', () => {
    const token = issueContextToken(SECRET, CLAIMS, { now: Date.now() - 16 * 60_000 });
    assert.equal(verifyContextToken(SECRET, token), null);
  });

  it('rejects tampering, another secret and garbage', () => {
    const token = issueContextToken(SECRET, CLAIMS);
    const [h, p, s] = token.split('.');
    const otherPayload = Buffer.from(JSON.stringify({ bus: 'b-2', conv: 'c-2', exp: 9999999999 })).toString('base64url');
    assert.equal(verifyContextToken(SECRET, `${h}.${otherPayload}.${s}`), null);
    assert.equal(verifyContextToken('x'.repeat(64), token), null);
    assert.equal(verifyContextToken(SECRET, 'not.a.token'), null);
    assert.equal(verifyContextToken(SECRET, null), null);
    assert.equal(verifyContextToken(SECRET, `${h}.${p}`), null);
  });

  it('refuses "alg: none" and other algorithms', () => {
    const token = issueContextToken(SECRET, CLAIMS);
    const [, p] = token.split('.');
    const none = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    assert.equal(verifyContextToken(SECRET, `${none}.${p}.`), null);
    const hs512 = Buffer.from(JSON.stringify({ alg: 'HS512', typ: 'JWT' })).toString('base64url');
    const sig = createHmac('sha512', SECRET).update(`${hs512}.${p}`).digest('base64url');
    assert.equal(verifyContextToken(SECRET, `${hs512}.${p}.${sig}`), null);
  });
});
