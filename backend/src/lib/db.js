// PostgreSQL access through Prisma (decision D3, updated: Knex → Prisma).
// One shared client (and connection pool) per process.
//
// Simple reads and writes use Prisma's models (prisma.customers.findFirst...).
// Queries Prisma can't express (ON CONFLICT, forward-only status updates,
// trigram search...) use prisma.$queryRaw with a tagged template: values are
// always sent as parameters, never pasted into the SQL.
//
// Model and field names are the table and column names (snake_case), so rows
// from models and from raw SQL look the same to the rest of the code.
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, Prisma } from '../../generated/prisma/index.js';
import { env } from '../config/env.js';

export { Prisma };

export const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: env.DATABASE_URL, max: 10 }),
});

// Interactive transaction. `fn` receives a client to pass on as { trx }.
export function transaction(fn) {
  return prisma.$transaction(fn, { maxWait: 5000, timeout: 15000 });
}

// "Duplicate key": a unique index refused the row. Optionally checks which
// index (constraint name) it was.
export function isUniqueViolation(err, constraint) {
  if (!err) return false;
  const code = err.code ?? err.meta?.code;
  const pgCode = err.meta?.driverAdapterError?.cause?.originalCode ?? err.cause?.code ?? err.meta?.code;
  const unique = code === 'P2002' || pgCode === '23505' || code === '23505'
    || err.meta?.driverAdapterError?.cause?.kind === 'UniqueConstraintViolation';
  if (!unique || !constraint) return unique;
  const text = JSON.stringify({ meta: err.meta ?? null, message: err.message ?? '' });
  return text.includes(constraint);
}

// Used by health checks: true if the database answers within the timeout.
export async function checkDb(timeoutMs = 2000) {
  try {
    await withTimeout(prisma.$queryRaw`SELECT 1`, timeoutMs);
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
