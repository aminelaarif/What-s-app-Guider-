// Brings the database schema up to date with Prisma Migrate.
//
// Used by the API at start-up in development, by `npm run migrate`, and by
// the tests. Databases created before the switch from Knex already have the
// whole schema: the first Prisma migration (the baseline) is marked as
// applied for them instead of being run.
import { execFile } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import pg from 'pg';

const run = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PRISMA = path.join(ROOT, 'node_modules', '.bin', 'prisma');
export const BASELINE = '20261218000000_init';

async function needsBaseline(databaseUrl) {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const { rows } = await client.query(
      `SELECT to_regclass('public.users') IS NOT NULL AS has_schema,
              to_regclass('public._prisma_migrations') IS NOT NULL AS has_prisma`,
    );
    if (!rows[0].has_schema) return false; // empty database: run everything
    if (!rows[0].has_prisma) return true; // built by Knex
    const done = await client.query('SELECT 1 FROM _prisma_migrations WHERE migration_name = $1', [BASELINE]);
    return done.rowCount === 0;
  } finally {
    await client.end();
  }
}

const prisma = (args, databaseUrl) =>
  run(PRISMA, args, { cwd: ROOT, env: { ...process.env, DATABASE_URL: databaseUrl } });

// Returns Prisma's output (which migrations were applied).
export async function migrate(databaseUrl = process.env.DATABASE_URL) {
  if (await needsBaseline(databaseUrl)) {
    await prisma(['migrate', 'resolve', '--applied', BASELINE], databaseUrl);
  }
  const { stdout } = await prisma(['migrate', 'deploy'], databaseUrl);
  return stdout;
}

// `npm run migrate`
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  migrate()
    .then((out) => {
      console.log(out.trim());
      process.exit(0);
    })
    .catch((err) => {
      console.error(err.stderr || err.message);
      process.exit(1);
    });
}
