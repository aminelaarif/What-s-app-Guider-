// Delivers webhook_events to n8n. Runs in the API process.
//
//   POST {N8N_BASE_URL}/webhook/wa-incoming
//   X-Event-Id:  <event id>          (n8n can drop an event it has already seen)
//   X-Timestamp: <unix seconds>
//   X-Signature: sha256=HMAC(N8N_WEBHOOK_SECRET, timestamp + "." + body)
//
// The database is the source of truth, not Redis: each row has its status,
// attempt count and next retry time. BullMQ only wakes the worker at the right
// moment. A sweeper re-queues anything that is due, so if Redis loses its jobs
// (or the API restarts mid-delivery) nothing is forgotten.
//
// Retries: the first try, then one retry after each delay in
// N8N_RETRY_DELAYS_MS (10 s, 30 s, 2 min, 10 min, 30 min). If the last retry
// fails, the event is "dead" and an automation error is recorded.
import { Queue, Worker } from 'bullmq';
import { env } from '../../config/env.js';
import { bullConnection } from '../../lib/queues.js';
import { signBody } from '../../lib/hmac.js';
import { issueContextToken } from '../../lib/contextToken.js';
import * as eventsRepo from './webhookEvents.repository.js';
import { decisionPartsForEvent } from './decisionSettings.js';

export const DELIVERY_QUEUE = 'n8n-delivery';
const TARGETS = { 'n8n.incoming': '/webhook/wa-incoming', 'n8n.ai-test': '/webhook/ai-test' };
// n8n answers 404 when no published workflow has this webhook.
const NOT_PUBLISHED = 'HTTP 404: the n8n workflow is not published, run ./n8n/scripts/import.sh';
const SWEEP_INTERVAL_MS = 60_000;
const ACK_TIMEOUT_MS = 5 * 60_000; // delivered but no "finished" from n8n after 5 min → error

export function createDeliveryQueue() {
  return new Queue(DELIVERY_QUEUE, {
    connection: bullConnection(),
    // The database keeps the history; jobs are only wake-up calls.
    defaultJobOptions: { removeOnComplete: true, removeOnFail: true, attempts: 1 },
  });
}

// The job id includes the attempt number: the same attempt is never queued
// twice, and the next attempt gets a new id.
export function queueDelivery(queue, event, { delayMs = 0 } = {}) {
  return queue.add(
    'deliver',
    { eventId: event.id, attempts: event.attempts ?? 0 },
    { jobId: `${event.id}-a${event.attempts ?? 0}`, delay: Math.max(0, delayMs) },
  );
}

export function n8nUrl(target = 'n8n.incoming', baseUrl = env.N8N_BASE_URL) {
  return new URL(TARGETS[target] ?? TARGETS['n8n.incoming'], baseUrl).toString();
}

// One HTTP call. Returns { ok, status, error }. Never throws.
// The number's settings and the last messages are added now, not when the
// event was saved, so a retry carries today's settings (decisionSettings.js).
async function post(url, { event, timeoutMs }) {
  let parts;
  try {
    parts = await decisionPartsForEvent(event);
  } catch (err) {
    return { ok: false, status: null, error: `settings: ${err?.message ?? 'error'}`.slice(0, 200) };
  }
  const token = issueContextToken(env.CONTEXT_TOKEN_SECRET, {
    businessId: event.business_id,
    conversationId: event.conversation_id,
    customerId: event.payload?.customer?.id ?? null,
    eventId: event.id,
  });
  const body = JSON.stringify({ ...event.payload, ...(parts ?? {}), context_token: token });
  const timestamp = Math.floor(Date.now() / 1000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Event-Id': event.id,
        'X-Timestamp': String(timestamp),
        'X-Signature': signBody(env.N8N_WEBHOOK_SECRET, timestamp, body),
      },
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
    await res.body?.cancel().catch(() => {});
    if (res.ok) return { ok: true, status: res.status };
    return { ok: false, status: res.status, error: res.status === 404 ? NOT_PUBLISHED : `HTTP ${res.status}` };
  } catch (err) {
    const reason = err?.name === 'TimeoutError' ? 'timeout' : (err?.cause?.code ?? err?.code ?? err?.message ?? 'error');
    return { ok: false, status: null, error: String(reason) };
  }
}

// A signed call that waits for n8n's answer (the dashboard's "Test a message",
// which runs the same decision as real messages, without sending anything).
// Returns { ok, status, body } or { ok: false, status: null, error }. Never throws.
export async function callN8n(target, payload, { baseUrl = env.N8N_BASE_URL, timeoutMs = 30_000 } = {}) {
  const body = JSON.stringify(payload);
  const timestamp = Math.floor(Date.now() / 1000);
  try {
    const res = await fetch(n8nUrl(target, baseUrl), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Timestamp': String(timestamp),
        'X-Signature': signBody(env.N8N_WEBHOOK_SECRET, timestamp, body),
      },
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { ok: res.ok && json !== null, status: res.status, body: json };
  } catch (err) {
    const reason = err?.name === 'TimeoutError' ? 'timeout' : (err?.cause?.code ?? err?.code ?? err?.message ?? 'error');
    return { ok: false, status: null, error: String(reason) };
  }
}

// baseUrl / retryDelaysMs / timeoutMs / ackTimeoutMs are options so tests can
// point at a fake n8n and use short timers.
export function startDeliveryWorker({
  queue,
  logger,
  baseUrl = env.N8N_BASE_URL,
  retryDelaysMs = env.N8N_RETRY_DELAYS_MS,
  timeoutMs = env.N8N_TIMEOUT_MS,
  sweepIntervalMs = SWEEP_INTERVAL_MS,
  ackTimeoutMs = ACK_TIMEOUT_MS,
}) {
  const maxAttempts = retryDelaysMs.length + 1;

  async function deliver({ eventId, attempts }) {
    const event = await eventsRepo.claimForDelivery(eventId, { expectedAttempts: attempts, leaseMs: timeoutMs + 30_000 });
    if (!event) return 'stale'; // already delivered, or another worker has it
    const result = await post(n8nUrl(event.target, baseUrl), { event, timeoutMs });
    const log = { eventId, businessId: event.business_id, attempt: event.attempts, status: result.status };

    if (result.ok) {
      await eventsRepo.markDelivered(eventId, { responseCode: result.status });
      logger.info(log, 'event delivered to n8n');
      return 'delivered';
    }
    if (event.attempts < maxAttempts) {
      const retryInMs = retryDelaysMs[event.attempts - 1];
      const updated = await eventsRepo.markFailed(eventId, { responseCode: result.status, error: result.error, retryInMs });
      await queueDelivery(queue, updated, { delayMs: retryInMs });
      logger.warn({ ...log, error: result.error, retryInMs }, 'n8n delivery failed, will retry');
      return 'retry';
    }
    await eventsRepo.markFailed(eventId, { responseCode: result.status, error: result.error, retryInMs: null });
    await eventsRepo.insertError(event.business_id, {
      source: 'api',
      webhookEventId: event.id,
      conversationId: event.conversation_id,
      errorCode: 'N8N_DELIVERY_FAILED',
      message: `n8n webhook unreachable after ${event.attempts} attempts (${result.error})`,
      details: { target: event.target, last_status: result.status, attempts: event.attempts },
    });
    logger.error({ ...log, error: result.error }, 'n8n delivery failed for good, event is dead');
    return 'dead';
  }

  const worker = new Worker(DELIVERY_QUEUE, (job) => deliver(job.data), {
    connection: bullConnection(),
    concurrency: 5,
  });
  worker.on('failed', (job, err) => logger.error({ err, eventId: job?.data?.eventId }, 'n8n delivery job crashed; the sweeper will retry'));

  async function sweep() {
    const due = await eventsRepo.listDue();
    for (const event of due) await queueDelivery(queue, event);
    const unacked = await eventsRepo.flagUnacknowledged(ackTimeoutMs);
    for (const e of unacked) {
      await eventsRepo.insertError(e.business_id, {
        source: 'api',
        webhookEventId: e.id,
        conversationId: e.conversation_id,
        errorCode: 'N8N_NOT_PROCESSED',
        message: 'n8n received the message but its workflow did not finish. Check the executions in n8n.',
        severity: 'warning',
      });
    }
    return { queued: due.length, unacknowledged: unacked.length };
  }

  let sweeping = false;
  const runSweep = () => {
    if (sweeping) return;
    sweeping = true;
    sweep()
      .catch((err) => logger.error({ err }, 'n8n delivery sweep failed'))
      .finally(() => {
        sweeping = false;
      });
  };
  const first = setTimeout(runSweep, 1000); // picks up events left over from before a restart
  const timer = setInterval(runSweep, sweepIntervalMs);
  first.unref();
  timer.unref();

  return {
    worker,
    sweep,
    async close() {
      clearTimeout(first);
      clearInterval(timer);
      await worker.close();
    },
  };
}

// Is n8n up? Used by the Automation status page. n8n answers /healthz.
export async function checkN8n(baseUrl = env.N8N_BASE_URL, timeoutMs = 2000) {
  try {
    const res = await fetch(new URL('/healthz', baseUrl), { signal: AbortSignal.timeout(timeoutMs), redirect: 'error' });
    await res.body?.cancel().catch(() => {});
    return res.ok;
  } catch {
    return false;
  }
}
