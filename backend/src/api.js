// Entry point 1 of 2: the Express API.
//
// It listens on TWO ports:
//   - API_PORT (public): called by the React dashboard, through the reverse proxy.
//   - INTERNAL_PORT (private): called only by n8n. Docker never publishes this port,
//     so it can't be reached from the internet even if a proxy rule is wrong.
import { once } from 'node:events';
import { env, isProduction } from './config/env.js';
import { createLogger } from './lib/logger.js';
import { prisma } from './lib/db.js';
import { migrate } from './lib/migrate.js';
import { createRedis } from './lib/redis.js';
import { onShutdown } from './lib/shutdown.js';
import { createApps } from './app.js';
import { createBroker } from './modules/realtime/broker.js';
import { startEventsConsumer } from './modules/whatsapp/events.consumer.js';
import { startInboundConsumer } from './modules/messaging/inbound.consumer.js';
import { createOutboundService } from './modules/messaging/outbound.service.js';
import { QUEUES, createQueue } from './lib/queues.js';
import { startCleanupJob } from './jobs/cleanup.js';
import { startAutoResumeJob } from './jobs/autoResume.js';
import { createDeliveryQueue, startDeliveryWorker } from './modules/automation/delivery.worker.js';

const logger = createLogger('api');
const redis = createRedis(logger);

// Rate limiting needs Redis, so wait for the first connection before serving.
await once(redis, 'ready');

// In development the schema is brought up to date automatically. In production
// migrations are a separate, deliberate deploy step (npm run migrate).
if (!isProduction) {
  const output = await migrate();
  logger.info({ prisma: output.trim().split('\n').slice(-1)[0] }, 'database migrations checked');
}

const broker = await createBroker({ redis, logger });
const commandsQueue = createQueue(QUEUES.commands);
const outboundQueue = createQueue(QUEUES.outbound);
const deliveryQueue = createDeliveryQueue();
const eventsConsumer = startEventsConsumer({ broker, commandsQueue, logger });
const inboundConsumer = startInboundConsumer({
  broker, logger, deliveryQueue, outbound: createOutboundService({ outboundQueue, broker }),
});
// N8N_DELIVERY_ENABLED=false (a machine without n8n): events are still recorded
// and wait as "pending" until delivery is turned on again.
const delivery = env.N8N_DELIVERY_ENABLED ? startDeliveryWorker({ queue: deliveryQueue, logger }) : null;
if (!delivery) logger.warn('n8n delivery is turned off (N8N_DELIVERY_ENABLED=false); events will wait');
const stopCleanup = startCleanupJob(logger);
const stopAutoResume = startAutoResumeJob({ broker, logger });

const { publicApp, internalApp } = createApps({ redis, logger, broker, commandsQueue, outboundQueue });

const publicServer = publicApp.listen(env.API_PORT, () =>
  logger.info({ port: env.API_PORT }, 'public API listening'),
);
const internalServer = internalApp.listen(env.INTERNAL_PORT, () =>
  logger.info({ port: env.INTERNAL_PORT }, 'internal API listening (n8n only)'),
);

onShutdown(logger, async () => {
  stopCleanup();
  stopAutoResume();
  await broker.close(); // ends open SSE streams so the servers can close
  await Promise.all([
    new Promise((resolve) => publicServer.close(resolve)),
    new Promise((resolve) => internalServer.close(resolve)),
  ]);
  await eventsConsumer.close();
  await inboundConsumer.close();
  await delivery?.close();
  await deliveryQueue.close();
  await commandsQueue.close();
  await outboundQueue.close();
  await Promise.allSettled([prisma.$disconnect(), redis.quit()]);
});
