// Validates environment variables once, at startup.
// If anything is missing or invalid the process exits immediately with a clear
// message, instead of failing later in a confusing way (e.g. on the first request).
import { z } from 'zod';

const secret = (name) =>
  z
    .string({ error: `${name} is required` })
    .min(32, `${name} must be at least 32 characters (generate one with: openssl rand -hex 32)`)
    .refine((v) => !v.startsWith('change-me'), `${name} still has the placeholder value from .env.example`);

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),

  DATABASE_URL: z.url({ error: 'DATABASE_URL must be a valid postgres:// URL' }),
  REDIS_URL: z.url({ error: 'REDIS_URL must be a valid redis:// URL' }),

  API_PORT: z.coerce.number().int().positive().default(3000),
  INTERNAL_PORT: z.coerce.number().int().positive().default(3001),
  GATEWAY_PORT: z.coerce.number().int().positive().default(3002),

  N8N_BASE_URL: z.url().default('http://n8n:5678'),
  N8N_WEBHOOK_SECRET: secret('N8N_WEBHOOK_SECRET'),
  N8N_INTERNAL_API_KEY: secret('N8N_INTERNAL_API_KEY'),
  CONTEXT_TOKEN_SECRET: secret('CONTEXT_TOKEN_SECRET'),
  // During a key rotation n8n may still use the old key for a while: both are accepted.
  N8N_INTERNAL_API_KEY_PREVIOUS: z.string().min(32).optional().or(z.literal('').transform(() => undefined)),
  // Send events to n8n (M7). Turn off on machines without n8n.
  N8N_DELIVERY_ENABLED: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),
  // Waits between delivery attempts, in ms (5 retries, then the event is "dead"). Tests shorten them.
  N8N_RETRY_DELAYS_MS: z
    .string()
    .default('10000,30000,120000,600000,1800000')
    .transform((v) => v.split(',').map((n) => Number(n.trim())))
    .refine((list) => list.length > 0 && list.every((n) => Number.isInteger(n) && n >= 0), 'Comma-separated milliseconds'),
  N8N_TIMEOUT_MS: z.coerce.number().int().min(100).default(10_000),

  // WhatsApp gateway
  //   baileys = real WhatsApp over a WebSocket, no browser (default)
  //   wwebjs  = real WhatsApp through whatsapp-web.js and Chromium (old way;
  //             needs the gateway image built with INSTALL_CHROMIUM=true)
  //   fake    = pretend provider for tests and demos
  WA_PROVIDER: z.enum(['baileys', 'wwebjs', 'fake']).default('baileys'),
  WA_AUTH_DIR: z.string().default('/data/wwebjs-auth'),
  // How many WhatsApp numbers one business can add on the Connections page.
  WA_MAX_NUMBERS_PER_BUSINESS: z.coerce.number().int().min(1).max(50).default(5),
  WA_QR_MAX_REFRESHES: z.coerce.number().int().min(1).max(20).default(5),
  PUPPETEER_EXECUTABLE_PATH: z.string().optional(),
  WA_RESTORE_STAGGER_MS: z.coerce.number().int().min(0).default(5_000),
  WA_RECONCILE_INTERVAL_MS: z.coerce.number().int().min(1_000).default(60_000),
  WA_WATCHDOG_INTERVAL_MS: z.coerce.number().int().min(1_000).default(60_000),
  WA_MAX_CLIENT_MEMORY_MB: z.coerce.number().int().min(100).default(700),
  WA_RECONNECT_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(50).default(6),
  // Media downloaded by the gateway (wa_media volume; the API mounts it read-only).
  MEDIA_DIR: z.string().default('/data/media'),
  MEDIA_MAX_MB: z.coerce.number().int().min(1).max(100).default(16),
  MEDIA_RETENTION_DAYS: z.coerce.number().int().min(1).max(3650).default(90),
  // Wait before the first retry of a failed reply (then doubles). Tests shorten it.
  OUTBOUND_RETRY_DELAY_MS: z.coerce.number().int().min(10).default(5_000),
  // Identifies this gateway process in locks and logs (defaults to the container hostname).
  WORKER_ID: z.string().default(process.env.HOSTNAME || 'gw-local'),
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  // The logger isn't created yet (it depends on this config), so use console here.
  console.error('\n❌ Invalid environment configuration:\n');
  for (const issue of parsed.error.issues) {
    console.error(`   • ${issue.path.join('.') || '(root)'}: ${issue.message}`);
  }
  console.error('\nCheck your .env file (see .env.example).\n');
  process.exit(1);
}

export const env = Object.freeze(parsed.data);
export const isProduction = env.NODE_ENV === 'production';
