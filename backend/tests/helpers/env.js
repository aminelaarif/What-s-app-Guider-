// Loaded before any test code (node --import). Points the app at a separate
// test database and Redis database, so tests never touch your development data.
//   postgres://.../wa_platform  →  postgres://.../wa_platform_test
//   redis://...:6379            →  redis://...:6379/15
process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = process.env.TEST_LOG_LEVEL ?? 'fatal';

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL must be set to run tests');
process.env.MAIN_DATABASE_URL = process.env.DATABASE_URL;

const dbUrl = new URL(process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL);
if (!process.env.TEST_DATABASE_URL && !dbUrl.pathname.endsWith('_test')) dbUrl.pathname += '_test';
process.env.DATABASE_URL = dbUrl.toString();

const redisUrl = new URL(process.env.TEST_REDIS_URL ?? process.env.REDIS_URL);
if (!process.env.TEST_REDIS_URL) redisUrl.pathname = '/15';
process.env.REDIS_URL = redisUrl.toString();

// Media files go to a temporary folder (the real volume is read-only in the API container).
process.env.MEDIA_DIR = `${process.env.TMPDIR ?? '/tmp'}/wa-media-test`;
process.env.OUTBOUND_RETRY_DELAY_MS = '50';
