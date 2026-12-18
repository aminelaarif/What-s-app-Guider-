// Gateway side of sending replies (wa-outbound queue).
//
// Rules:
//  - Only the gateway that owns the account's client can send. If this one
//    doesn't (or the number isn't connected), the job fails and BullMQ retries.
//  - One message at a time per WhatsApp number, at least `spacingMs` apart:
//    keeps the order and avoids bursts that look like spam to WhatsApp.
//    Other numbers are not slowed down.
//  - A reply that waited too long (e.g. the gateway was down for an hour) is
//    not sent late: it's marked failed so staff can decide.
//  - When all retries are used up, the API is told the message failed.
import { Worker } from 'bullmq';
import { QUEUES, bullConnection } from '../lib/queues.js';

export const MAX_QUEUE_AGE_MS = 10 * 60_000;

export class SendError extends Error {
  constructor(code, message) {
    super(message ?? code);
    this.code = code;
  }
}

// Runs tasks one after the other per key, with a minimum gap between them.
export function createPacer({ spacingMs = 1000 } = {}) {
  const chains = new Map(); // key → promise of the last task
  const lastRun = new Map(); // key → time the last task finished
  return function run(key, task) {
    const previous = chains.get(key) ?? Promise.resolve();
    const next = previous.catch(() => {}).then(async () => {
      const wait = (lastRun.get(key) ?? 0) + spacingMs - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      try {
        return await task();
      } finally {
        lastRun.set(key, Date.now());
      }
    });
    chains.set(key, next);
    next.finally(() => { if (chains.get(key) === next) chains.delete(key); }).catch(() => {});
    return next;
  };
}

export function startOutboundWorker({ manager, logger, concurrency = 10 }) {
  const worker = new Worker(
    QUEUES.outbound,
    async (job) => {
      const { queuedAt } = job.data;
      if (Date.now() - Date.parse(queuedAt) > MAX_QUEUE_AGE_MS) {
        // Don't retry: report it as failed straight away.
        await manager.reportSendFailure(job.data, new SendError('TOO_LATE', 'Not sent: it waited too long to be sent.'));
        return { status: 'too_late' };
      }
      return manager.sendOutbound(job.data);
    },
    { connection: bullConnection(), concurrency },
  );
  worker.on('failed', async (job, err) => {
    if (!job) return;
    const finalAttempt = job.attemptsMade >= (job.opts.attempts ?? 1);
    logger[finalAttempt ? 'warn' : 'debug'](
      { accountId: job.data.accountId, messageId: job.data.messageId, attempt: job.attemptsMade, code: err.code ?? null },
      finalAttempt ? 'message could not be sent' : 'send failed, will retry',
    );
    if (finalAttempt) await manager.reportSendFailure(job.data, err).catch(() => {});
  });
  return worker;
}
