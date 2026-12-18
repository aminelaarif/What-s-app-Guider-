// Entry point 2 of 2: the WhatsApp gateway.
//
// From M3 this process will own every whatsapp-web.js client (one headless
// Chromium per WhatsApp number) and the session files on the wa_auth volume.
// It runs separately from the API so that a browser crash can't take the
// dashboard down, and an API redeploy doesn't disconnect WhatsApp.
//
// In M0 it only connects to Redis and answers a health check.
import http from 'node:http';
import { env } from './config/env.js';
import { createLogger } from './lib/logger.js';
import { createRedis, checkRedis } from './lib/redis.js';
import { onShutdown } from './lib/shutdown.js';

const logger = createLogger('wa-gateway');
const redis = createRedis(logger);

// Plain node:http is enough here: the gateway has no public API, only this
// health endpoint on the private Docker network.
const server = http.createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/health') {
    const redisOk = await checkRedis(redis);
    res.writeHead(redisOk ? 200 : 503, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ status: redisOk ? 'ok' : 'degraded', redis: redisOk ? 'ok' : 'down', clients: 0 }));
    return;
  }
  res.writeHead(404, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ error: { code: 'NOT_FOUND' } }));
});

server.listen(env.GATEWAY_PORT, () => {
  logger.info({ port: env.GATEWAY_PORT }, 'gateway health endpoint listening');
  logger.info('no WhatsApp clients yet (they arrive in milestone M3)');
});

onShutdown(logger, async () => {
  await new Promise((resolve) => server.close(resolve));
  await redis.quit().catch(() => {});
});
