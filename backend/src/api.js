// Entry point 1 of 2: the Express API.
//
// It listens on TWO ports:
//   - API_PORT (public): called by the React dashboard, through the reverse proxy.
//   - INTERNAL_PORT (private): called only by n8n. Docker never publishes this port,
//     so it can't be reached from the internet even if a proxy rule is wrong.
import express from 'express';
import { env } from './config/env.js';
import { createLogger } from './lib/logger.js';
import { db, checkDb } from './lib/db.js';
import { createRedis, checkRedis } from './lib/redis.js';
import { onShutdown } from './lib/shutdown.js';

const logger = createLogger('api');
const redis = createRedis(logger);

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

// ---------------------------------------------------------------- public app
const publicApp = express();
publicApp.disable('x-powered-by');
publicApp.use(express.json({ limit: '100kb' }));

publicApp.get('/health', async (_req, res) => {
  const { ok, body } = await healthReport();
  res.status(ok ? 200 : 503).json(body);
});

// The dashboard calls everything under /api. In development Vite forwards
// /api/* here; in production the reverse proxy does the same.
const apiV1 = express.Router();
apiV1.get('/health', async (_req, res) => {
  const { ok, body } = await healthReport();
  res.status(ok ? 200 : 503).json(body);
});
publicApp.use('/api/v1', apiV1);

publicApp.use((_req, res) => res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found' } }));

// -------------------------------------------------------------- internal app
const internalApp = express();
internalApp.disable('x-powered-by');
internalApp.use(express.json({ limit: '100kb' }));

// The only internal route without authentication, so n8n can check the backend is up.
// Every other /internal/v1 route (from M7) will require the API key + context token.
internalApp.get('/internal/v1/health', (_req, res) => res.json({ status: 'ok' }));
internalApp.use((_req, res) => res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found' } }));

// ------------------------------------------------------------------- startup
const publicServer = publicApp.listen(env.API_PORT, () =>
  logger.info({ port: env.API_PORT }, 'public API listening'),
);
const internalServer = internalApp.listen(env.INTERNAL_PORT, () =>
  logger.info({ port: env.INTERNAL_PORT }, 'internal API listening (n8n only)'),
);

onShutdown(logger, async () => {
  await Promise.all([
    new Promise((resolve) => publicServer.close(resolve)),
    new Promise((resolve) => internalServer.close(resolve)),
  ]);
  await Promise.allSettled([db.destroy(), redis.quit()]);
});
