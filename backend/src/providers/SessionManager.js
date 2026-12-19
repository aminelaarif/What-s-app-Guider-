// Runs inside the gateway. Owns every WhatsApp client in this process and
// keeps reality in line with what users asked for.
//
// Rules (docs/01-system-architecture.md, sections 5 and 11):
//  1. One client per WhatsApp account, ever. A duplicate start() is ignored.
//  2. Before starting a client, take the Redis lock wa:lock:<accountId> and keep
//     renewing it. If this process dies, the lock expires and another can take over.
//  3. Every status change is reported through `publish` (→ the wa-events queue).
//  4. Every message is passed on through `publishMessage` (→ the wa-inbound queue, M5).
//  5. Replies are sent one at a time per number (M6); results and ticks (acks)
//     are reported through `publish`, like status changes.
//
// Lifecycle features (M4):
//  - restore():   on start-up, reconnect every account the user wants connected
//                 (one at a time, so they don't all connect at once)
//  - reconcile(): every minute, start what should run and stop what shouldn't
//  - reconnect:   unexpected disconnects retry with backoff (5 s, 15 s, 45 s...)
//  - watchdog:    restart clients that stop responding or use too much memory
import { STATUSES } from './WhatsAppProvider.js';
import { acquireLock, releaseLock, renewLock } from '../lib/lock.js';
import { lockKey, qrKey } from '../lib/queues.js';
import { deleteSession, hasSession } from './authStore.js';
import { backoffDelay, DEFAULT_SCHEDULE_MS } from './backoff.js';
import { createWatchdog } from './watchdog.js';
import { createPacer, SendError } from './outbound.js';

const LOCK_TTL_MS = 30_000;
const LOCK_RENEW_MS = 10_000;
const QR_TTL_SECONDS = 60;

// When a client reaches one of these, it has stopped and is removed.
const FINAL = new Set([
  STATUSES.DISCONNECTED, STATUSES.QR_EXPIRED, STATUSES.AUTH_FAILED, STATUSES.LOGGED_OUT, STATUSES.FAILED,
]);
// Disconnects we asked for. Anything else is unexpected and triggers a reconnect.
const INTENDED_STOPS = new Set(['STOPPED', 'LOGGED_OUT_BY_USER']);
const STARTING = new Set([STATUSES.INITIALIZING, STATUSES.AUTHENTICATING]);

const DEFAULTS = {
  restoreStaggerMs: 5_000,
  reconcileIntervalMs: 60_000,
  watchdogIntervalMs: 60_000,
  maxMemoryMb: 700,
  reconnectMaxAttempts: 6,
  backoffScheduleMs: DEFAULT_SCHEDULE_MS,
  stuckAfterMs: 3 * 60_000, // INITIALIZING/AUTHENTICATING for longer than this → restart
  failedRetryMs: 15 * 60_000, // after giving up, try again this often
  alertAfterMs: 15 * 60_000, // log an ALERT when an account has been in trouble this long
  healthTimeoutMs: 15_000,
  sendSpacingMs: 1_000, // minimum gap between two replies on the same number (M6)
};

export class SessionManager {
  constructor({ provider, redis, publish, publishMessage, workerId, authDir, logger, store, options = {} }) {
    this.provider = provider;
    this.redis = redis;
    this.publish = publish;
    this.publishMessage = publishMessage;
    this.workerId = workerId;
    this.authDir = authDir;
    this.log = logger;
    this.store = store; // { listDesiredConnected(), getDesiredState(accountId) }
    this.opts = { ...DEFAULTS, ...options };

    this.sessions = new Map(); // accountId → { client, renewTimer, status, statusSince }
    this.starting = new Set(); // guards against two start commands arriving at once
    this.chains = new Map(); // accountId → promise; keeps each account's events in order
    this.reconnects = new Map(); // accountId → { attempts, timer, firstFailureAt, failedAt, alertedAt }
    this.pendingRestarts = new Map(); // accountId → reason, for restarts we triggered
    this.intervals = [];
    this.shuttingDown = false;
    this.pace = createPacer({ spacingMs: this.opts.sendSpacingMs });
    // Each provider keeps its login files in its own folder (session-<id> or
    // baileys-<id>), so ask the provider which one to look at.
    this.sessionPrefix = provider.sessionPrefix ?? 'session';

    this.watchdog = createWatchdog({
      maxMemoryMb: this.opts.maxMemoryMb,
      healthTimeoutMs: this.opts.healthTimeoutMs,
      logger,
      onHealthy: (accountId, { memoryMb }) => this.#publishHeartbeat(accountId, memoryMb),
      onRestartNeeded: (accountId, reason) => this.restart(accountId, reason),
    });
  }

  get size() {
    return this.sessions.size;
  }

  // Counts per status, for /health.
  summary() {
    const counts = {};
    for (const { status } of this.sessions.values()) counts[status] = (counts[status] ?? 0) + 1;
    return { clients: this.sessions.size, reconnecting: [...this.reconnects.values()].filter((r) => r.timer).length, byStatus: counts };
  }

  // ------------------------------------------------------------------ lifecycle

  async startBackground() {
    // On a fresh install the API may still be running migrations when the
    // gateway boots, so a failed restore is retried instead of crashing.
    for (let attempt = 1; !this.shuttingDown; attempt += 1) {
      try {
        await this.restore();
        break;
      } catch (err) {
        const waitMs = Math.min(attempt * 2000, 15000);
        this.log.warn({ err: err.message, attempt, waitMs }, 'restore failed (database not ready?), retrying');
        await sleep(waitMs);
      }
    }
    const every = (ms, fn) => {
      const id = setInterval(() => fn().catch((err) => this.log.error({ err }, 'background task failed')), ms);
      id.unref?.();
      this.intervals.push(id);
    };
    every(this.opts.reconcileIntervalMs, () => this.reconcile());
    every(this.opts.watchdogIntervalMs, () => this.watchdogTick());
  }

  // Reconnect every account the user wants connected, one at a time.
  async restore() {
    const ids = await this.store.listDesiredConnected();
    if (ids.length) this.log.info({ count: ids.length }, 'restoring WhatsApp sessions');
    for (const [i, accountId] of ids.entries()) {
      if (this.shuttingDown) return;
      if (i > 0) await sleep(this.opts.restoreStaggerMs);
      if (this.#isBusy(accountId)) continue;
      if (!(await hasSession(this.authDir, accountId, this.sessionPrefix))) {
        // The QR was never scanned (or the files are gone): nothing to restore.
        await this.#report(accountId, { status: STATUSES.QR_EXPIRED, reason: 'NO_SAVED_SESSION' });
        continue;
      }
      await this.start(accountId);
    }
  }

  // Make reality match what users asked for. Runs every minute.
  async reconcile() {
    if (this.shuttingDown) return;
    const desired = new Set(await this.store.listDesiredConnected());
    const now = Date.now();

    for (const accountId of desired) {
      if (this.#isBusy(accountId)) continue;
      const r = this.reconnects.get(accountId);
      if (r?.failedAt) {
        if (now - r.failedAt < this.opts.failedRetryMs) continue;
        r.attempts = 0; // periodic retry after giving up
        r.failedAt = null;
      }
      // Without saved session files there's nothing to reconnect; a QR flow may
      // be starting from a user click, so leave those alone.
      if (!(await hasSession(this.authDir, accountId, this.sessionPrefix))) continue;
      this.log.info({ accountId }, 'reconcile: starting a client that should be running');
      await this.start(accountId, { keepAttempts: Boolean(r) });
    }

    for (const [accountId, entry] of this.sessions) {
      if (!desired.has(accountId)) {
        this.log.info({ accountId }, 'reconcile: stopping a client nobody wants connected');
        await entry.client.stop();
        continue;
      }
      if (STARTING.has(entry.status) && now - entry.statusSince > this.opts.stuckAfterMs) {
        this.log.warn({ accountId, status: entry.status }, 'reconcile: client stuck while starting, restarting');
        await this.restart(accountId, 'STUCK_STARTING');
      }
    }

    this.#raiseAlerts(now);
  }

  async watchdogTick() {
    const connected = [...this.sessions].filter(([, e]) => e.status === STATUSES.CONNECTED);
    await Promise.all(connected.map(([id, e]) => this.watchdog.check(id, e.client)));
  }

  // Graceful shutdown: close browsers but keep sessions, so they're restored on the next start.
  async shutdown() {
    this.shuttingDown = true;
    for (const id of this.intervals) clearInterval(id);
    for (const r of this.reconnects.values()) clearTimeout(r.timer);
    await Promise.allSettled([...this.sessions.values()].map((e) => e.client.stop()));
    await this.idle();
  }

  // Resolves when every event reported so far has been published.
  async idle() {
    await Promise.all(this.chains.values());
  }

  // ------------------------------------------------------------------- commands

  async handleCommand({ type, accountId, phone, message }) {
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
      case 'simulate_message':
        return this.provider.simulateIncoming?.(accountId, message) ?? false;
      default:
        this.log.warn({ type }, 'unknown command');
        return false;
    }
  }

  async start(accountId, { keepAttempts = false } = {}) {
    if (this.shuttingDown) return false;
    if (this.sessions.has(accountId) || this.starting.has(accountId)) {
      this.log.info({ accountId }, 'client already running, ignoring duplicate start');
      return false;
    }
    if (!keepAttempts) this.#clearReconnect(accountId);
    this.starting.add(accountId);
    try {
      const locked = await acquireLock(this.redis, lockKey(accountId), this.workerId, LOCK_TTL_MS);
      if (!locked) {
        this.log.info({ accountId }, 'another gateway owns this account, not starting');
        return false;
      }
      const client = this.provider.createClient(accountId, {
        onEvent: (e) => this.#onClientEvent(accountId, e),
        onMessage: (m) => this.#onClientMessage(accountId, m),
        onAck: (a) => this.#onClientAck(accountId, a),
      });
      const renewTimer = setInterval(() => this.#renew(accountId), LOCK_RENEW_MS);
      renewTimer.unref?.();
      this.sessions.set(accountId, { client, renewTimer, status: STATUSES.INITIALIZING, statusSince: Date.now() });
      this.log.info({ accountId }, 'starting WhatsApp client');
    } finally {
      this.starting.delete(accountId);
    }
    // Not awaited: initialize() can take a while and reports progress through events.
    this.sessions.get(accountId).client.start();
    return true;
  }

  async logout(accountId) {
    this.#clearReconnect(accountId);
    const entry = this.sessions.get(accountId);
    if (entry) {
      await entry.client.logout(); // emits DISCONNECTED → cleanup
    } else {
      // Not running here: still delete any saved session, then report.
      await deleteSession(this.authDir, accountId, this.sessionPrefix);
      await this.#report(accountId, { status: STATUSES.DISCONNECTED, reason: 'LOGGED_OUT_BY_USER' });
    }
    return true;
  }

  async stop(accountId) {
    this.#clearReconnect(accountId);
    const entry = this.sessions.get(accountId);
    if (entry) await entry.client.stop();
    return true;
  }

  // Stop and start again, keeping the saved session (no QR needed).
  async restart(accountId, reason) {
    const entry = this.sessions.get(accountId);
    if (!entry || this.pendingRestarts.has(accountId)) return false;
    this.log.warn({ accountId, reason }, 'restarting WhatsApp client');
    this.pendingRestarts.set(accountId, reason);
    await entry.client.stop();
    return true;
  }

  // ------------------------------------------------------------------ sending

  // Sends one reply (called by the outbound worker). Throws if this gateway
  // can't send for the account right now, so BullMQ retries the job.
  async sendOutbound({ accountId, messageId, chatId, body }) {
    const connectedClient = () => {
      const entry = this.sessions.get(accountId);
      if (!entry || entry.status !== STATUSES.CONNECTED || this.shuttingDown) {
        throw new SendError('NOT_CONNECTED', 'WhatsApp is not connected');
      }
      return entry.client;
    };
    connectedClient();
    return this.pace(accountId, async () => {
      const result = await connectedClient().sendText(chatId, body);
      await this.publish({
        eventType: 'message.sent',
        accountId,
        workerId: this.workerId,
        messageId,
        providerMessageId: result.providerMessageId,
        ack: result.ack ?? 1,
        occurredAt: new Date().toISOString(),
      });
      return { status: 'sent', providerMessageId: result.providerMessageId };
    });
  }

  async reportSendFailure({ accountId, messageId }, err) {
    await this.publish({
      eventType: 'message.failed',
      accountId,
      workerId: this.workerId,
      messageId,
      errorCode: err?.code ?? 'SEND_FAILED',
      errorMessage: String(err?.message ?? 'Sending failed').slice(0, 300),
      occurredAt: new Date().toISOString(),
    });
  }

  // -------------------------------------------------------------------- events

  // WhatsApp reports progress on a message we sent: 1 server, 2 delivered, 3 read, 4 played, -1 error.
  async #onClientAck(accountId, { providerMessageId, ack }) {
    try {
      await this.publish({
        eventType: 'message.ack',
        accountId,
        workerId: this.workerId,
        providerMessageId,
        ack,
        occurredAt: new Date().toISOString(),
      });
    } catch (err) {
      this.log.error({ err, accountId }, 'failed to report message ack');
    }
  }

  // A message was received (or typed on the business phone). The gateway
  // doesn't store anything: it passes the normalized message to the API.
  async #onClientMessage(accountId, message) {
    if (!this.publishMessage || !this.sessions.has(accountId)) return;
    try {
      await this.publishMessage({ accountId, workerId: this.workerId, ...message });
    } catch (err) {
      this.log.error({ err, accountId, providerMessageId: message.providerMessageId }, 'failed to queue message');
    }
  }

  // Events can fire in quick succession (e.g. INITIALIZING then QR_PENDING).
  // Chaining them per account guarantees they're handled and published in order.
  #onClientEvent(accountId, event) {
    const previous = this.chains.get(accountId) ?? Promise.resolve();
    const next = previous.then(async () => {
      try {
        await this.#handleEvent(accountId, event);
      } catch (err) {
        this.log.error({ err, accountId }, 'failed to handle client event');
      }
    });
    this.chains.set(accountId, next);
    return next;
  }

  async #handleEvent(accountId, event) {
    const entry = this.sessions.get(accountId);
    if (entry && entry.status !== event.status) {
      entry.status = event.status;
      entry.statusSince = Date.now();
    }

    // A restart we triggered (watchdog, stuck, memory): report it and start again.
    if (event.status === STATUSES.DISCONNECTED && this.pendingRestarts.has(accountId)) {
      const reason = this.pendingRestarts.get(accountId);
      this.pendingRestarts.delete(accountId);
      await this.#cleanup(accountId);
      await this.#report(accountId, { status: STATUSES.RECONNECTING, reason });
      await this.start(accountId, { keepAttempts: true });
      return;
    }

    // The gateway is shutting down: sessions are kept and will be restored.
    if (event.status === STATUSES.DISCONNECTED && this.shuttingDown) {
      await this.#cleanup(accountId);
      await this.#report(accountId, { status: STATUSES.RECONNECTING, reason: 'GATEWAY_RESTARTING' });
      return;
    }

    // Unexpected disconnect, or the browser failed to start: retry with backoff.
    const unexpectedDisconnect = event.status === STATUSES.DISCONNECTED && !INTENDED_STOPS.has(event.reason);
    const startFailed = event.status === STATUSES.FAILED && event.reason === 'START_FAILED';
    if (unexpectedDisconnect || startFailed) {
      await this.#cleanup(accountId);
      await this.#scheduleReconnect(accountId, event);
      return;
    }

    if (event.status === STATUSES.CONNECTED) this.#clearReconnect(accountId);
    if (FINAL.has(event.status)) {
      this.watchdog.forget(accountId);
      await this.#cleanup(accountId);
      if (event.status !== STATUSES.FAILED) this.#clearReconnect(accountId);
    }
    await this.#report(accountId, event);
  }

  async #scheduleReconnect(accountId, event) {
    const r = this.reconnects.get(accountId) ?? { attempts: 0, timer: null, firstFailureAt: Date.now() };
    this.reconnects.set(accountId, r);
    r.attempts += 1;
    const max = this.opts.reconnectMaxAttempts;

    if (r.attempts > max) {
      r.failedAt = Date.now();
      this.log.error({ accountId, attempts: r.attempts - 1 }, 'giving up reconnecting for now');
      await this.#report(accountId, {
        status: STATUSES.FAILED,
        reason: 'RECONNECT_FAILED',
        details: { attempts: r.attempts - 1, lastReason: event.reason, error: event.details?.error ?? null },
      });
      return;
    }

    const delayMs = backoffDelay(r.attempts, this.opts.backoffScheduleMs);
    this.log.warn({ accountId, attempt: r.attempts, delayMs, reason: event.reason }, 'connection lost, will reconnect');
    await this.#report(accountId, {
      status: STATUSES.RECONNECTING,
      reason: event.reason ?? 'CONNECTION_LOST',
      details: { attempt: r.attempts, maxAttempts: max, nextRetryInMs: delayMs },
    });

    r.timer = setTimeout(async () => {
      r.timer = null;
      try {
        // The user may have disconnected meanwhile.
        if ((await this.store.getDesiredState(accountId)) !== 'connected') {
          this.reconnects.delete(accountId);
          return;
        }
        await this.start(accountId, { keepAttempts: true });
      } catch (err) {
        this.log.error({ err, accountId }, 'reconnect attempt failed to start');
      }
    }, delayMs);
    r.timer.unref?.();
  }

  #clearReconnect(accountId) {
    const r = this.reconnects.get(accountId);
    if (r) clearTimeout(r.timer);
    this.reconnects.delete(accountId);
  }

  #isBusy(accountId) {
    return this.sessions.has(accountId) || this.starting.has(accountId) || Boolean(this.reconnects.get(accountId)?.timer);
  }

  // Platform-level alerts in the logs (grep ALERT). Email/Telegram come later.
  #raiseAlerts(now) {
    for (const [accountId, r] of this.reconnects) {
      const troubleFor = now - r.firstFailureAt;
      const recentlyAlerted = r.alertedAt && now - r.alertedAt < 60 * 60_000;
      if (troubleFor > this.opts.alertAfterMs && !recentlyAlerted) {
        r.alertedAt = now;
        this.log.error(
          { alert: true, accountId, minutes: Math.round(troubleFor / 60_000), attempts: r.attempts },
          'ALERT: WhatsApp account has not been connected for a long time',
        );
      }
    }
  }

  async #renew(accountId) {
    const ok = await renewLock(this.redis, lockKey(accountId), this.workerId, LOCK_TTL_MS).catch(() => false);
    if (!ok) {
      // We lost the lock (e.g. Redis restarted and someone else took it): stop to avoid two clients.
      this.log.error({ accountId }, 'lost the session lock, stopping client');
      await this.stop(accountId);
    }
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

  async #publishHeartbeat(accountId, memoryMb) {
    await this.publish({
      eventType: 'heartbeat',
      accountId,
      workerId: this.workerId,
      details: { memoryMb },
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

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
