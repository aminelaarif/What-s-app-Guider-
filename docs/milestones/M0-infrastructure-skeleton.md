# M0: Repo & infrastructure skeleton

**Status:** done (approved 2026-12-18). All test steps below were run against the full Docker stack.

## Goal

One command, `docker compose up`, starts every service the platform needs: PostgreSQL, Redis, n8n, the Express API, the WhatsApp gateway process (still empty) and the React dev server. Each one reports that it is healthy. There are no features yet. M0 proves the foundation works before anything is built on it.

## What you'll learn

- How Docker Compose wires services together on a private network, and why only some ports are published.
- Named volumes: why PostgreSQL data, n8n data and (later) WhatsApp sessions must live in volumes and not inside containers.
- How environment variables get validated at startup, so a missing secret stops the app immediately instead of failing later.
- How the "one codebase, two entry points" idea (D1) looks in practice: `api.js` and `gateway.js` share `lib/` and `config/`.

## Files to be created

### Root
| File | Purpose |
|---|---|
| `docker-compose.yml` | Services: `postgres` (16), `redis` (7), `n8n`, `api`, `wa-gateway`, `frontend`. Private network, named volumes `pg_data`, `redis_data`, `n8n_data`, `wa_auth` (reserved for M3). Healthchecks on each service. |
| `.env.example` | Every variable with a comment: DB credentials, Redis password, n8n encryption key, `N8N_WEBHOOK_SECRET`, `N8N_INTERNAL_API_KEY`, `CONTEXT_TOKEN_SECRET`, ports. No real values. |
| `.gitignore`, `.dockerignore` | Keep `.env`, `node_modules`, session data and build output out of git and out of images. |

### Backend (`backend/`)
| File | Purpose |
|---|---|
| `package.json` | Express 5, pg, knex, ioredis, pino, zod; scripts `dev:api`, `dev:gateway` (Node `--watch`), `migrate`. |
| `Dockerfile` | Node 22 LTS, non-root user. **No Chromium yet.** It is added in M3, when the gateway needs it, to keep M0 images small. |
| `knexfile.js` + `migrations/.gitkeep` | Knex is configured but has no tables yet (tables start in M1). |
| `src/config/env.js` | zod schema for env vars; the process exits with a clear message if one is missing or invalid. |
| `src/lib/logger.js` | pino logger (pretty in dev, JSON in production). |
| `src/lib/db.js` | Knex instance + `checkDb()` (`SELECT 1`). |
| `src/lib/redis.js` | ioredis client + `checkRedis()` (`PING`). |
| `src/api.js` | Express app: `GET /health` on the public port (3000) and `GET /internal/v1/health` on the internal port (3001). Graceful shutdown on SIGTERM. |
| `src/gateway.js` | Placeholder gateway: connects to Redis, exposes `GET /health` on port 3002, logs "no WhatsApp clients yet". |

### Frontend (`frontend/`)
| File | Purpose |
|---|---|
| `package.json` | React 19, Vite, Tailwind CSS 4 (`@tailwindcss/vite`), lucide-react. |
| `vite.config.js` | Tailwind plugin + dev proxy: `/api` → `api:3000`, so the browser only ever talks to one origin. |
| `index.html`, `src/main.jsx`, `src/App.jsx`, `src/index.css` | One status page that calls `/api/health` and shows API, database and Redis as green or red badges with Lucide icons. |
| `Dockerfile` | Dev image running the Vite server (a production nginx image comes in M14). |

### n8n (`n8n/`)
| File | Purpose |
|---|---|
| `README.md` | How to open the editor, create the owner account, and export/import workflows to `workflows/`. |
| `workflows/.gitkeep` | Version-controlled workflows start in M7. |

## Ports in development

| Service | Host port | Published in production? |
|---|---|---|
| frontend (Vite) | 5173 | Via reverse proxy only |
| api public | 3000 | Via reverse proxy only |
| api internal | none (Docker network only) | Never |
| wa-gateway health | none | Never |
| n8n editor | 5678 (bound to 127.0.0.1) | Never public |
| postgres / redis | none by default (an override file can open them for local tools) | Never |

## How you'll test it

1. `cp .env.example .env` and fill in the values. The README's Quick start has a command that generates random secrets.
2. `docker compose up --build`
3. `docker compose ps` shows every service as `healthy`.
4. `curl http://localhost:3000/health` returns `{"status":"ok","db":"ok","redis":"ok"}`.
5. Open `http://localhost:5173`. The status page shows three green badges.
6. Open `http://localhost:5678` and create the n8n owner account.
7. Failure test: `docker compose stop postgres`. The health endpoint returns `503` with `"db":"down"` and the page shows a red badge. Start it again and everything goes green.
8. Config test: remove `N8N_WEBHOOK_SECRET` from `.env` and restart `api`. It refuses to start and prints which variable is missing.

## Not in M0

Any database tables, authentication, WhatsApp, n8n workflows and production deployment. Those start in M1 and later milestones.
