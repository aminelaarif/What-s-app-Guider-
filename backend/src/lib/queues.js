// Names of every queue and channel between the API and the gateway, in one place.
//
//   wa-commands  (BullMQ queue, API → gateway)  start / logout / refresh QR ...
//   wa-events    (BullMQ queue, gateway → API)  connection status changes, QR codes
//   wa-inbound   (BullMQ queue, gateway → API)  messages received or typed on the phone (M5)
//   wa-outbound  (BullMQ queue, API → gateway)  replies to send (M6)
//   rt:events    (Redis pub/sub, API → every API process) live updates for open dashboards
//
// Queues are durable (a job waits if nobody is listening); pub/sub is fire-and-forget,
// which is right for live UI updates.
import { createHash } from 'node:crypto';
import { Queue } from 'bullmq';
import { env } from '../config/env.js';

export const QUEUES = { commands: 'wa-commands', events: 'wa-events', inbound: 'wa-inbound', outbound: 'wa-outbound' };
export const CHANNELS = { realtime: 'rt:events' };
export const qrKey = (accountId) => `wa:qr:${accountId}`;
export const lockKey = (accountId) => `wa:lock:${accountId}`;

// BullMQ needs its own Redis connections (with maxRetriesPerRequest: null),
// so we give it connection options rather than our shared client.
export function bullConnection() {
  const url = new URL(env.REDIS_URL);
  return {
    host: url.hostname,
    port: Number(url.port || 6379),
    password: url.password ? decodeURIComponent(url.password) : undefined,
    db: url.pathname.length > 1 ? Number(url.pathname.slice(1)) : 0,
    maxRetriesPerRequest: null,
  };
}

// Keep finished jobs briefly (useful when debugging), then let Redis drop them.
export const defaultJobOptions = {
  removeOnComplete: { age: 3600, count: 1000 },
  removeOnFail: { age: 24 * 3600 },
};

export function createQueue(name) {
  return new Queue(name, { connection: bullConnection(), defaultJobOptions });
}

// Messages get their own queue, so a burst of messages never delays connection
// updates, and their own retry policy: 5 tries with growing delays, and failed
// jobs are kept for a week so they can be inspected and retried.
const inboundJobOptions = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 2000 },
  removeOnComplete: { age: 3600, count: 5000 },
  removeOnFail: { age: 7 * 24 * 3600 },
};

// The job id is derived from the message id: if the same message is queued
// twice while the first job is still known, BullMQ keeps only one. (The real
// guarantee is the unique index in the database; this just saves work.)
export function queueInboundMessage(queue, message) {
  const jobId = createHash('sha256').update(`${message.accountId}|${message.providerMessageId}`).digest('hex');
  return queue.add('message', message, { ...inboundJobOptions, jobId });
}

// Replies: a few quick retries (the number may be reconnecting), then the
// message is marked as failed and staff can press Retry. The job id is the
// message id, so the same message is never queued twice at the same time.
export const OUTBOUND_ATTEMPTS = 4; // waits 5 s, 10 s, 20 s between tries
export function queueOutboundMessage(queue, { accountId, messageId, chatId, body, retry = 0 }) {
  return queue.add(
    'send',
    { accountId, messageId, chatId, body, queuedAt: new Date().toISOString() },
    {
      jobId: retry ? `${messageId}-retry-${retry}` : messageId,
      attempts: OUTBOUND_ATTEMPTS,
      backoff: { type: 'exponential', delay: env.OUTBOUND_RETRY_DELAY_MS },
      removeOnComplete: { age: 3600, count: 5000 },
      removeOnFail: { age: 7 * 24 * 3600 },
    },
  );
}
