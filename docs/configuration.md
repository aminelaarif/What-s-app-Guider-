# Configuration

All settings live in the `.env` file at the root of the project. [`.env.example`](../.env.example) is the template. After a change, run:

```bash
docker compose up -d
```

Docker recreates only the services whose settings changed. The API and the gateway check their settings when they start. If one is missing or wrong, they stop and say which one in the logs.

Business settings, such as opening hours, FAQs and spam limits, are not here. They are in the dashboard.

## You must set these

| Setting | What it is |
|---|---|
| `POSTGRES_PASSWORD` | Database password. Letters and digits only. Set it before the first start: later changes don't affect an existing database |
| `REDIS_PASSWORD` | Redis password. Letters and digits only |
| `N8N_WEBHOOK_SECRET` | Signs what the API sends to n8n. At least 32 characters |
| `N8N_INTERNAL_API_KEY` | The key n8n uses to call the API. At least 32 characters |
| `CONTEXT_TOKEN_SECRET` | Signs the short-lived tokens that limit n8n to one conversation. At least 32 characters |
| `N8N_ENCRYPTION_KEY` | Encrypts what n8n stores. **Back it up**: without it, n8n can't read its saved credentials |

Generate values with `openssl rand -hex 32` (or `-hex 16` for the two passwords). Values that still start with `change-me` are refused for the three API secrets.

## AI

| Setting | Default | What it does |
|---|---|---|
| `GEMINI_API_KEY` | empty | Google Gemini key. Empty means keywords only. After a change, run `docker compose up -d n8n` and then `./n8n/scripts/import.sh` |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | The Gemini model |
| `GEMINI_BASE_URL` | Google's address | Only for tests with a stand-in |

Gemini's free limits are per Google project, so all businesses and numbers on this server share them.

## WhatsApp

| Setting | Default | What it does |
|---|---|---|
| `WA_PROVIDER` | `baileys` | `baileys` is real WhatsApp without a browser. `wwebjs` is real WhatsApp through Chromium. `fake` is test mode |
| `WA_INSTALL_CHROMIUM` | `false` | Set to `true` and rebuild for `wwebjs` |
| `WA_MAX_NUMBERS_PER_BUSINESS` | `5` | Numbers one business can add, up to 50 |
| `WA_QR_MAX_REFRESHES` | `5` | QR codes shown without a scan before the connection stops |
| `WA_RECONNECT_MAX_ATTEMPTS` | `6` | Failed reconnections before the number shows *Error* |
| `WA_RESTORE_STAGGER_MS` | `5000` | Pause between numbers when the gateway starts |
| `WA_WATCHDOG_INTERVAL_MS` | `60000` | How often each connection is checked |
| `WA_RECONCILE_INTERVAL_MS` | `60000` | How often running connections are compared with what the dashboard asks for |
| `WA_MAX_CLIENT_MEMORY_MB` | `700` | Only for `wwebjs`: restart a number's browser above this memory |

A number linked with one provider must scan a new QR code with the other.

## Media

| Setting | Default | What it does |
|---|---|---|
| `MEDIA_MAX_MB` | `16` | Larger files are not downloaded. Their name and size are kept |
| `MEDIA_RETENTION_DAYS` | `90` | Downloaded files are deleted after this. The messages stay |

## n8n and delivery

| Setting | Default | What it does |
|---|---|---|
| `N8N_DELIVERY_ENABLED` | `true` | `false` keeps messages waiting instead of sending them to n8n |
| `N8N_TIMEOUT_MS` | `10000` | How long the API waits for n8n |
| `N8N_RETRY_DELAYS_MS` | `10000,30000,120000,600000,1800000` | Waits before each retry. After the last one the message is marked *Failed for good* |
| `N8N_INTERNAL_API_KEY_PREVIOUS` | empty | The old key, while you [change keys](operations.md#change-the-secrets) |
| `GENERIC_TIMEZONE` | `Africa/Tunis` | n8n's own timezone. Each business has its own in the dashboard |
| `OUTBOUND_RETRY_DELAY_MS` | `5000` | Wait before a failed WhatsApp message is retried. It doubles each time |

## General

| Setting | Default | What it does |
|---|---|---|
| `NODE_ENV` | `development` | Keep `development` with the Docker Compose file of this version. `production` requires HTTPS for logging in, and no longer creates or updates the database tables at start |
| `LOG_LEVEL` | `debug` in `.env.example` | `fatal`, `error`, `warn`, `info`, `debug` or `trace` |
| `API_PORT` | `3000` | The public API, published on your machine |
| `INTERNAL_PORT` | `3001` | The API for n8n. Never published |
| `GATEWAY_PORT` | `3002` | The gateway's health check. Never published |
| `POSTGRES_DB`, `POSTGRES_USER` | `wa_platform` | Database name and user |
| `DATABASE_URL` | empty | Use your own PostgreSQL instead of the one in Docker. Hosted databases usually need `?sslmode=require` at the end |
