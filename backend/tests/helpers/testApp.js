// Shared setup for integration tests: creates the test database if needed,
// applies migrations, builds the app, and wipes data between tests.
import { once } from 'node:events';
import pg from 'pg';
import request from 'supertest';
import { db } from '../../src/lib/db.js';
import { createRedis } from '../../src/lib/redis.js';
import { createLogger } from '../../src/lib/logger.js';
import { createApps } from '../../src/app.js';

const TABLES = ['audit_logs', 'user_sessions', 'business_members', 'businesses', 'users'];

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

export async function setupTestApp() {
  await ensureTestDatabase();
  await db.migrate.latest({ directory: './migrations' });
  const logger = createLogger('test');
  const redis = createRedis(logger);
  await once(redis, 'ready');
  const { publicApp, internalApp } = createApps({ redis, logger });

  return {
    app: publicApp,
    internalApp,
    db,
    redis,
    async reset() {
      await db.raw(`TRUNCATE ${TABLES.join(', ')} RESTART IDENTITY CASCADE`);
      await redis.flushdb(); // clears rate-limit counters
    },
    async close() {
      await redis.quit();
      await db.destroy();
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
  return { agent, body: res.body, payload, csrf: res.body.csrfToken, businessId: res.body.business.id };
}
