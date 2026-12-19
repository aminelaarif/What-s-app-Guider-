// Entry point 2 of 2: the WhatsApp gateway.
//
// Owns every WhatsApp client (one Baileys WebSocket per number by default, no
// browser) and the session files on the wa_auth volume. It runs apart from the
// API so a WhatsApp problem can't take the dashboard down, and an API redeploy
// doesn't disconnect WhatsApp.
//
//   wa-commands queue  →  SessionManager  →  wa-events queue (connection status)
//                                         →  wa-inbound queue (messages)
import http from 'node:http';
import { once } from 'node:events';
import { Worker } from 'bullmq';
import { env } from './config/env.js';
import { createLogger } from './lib/logger.js';
import { createRedis, checkRedis } from './lib/redis.js';
import { onShutdown } from './lib/shutdown.js';
import { QUEUES, bullConnection, createQueue, queueInboundMessage } from './lib/queues.js';
import { SessionManager } from './providers/SessionManager.js';
import { startOutboundWorker } from './providers/outbound.js';
import { deleteMediaOlderThan } from './providers/mediaStore.js';
import { createBaileysProvider } from './providers/baileys/BaileysProvider.js';
import { createFakeProvider } from './providers/fake/FakeProvider.js';
import { gatewayStore } from './modules/whatsapp/accounts.repository.js';
import { prisma } from './lib/db.js';

const logger = createLogger('wa-gateway');

// All WhatsApp numbers share this one process. By default Node 22 exits when a
// promise rejects and nobody handles it, which would disconnect EVERY number
// because of one forgotten error. Log it and keep running instead: the
// watchdog and SessionManager restart the one number that is actually broken.
process.on('unhandledRejection', (reason) => {
  logger.error({ err: reason }, 'unhandled promise rejection (gateway kept running)');
});
// A thrown error that nothing caught leaves the process in an unknown state:
// log it and stop cleanly (logins are saved), then Docker starts us again.
process.on('uncaughtException', (err) => {
  logger.fatal({ err }, 'uncaught exception, shutting down');
  process.kill(process.pid, 'SIGTERM');
});
const redis = createRedis(logger);

// Picks the WhatsApp library. whatsapp-web.js is only loaded when asked for,
// so the default image doesn't need Chromium at all.
async function createProvider() {
  const common = {
    authDir: env.WA_AUTH_DIR,
    mediaDir: env.MEDIA_DIR,
    maxMediaBytes: env.MEDIA_MAX_MB * 1024 * 1024,
    maxQrRefreshes: env.WA_QR_MAX_REFRESHES,
    logger,
  };
  if (env.WA_PROVIDER === 'fake') {
    return createFakeProvider({ authDir: env.WA_AUTH_DIR, mediaDir: env.MEDIA_DIR, maxQrRefreshes: env.WA_QR_MAX_REFRESHES });
  }
  if (env.WA_PROVIDER === 'wwebjs') {
    const { createWwebjsProvider } = await import('./providers/wwebjs/WwebjsProvider.js');
    return createWwebjsProvider({ ...common, executablePath: env.PUPPETEER_EXECUTABLE_PATH });
  }
  return createBaileysProvider(common);
}
const provider = await createProvider();
if (env.WA_PROVIDER === 'fake') logger.warn('WA_PROVIDER=fake: no real WhatsApp connection (test/demo mode)');

const eventsQueue = createQueue(QUEUES.events);
const inboundQueue = createQueue(QUEUES.inbound);
const manager = new SessionManager({
  provider,
  redis,
  workerId: env.WORKER_ID,
  authDir: env.WA_AUTH_DIR,
  logger,
  store: gatewayStore,
  publish: (event) => eventsQueue.add(event.eventType, event),
  publishMessage: (message) => queueInboundMessage(inboundQueue, message),
  options: {
    restoreStaggerMs: env.WA_RESTORE_STAGGER_MS,
    reconcileIntervalMs: env.WA_RECONCILE_INTERVAL_MS,
    watchdogIntervalMs: env.WA_WATCHDOG_INTERVAL_MS,
    maxMemoryMb: env.WA_MAX_CLIENT_MEMORY_MB,
    reconnectMaxAttempts: env.WA_RECONNECT_MAX_ATTEMPTS,
  },
});

// Commands from the API. Concurrency > 1 so one slow Chromium start doesn't
// block commands for other accounts; SessionManager prevents duplicates.
const commandWorker = new Worker(QUEUES.commands, (job) => manager.handleCommand(job.data), {
  connection: bullConnection(),
  concurrency: 5,
});
commandWorker.on('failed', (job, err) => logger.error({ err, command: job?.data }, 'command failed'));

// Replies to send (M6). SessionManager paces them per number.
const outboundWorker = startOutboundWorker({ manager, logger });

// Daily: delete downloaded media older than MEDIA_RETENTION_DAYS (the messages stay).
async function cleanMedia() {
  const cutoff = new Date(Date.now() - env.MEDIA_RETENTION_DAYS * 24 * 3600_000);
  const deleted = await deleteMediaOlderThan(env.MEDIA_DIR, cutoff);
  if (deleted) logger.info({ deleted, retentionDays: env.MEDIA_RETENTION_DAYS }, 'old media files deleted');
}
const mediaCleanup = setInterval(() => cleanMedia().catch((err) => logger.error({ err }, 'media cleanup failed')), 24 * 3600_000);
mediaCleanup.unref();
cleanMedia().catch((err) => logger.error({ err }, 'media cleanup failed'));

const server = http.createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/health') {
    const redisOk = await checkRedis(redis);
    res.writeHead(redisOk ? 200 : 503, { 'content-type': 'application/json' });
    res.end(JSON.stringify({
      status: redisOk ? 'ok' : 'degraded',
      redis: redisOk ? 'ok' : 'down',
      provider: provider.name,
      ...manager.summary(),
    }));
    return;
  }
  res.writeHead(404, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ error: { code: 'NOT_FOUND' } }));
});

server.listen(env.GATEWAY_PORT, () => {
  logger.info({ port: env.GATEWAY_PORT, provider: provider.name, workerId: env.WORKER_ID }, 'gateway ready');
});

// Platform alert: the gateway restarting over and over usually means a crash loop.
async function recordBoot() {
  const key = 'wa:gateway:boots';
  const now = Date.now();
  await redis.zadd(key, now, `${env.WORKER_ID}:${now}`);
  await redis.zremrangebyscore(key, 0, now - 60 * 60_000);
  const boots = await redis.zcard(key);
  if (boots > 3) logger.error({ alert: true, bootsLastHour: boots }, 'ALERT: WhatsApp gateway restarted many times in the last hour');
}

// Registered before the restore so a stop during startup is still clean.
onShutdown(logger, async () => {
  await commandWorker.close();
  await outboundWorker.close();
  clearInterval(mediaCleanup);
  await manager.shutdown();
  await new Promise((resolve) => server.close(resolve));
  await eventsQueue.close();
  await inboundQueue.close();
  await prisma.$disconnect();
  await redis.quit().catch(() => {});
}, { timeoutMs: 25_000 }); // stop_grace_period is 30 s in docker-compose.yml

// Restore saved sessions, then keep reconciling and watching them.
if (redis.status !== 'ready') await once(redis, 'ready');
await recordBoot();
await manager.startBackground();
