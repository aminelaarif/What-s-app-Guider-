// Redis client. Later milestones use Redis for queues (BullMQ), the
// per-WhatsApp-account lock and pub/sub for live dashboard updates.
import { Redis } from 'ioredis';
import { env } from '../config/env.js';

export function createRedis(logger) {
  const redis = new Redis(env.REDIS_URL, {
    // Keep retrying forever with a capped delay: Redis restarting must not crash the app.
    retryStrategy: (times) => Math.min(times * 500, 5000),
    // Fail commands quickly while disconnected, so health checks report "down" instead of hanging.
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
  });
  redis.on('ready', () => logger.info('redis connected'));
  redis.on('error', (err) => logger.warn({ err: err.message }, 'redis error'));
  return redis;
}

export async function checkRedis(redis) {
  try {
    return (await redis.ping()) === 'PONG';
  } catch {
    return false;
  }
}
