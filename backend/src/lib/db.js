// PostgreSQL access through Knex (a SQL query builder, see decision D3).
// One shared connection pool per process.
import knex from 'knex';
import { env } from '../config/env.js';

export const db = knex({
  client: 'pg',
  connection: env.DATABASE_URL,
  pool: { min: 0, max: 10 },
});

// Used by health checks: true if the database answers within the timeout.
export async function checkDb(timeoutMs = 2000) {
  try {
    await withTimeout(db.raw('SELECT 1'), timeoutMs);
    return true;
  } catch {
    return false;
  }
}

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms)),
  ]);
}
