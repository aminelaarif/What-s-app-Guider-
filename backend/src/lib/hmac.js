// Signatures for webhooks we send to n8n (docs/03 §8.5, §10).
//
//   X-Timestamp: 1766058000
//   X-Signature: sha256=<hex HMAC-SHA256(secret, timestamp + "." + rawBody)>
//
// Signing the timestamp too means an old request can't be replayed later:
// the receiver rejects anything older than a few minutes.
import { createHmac, timingSafeEqual } from 'node:crypto';

export function signBody(secret, timestamp, rawBody) {
  return `sha256=${createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex')}`;
}

// Constant-time comparison, so the time taken doesn't leak how much of a value matched.
export function safeEqual(a, b) {
  const left = Buffer.from(String(a ?? ''));
  const right = Buffer.from(String(b ?? ''));
  return left.length === right.length && timingSafeEqual(left, right);
}

export function verifySignature(secret, { timestamp, signature, rawBody, maxSkewSeconds = 300, now = Date.now() }) {
  const ts = Number(timestamp);
  if (!Number.isInteger(ts) || Math.abs(now / 1000 - ts) > maxSkewSeconds) return false;
  return safeEqual(signature, signBody(secret, ts, rawBody));
}
