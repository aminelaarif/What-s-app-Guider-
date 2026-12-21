// Shared setup for integration tests: creates the test database if needed,
// applies migrations, builds the app, and wipes data between tests.
import { once } from 'node:events';
import pg from 'pg';
import request from 'supertest';
import { prisma } from '../../src/lib/db.js';
import { migrate } from '../../src/lib/migrate.js';
import { createRedis } from '../../src/lib/redis.js';
import { createLogger } from '../../src/lib/logger.js';
import { createApps } from '../../src/app.js';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { Worker } from 'bullmq';
import { QUEUES, bullConnection, createQueue, queueInboundMessage } from '../../src/lib/queues.js';
import { createBroker } from '../../src/modules/realtime/broker.js';
import { startEventsConsumer } from '../../src/modules/whatsapp/events.consumer.js';
import { startInboundConsumer } from '../../src/modules/messaging/inbound.consumer.js';
import { SessionManager } from '../../src/providers/SessionManager.js';
import { createFakeProvider } from '../../src/providers/fake/FakeProvider.js';
import { startOutboundWorker } from '../../src/providers/outbound.js';
import { env } from '../../src/config/env.js';
import { gatewayStore } from '../../src/modules/whatsapp/accounts.repository.js';
import { createDeliveryQueue } from '../../src/modules/automation/delivery.worker.js';

const TABLES = [
  'automation_errors', 'webhook_events', 'messages', 'conversations', 'customers',
  'whatsapp_connection_events', 'whatsapp_sessions', 'whatsapp_accounts',
  'audit_logs', 'user_sessions', 'business_members', 'businesses', 'users',
];

async function ensureTestDatabase() {
  const name = new URL(process.env.DATABASE_URL).pathname.slice(1);
  if (!/^[a-z0-9_]+$/.test(name)) throw new Error(`Unsafe test database name: ${name}`);
  const client = new pg.Client({ connectionString: process.env.MAIN_DATABASE_URL });
  await client.connect();
  try {
    const { rowCount } = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
    if (rowCount === 0) await client.query(`CREATE DATABASE ${name}`);
  } finally {
    await client.end();
  }
}

// automation: options for the automation routes (e.g. callN8nFn, a fake n8n for "Test a message").
export async function setupTestApp({ automation } = {}) {
  await ensureTestDatabase();
  await migrate(process.env.DATABASE_URL);
  const logger = createLogger('test');
  const redis = createRedis(logger);
  await once(redis, 'ready');
  const broker = await createBroker({ redis, logger });
  const commandsQueue = createQueue(QUEUES.commands);
  const outboundQueue = createQueue(QUEUES.outbound);
  const deliveryQueue = createDeliveryQueue();
  const { publicApp, internalApp } = createApps({ redis, logger, broker, commandsQueue, outboundQueue, automation });
  const closers = [];

  return {
    app: publicApp,
    internalApp,
    prisma,
    redis,
    broker,
    outboundQueue,
    deliveryQueue,
    // Starts a WhatsApp gateway inside the test process, using the fake provider.
    // Pass `authDir` to share session files between two gateways (restart tests),
    // and `options` to shorten timers (backoff, watchdog...).
    async startFakeGateway({ maxQrRefreshes = 5, qrIntervalMs = 60_000, authDir: sharedDir, workerId = 'test-gateway', options = {} } = {}) {
      const authDir = sharedDir ?? (await fs.mkdtemp(path.join(os.tmpdir(), 'wa-auth-')));
      const provider = createFakeProvider({ authDir, mediaDir: env.MEDIA_DIR, maxQrRefreshes, qrIntervalMs });
      const eventsQueue = createQueue(QUEUES.events);
      const inboundQueue = createQueue(QUEUES.inbound);
      const manager = new SessionManager({
        provider, redis, authDir, logger, workerId, store: gatewayStore,
        publish: (event) => eventsQueue.add(event.eventType, event),
        publishMessage: (message) => queueInboundMessage(inboundQueue, message),
        options: { restoreStaggerMs: 10, healthTimeoutMs: 100, sendSpacingMs: 50, ...options },
      });
      const outboundWorker = startOutboundWorker({ manager, logger });
      const commandWorker = new Worker(QUEUES.commands, (job) => manager.handleCommand(job.data), {
        connection: bullConnection(), concurrency: 5,
      });
      // Only one events consumer per test app (like one API process).
      const consumer = this._consumer ?? (this._consumer = startEventsConsumer({ broker, commandsQueue, logger }));
      const inboundConsumer = this._inbound ?? (this._inbound = startInboundConsumer({ broker, logger, deliveryQueue }));
      let stopped = false;
      const gw = {
        provider, manager, authDir, inboundQueue,
        // Simulates the gateway process stopping (sessions are kept on disk).
        async stop() {
          if (stopped) return;
          stopped = true;
          await commandWorker.close();
          await outboundWorker.close();
          await manager.shutdown();
          await eventsQueue.close();
          await inboundQueue.close();
        },
      };
      closers.push(async () => {
        await gw.stop();
        if (this._consumer === consumer) {
          await consumer.close();
          this._consumer = null;
        }
        if (this._inbound === inboundConsumer) {
          await inboundConsumer.close();
          this._inbound = null;
        }
        if (!sharedDir) await fs.rm(authDir, { recursive: true, force: true });
      });
      return gw;
    },
    async stopGateways() {
      while (closers.length) await closers.pop()();
    },
    async reset() {
      await this.stopGateways();
      await prisma.$executeRawUnsafe(`TRUNCATE ${TABLES.join(', ')} RESTART IDENTITY CASCADE`); // fixed table list
      await redis.flushdb(); // clears rate limits, queues and locks
    },
    async close() {
      await this.stopGateways();
      await broker.close();
      await commandsQueue.close();
      await outboundQueue.close();
      await deliveryQueue.close();
      await redis.quit();
      await prisma.$disconnect();
    },
  };
}

let counter = 0;
export function uniqueEmail(prefix = 'user') {
  counter += 1;
  return `${prefix}${counter}-${Date.now()}@example.com`;
}

export const STRONG_PASSWORD = 'correct-horse-battery';

// Registers a new user through the API. Returns a supertest agent (which keeps
// the session cookie, like a browser) plus the response body.
export async function registerUser(app, overrides = {}) {
  const agent = request.agent(app);
  const payload = {
    email: uniqueEmail(),
    password: STRONG_PASSWORD,
    fullName: 'Test User',
    businessName: 'Padel Club Test',
    ...overrides,
  };
  const res = await agent.post('/api/v1/auth/register').send(payload);
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${JSON.stringify(res.body)}`);
  const cookie = res.headers['set-cookie'].map((c) => c.split(';')[0]).join('; ');
  return { agent, body: res.body, payload, cookie, csrf: res.body.csrfToken, businessId: res.body.business.id };
}

// Polls fn() until it returns a truthy value (or throws after timeoutMs).
export async function waitFor(fn, { timeoutMs = 5000, intervalMs = 50, message = 'condition' } = {}) {
  const start = Date.now();
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() - start > timeoutMs) throw new Error(`Timed out waiting for ${message}`);
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}
