// Entry point 2 of 2: the WhatsApp gateway.
//
// Owns every WhatsApp client (one headless Chromium per number, via
// whatsapp-web.js) and the session files on the wa_auth volume. It runs apart
// from the API so a browser crash can't take the dashboard down, and an API
// redeploy doesn't disconnect WhatsApp.
//
//   wa-commands queue  →  SessionManager  →  wa-events queue
import http from 'node:http';
import { Worker } from 'bullmq';
import { env } from './config/env.js';
import { createLogger } from './lib/logger.js';
import { createRedis, checkRedis } from './lib/redis.js';
import { onShutdown } from './lib/shutdown.js';
import { QUEUES, bullConnection, createQueue } from './lib/queues.js';
import { SessionManager } from './providers/SessionManager.js';
import { createWwebjsProvider } from './providers/wwebjs/WwebjsProvider.js';
import { createFakeProvider } from './providers/fake/FakeProvider.js';

const logger = createLogger('wa-gateway');
const redis = createRedis(logger);

const provider =
  env.WA_PROVIDER === 'fake'
    ? createFakeProvider({ authDir: env.WA_AUTH_DIR, maxQrRefreshes: env.WA_QR_MAX_REFRESHES })
    : createWwebjsProvider({
        authDir: env.WA_AUTH_DIR,
        maxQrRefreshes: env.WA_QR_MAX_REFRESHES,
        executablePath: env.PUPPETEER_EXECUTABLE_PATH,
        logger,
      });
if (env.WA_PROVIDER === 'fake') logger.warn('WA_PROVIDER=fake: no real WhatsApp connection (test/demo mode)');

const eventsQueue = createQueue(QUEUES.events);
const manager = new SessionManager({
  provider,
  redis,
  workerId: env.WORKER_ID,
  authDir: env.WA_AUTH_DIR,
  logger,
  publish: (event) => eventsQueue.add(event.eventType, event),
});

// Commands from the API. Concurrency > 1 so one slow Chromium start doesn't
// block commands for other accounts; SessionManager prevents duplicates.
const commandWorker = new Worker(QUEUES.commands, (job) => manager.handleCommand(job.data), {
  connection: bullConnection(),
  concurrency: 5,
});
commandWorker.on('failed', (job, err) => logger.error({ err, command: job?.data }, 'command failed'));

const server = http.createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/health') {
    const redisOk = await checkRedis(redis);
    res.writeHead(redisOk ? 200 : 503, { 'content-type': 'application/json' });
    res.end(JSON.stringify({
      status: redisOk ? 'ok' : 'degraded',
      redis: redisOk ? 'ok' : 'down',
      provider: provider.name,
      clients: manager.size,
    }));
    return;
  }
  res.writeHead(404, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ error: { code: 'NOT_FOUND' } }));
});

server.listen(env.GATEWAY_PORT, () => {
  logger.info({ port: env.GATEWAY_PORT, provider: provider.name, workerId: env.WORKER_ID }, 'gateway ready');
});

onShutdown(logger, async () => {
  await commandWorker.close();
  await manager.shutdown();
  await new Promise((resolve) => server.close(resolve));
  await eventsQueue.close();
  await redis.quit().catch(() => {});
});
