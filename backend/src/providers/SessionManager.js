// Runs inside the gateway. Owns every WhatsApp client in this process.
//
// Rules (docs/01-system-architecture.md, section 11):
//  1. One client per WhatsApp account, ever. A duplicate start() is ignored.
//  2. Before starting a client, take the Redis lock wa:lock:<accountId>, and keep
//     renewing it. If this process dies, the lock expires and another can take over.
//  3. Every status change is reported through `publish` (→ the wa-events queue).
import { STATUSES } from './WhatsAppProvider.js';
import { acquireLock, releaseLock, renewLock } from '../lib/lock.js';
import { lockKey, qrKey } from '../lib/queues.js';
import { deleteSession } from './authStore.js';

const LOCK_TTL_MS = 30_000;
const LOCK_RENEW_MS = 10_000;
const QR_TTL_SECONDS = 60;

// When a client reaches one of these, it has stopped and is removed.
const FINAL = new Set([
  STATUSES.DISCONNECTED, STATUSES.QR_EXPIRED, STATUSES.AUTH_FAILED, STATUSES.LOGGED_OUT, STATUSES.FAILED,
]);

export class SessionManager {
  constructor({ provider, redis, publish, workerId, authDir, logger }) {
    this.provider = provider;
    this.redis = redis;
    this.publish = publish;
    this.workerId = workerId;
    this.authDir = authDir;
    this.log = logger;
    this.sessions = new Map(); // accountId → { client, renewTimer }
    this.starting = new Set(); // guards against two start commands arriving at once
    this.chains = new Map(); // accountId → promise; keeps each account's events in order
  }

  get size() {
    return this.sessions.size;
  }

  async handleCommand({ type, accountId, phone }) {
    switch (type) {
      case 'start':
        return this.start(accountId);
      case 'logout':
        return this.logout(accountId);
      case 'stop':
        return this.stop(accountId);
      case 'simulate_scan':
        // Only the fake provider supports this (test/demo mode).
        return this.provider.simulateScan?.(accountId, phone) ?? false;
      default:
        this.log.warn({ type }, 'unknown command');
        return false;
    }
  }

  async start(accountId) {
    if (this.sessions.has(accountId) || this.starting.has(accountId)) {
      this.log.info({ accountId }, 'client already running, ignoring duplicate start');
      return false;
    }
    this.starting.add(accountId);
    try {
      const locked = await acquireLock(this.redis, lockKey(accountId), this.workerId, LOCK_TTL_MS);
      if (!locked) {
        this.log.warn({ accountId }, 'another gateway owns this account, not starting');
        return false;
      }
      const client = this.provider.createClient(accountId, { onEvent: (e) => this.#onClientEvent(accountId, e) });
      const renewTimer = setInterval(() => this.#renew(accountId), LOCK_RENEW_MS);
      renewTimer.unref?.();
      this.sessions.set(accountId, { client, renewTimer });
      this.log.info({ accountId }, 'starting WhatsApp client');
    } finally {
      this.starting.delete(accountId);
    }
    // Not awaited inside the lock section: initialize() can take a while.
    this.sessions.get(accountId).client.start();
    return true;
  }

  async logout(accountId) {
    const entry = this.sessions.get(accountId);
    if (entry) {
      await entry.client.logout(); // emits DISCONNECTED → cleanup
    } else {
      // Not running here: still delete any saved session, then report.
      await deleteSession(this.authDir, accountId);
      await this.#report(accountId, { status: STATUSES.DISCONNECTED, reason: 'LOGGED_OUT_BY_USER' });
    }
    return true;
  }

  async stop(accountId) {
    const entry = this.sessions.get(accountId);
    if (entry) await entry.client.stop();
    return true;
  }

  // Graceful shutdown: close browsers but keep sessions, so they can be restored.
  async shutdown() {
    await Promise.allSettled([...this.sessions.keys()].map((id) => this.stop(id)));
  }

  async #renew(accountId) {
    const ok = await renewLock(this.redis, lockKey(accountId), this.workerId, LOCK_TTL_MS).catch(() => false);
    if (!ok) {
      // We lost the lock (e.g. Redis restarted and someone else took it): stop to avoid two clients.
      this.log.error({ accountId }, 'lost the session lock, stopping client');
      await this.stop(accountId);
    }
  }

  // Events can fire in quick succession (e.g. INITIALIZING then QR_PENDING).
  // Chaining them per account guarantees they are published in order.
  #onClientEvent(accountId, event) {
    const previous = this.chains.get(accountId) ?? Promise.resolve();
    const next = previous.then(async () => {
      try {
        await this.#report(accountId, event);
        if (FINAL.has(event.status)) await this.#cleanup(accountId);
      } catch (err) {
        this.log.error({ err, accountId }, 'failed to handle client event');
      }
    });
    this.chains.set(accountId, next);
    return next;
  }

  // Resolves when every event reported so far has been published (used by tests).
  async idle() {
    await Promise.all(this.chains.values());
  }

  async #report(accountId, { status, reason = null, qr = null, details = null }) {
    if (qr) await this.redis.set(qrKey(accountId), qr, 'EX', QR_TTL_SECONDS);
    else await this.redis.del(qrKey(accountId));

    await this.publish({
      eventType: 'connection.updated',
      accountId,
      workerId: this.workerId,
      status,
      reason,
      qr, // the API turns this into an image for owners/admins only; it is never stored in PostgreSQL
      details,
      occurredAt: new Date().toISOString(),
    });
  }

  async #cleanup(accountId) {
    const entry = this.sessions.get(accountId);
    if (!entry) return;
    clearInterval(entry.renewTimer);
    this.sessions.delete(accountId);
    await releaseLock(this.redis, lockKey(accountId), this.workerId).catch(() => {});
  }
}
