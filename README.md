# WhatsApp Business Automation Platform

A multi-tenant SaaS that lets service businesses (padel clubs, restaurants, gyms, salons, hotels, real-estate agencies…) automate WhatsApp customer communication: welcome messages, menus, FAQs, keyword replies, working hours, away messages and human handoff, all managed from a web dashboard.

> **Status: M11 (chat menus) and the Customers page built, per WhatsApp number; real-phone tests for M3 to M12 pending.** Next: the rest of M13 (overview, errors page, notifications). See [docs/milestones/M11-chat-menus.md](docs/milestones/M11-chat-menus.md) and [customers.md](docs/milestones/customers.md). The WhatsApp gateway now uses **Baileys** instead of whatsapp-web.js + Chromium (see `docs/milestones/baileys-switch.md`): after pulling, rebuild and scan the QR code once more for each number. The backend now uses **Prisma** for PostgreSQL (switched after M7, see `docs/milestones/prisma-switch.md`): after pulling, run `docker compose up -d --build`.

## Stack

| Layer | Technology |
|---|---|
| Frontend | React + Vite + JavaScript + Tailwind CSS + Lucide icons |
| Backend | Node.js + Express (JavaScript) |
| Database | PostgreSQL |
| Queues / cache | Redis (BullMQ) |
| WhatsApp | `Baileys` (QR auth, WebSocket, **no browser**), behind a provider layer so it can be swapped for the official Cloud API. `whatsapp-web.js` + Chromium stays available as `WA_PROVIDER=wwebjs` |
| Automation | n8n (webhooks + HTTP to backend) |
| Infra | Docker + Docker Compose |

## Quick start (development)

Requirements: Docker Desktop (or Docker Engine + Compose v2).

```bash
cp .env.example .env
# Replace every "change-me" value. This fills the secrets with random values:
for k in N8N_WEBHOOK_SECRET N8N_INTERNAL_API_KEY CONTEXT_TOKEN_SECRET N8N_ENCRYPTION_KEY; do
  sed -i.bak "s|^$k=.*|$k=$(openssl rand -hex 32)|" .env
done
sed -i.bak "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(openssl rand -hex 16)|; s|^REDIS_PASSWORD=.*|REDIS_PASSWORD=$(openssl rand -hex 16)|" .env
rm .env.bak

docker compose up --build
```

| What | Where |
|---|---|
| Dashboard (React) | http://localhost:5173 |
| System status page | http://localhost:5173/status |
| API health | http://localhost:3000/health |
| n8n editor | http://localhost:5678 |

Run the backend tests with `docker compose exec api npm test`. The full test steps for each milestone are in [docs/milestones](docs/milestones/), and ready-made API requests are in [docs/api](docs/api/).

## Architecture documents

| Doc | Contents (sections of the brief) |
|---|---|
| [01 — System architecture](docs/01-system-architecture.md) | §1 recommended architecture and alternatives · §2 message-flow diagram · §3 responsibilities · §4 folder structures · §5 WhatsApp session management and risks · §11 multi-business session strategy |
| [02 — Database schema](docs/02-database-schema.md) | §6 PostgreSQL tables, relationships, indexes, constraints, tenant isolation, text normalization |
| [03 — APIs, n8n, payloads, security](docs/03-api-n8n-contracts-security.md) | §7 API endpoints (public, internal, webhooks) · §8 n8n workflows and contracts · §9 example payloads · §10 backend↔n8n security · security and reliability checklist |
| [04 — Roadmap, decisions, migration](docs/04-roadmap-risks-migration.md) | §12 milestones with tests · §13 decisions and risks · §14 Cloud API migration |

## Architecture at a glance

```
Customer ─▶ WhatsApp ─▶ Baileys (wa-gateway)         ─▶ Redis ─▶ Express API ─▶ n8n
Customer ◀─ WhatsApp ◀─ Baileys (wa-gateway)         ◀─ Redis ◀─ Express API ◀─ n8n
                                                                   │
                                          PostgreSQL ◀─────────────┤
                                          React dashboard ◀── SSE ─┘
```

- **wa-gateway** owns every WhatsApp client (one Baileys WebSocket per number, no browser) and the session files. It knows nothing about businesses or automation.
- **Express API** owns tenants, data, security and the bridge to n8n.
- **n8n** decides what to reply, and can only reply inside the conversation it was given.
- **The frontend** only ever talks to the API.

## Important: Baileys (like whatsapp-web.js) is unofficial

It connects as a "linked device", speaking the same protocol as WhatsApp Web. It is not the WhatsApp Business Platform, carries a real risk of number restrictions or bans, and can break when WhatsApp changes its web app. The design keeps that risk contained and keeps a path open to the official Cloud API, per business, without rewriting automation or business logic. See [01 §5.6](docs/01-system-architecture.md#56-risks-of-whatsapp-webjs-you-must-accept-these-knowingly) and [04 §14](docs/04-roadmap-risks-migration.md#14-migration-strategy-whatsapp-webjs--whatsapp-cloud-api).
