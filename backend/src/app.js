// Builds the two Express apps without starting them, so tests can use them
// directly (supertest) and api.js can start them on real ports.
import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { checkDb } from './lib/db.js';
import { checkRedis } from './lib/redis.js';
import { requireJson } from './middleware/requireJson.js';
import { createErrorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { createRateLimiters } from './middleware/rateLimit.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { businessesRouter } from './modules/businesses/businesses.routes.js';
import { createWhatsAppService } from './modules/whatsapp/whatsapp.service.js';
import { createConversationsService } from './modules/messaging/conversations.service.js';
import { createOutboundService } from './modules/messaging/outbound.service.js';
import { internalRouter } from './modules/automation/internal.routes.js';
import { createHandoffService } from './modules/handoff/handoff.service.js';
import { createFloodService } from './modules/flood/flood.service.js';
import { createOrdersService } from './modules/orders/orders.service.js';
import { createMenusService } from './modules/menus/menus.service.js';
import { createCustomersService } from './modules/customers/customers.service.js';

// broker: live updates (modules/realtime/broker.js)
// commandsQueue / outboundQueue: BullMQ queues to the WhatsApp gateway
// automation: options for the Automation status page (tests replace the n8n check)
export function createApps({ redis, logger, broker, commandsQueue, outboundQueue, automation = {} }) {
  const limiters = createRateLimiters(redis);
  const whatsapp = createWhatsAppService({ commandsQueue, redis, broker });
  const conversations = createConversationsService({ broker });
  const outbound = createOutboundService({ outboundQueue, broker });
  const handoff = createHandoffService({ broker });
  const flood = createFloodService({ broker });
  const orders = createOrdersService({ outbound, broker });
  const menus = createMenusService({ outbound });
  const customers = createCustomersService({ broker });

  async function healthReport() {
    const [dbOk, redisOk] = await Promise.all([checkDb(), checkRedis(redis)]);
    return {
      ok: dbOk && redisOk,
      body: {
        status: dbOk && redisOk ? 'ok' : 'degraded',
        db: dbOk ? 'ok' : 'down',
        redis: redisOk ? 'ok' : 'down',
        time: new Date().toISOString(),
      },
    };
  }
  const health = async (_req, res) => {
    const { ok, body } = await healthReport();
    res.status(ok ? 200 : 503).json(body);
  };

  // -------------------------------------------------------------- public app
  const publicApp = express();
  publicApp.disable('x-powered-by');
  // Requests arrive through a proxy (Vite in development, Caddy/nginx in
  // production) on a private network. Trusting those addresses makes req.ip the
  // real client IP, which rate limiting and audit logs need.
  publicApp.set('trust proxy', 'loopback, uniquelocal');
  publicApp.use(helmet());
  publicApp.use(express.json({ limit: '100kb' }));
  publicApp.use(cookieParser());

  publicApp.get('/health', health);

  const apiV1 = express.Router();
  apiV1.use(requireJson);
  apiV1.get('/health', health);
  apiV1.use('/auth', authRouter({ limiters }));
  apiV1.use('/businesses', businessesRouter({ limiters, whatsapp, broker, conversations, outbound, handoff, flood, orders, customers, automation }));
  publicApp.use('/api/v1', apiV1);

  publicApp.use(notFoundHandler);
  publicApp.use(createErrorHandler(logger));

  // ------------------------------------------------------------ internal app
  // Only n8n calls this app. Every route needs the API key and a context token,
  // except health, which lets n8n check the backend is up.
  const internalApp = express();
  internalApp.disable('x-powered-by');
  internalApp.use(express.json({ limit: '100kb' }));
  internalApp.use('/internal/v1', internalRouter({ outbound, orders, menus, limiters, logger, broker }));
  internalApp.use(notFoundHandler);
  internalApp.use(createErrorHandler(logger));

  return { publicApp, internalApp };
}
