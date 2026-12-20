# 01 — System Architecture

Covers: recommended architecture and alternatives (§1), the message-flow diagram (§2), what each technology is responsible for (§3), folder structures (§4), WhatsApp session management (§5) and the multi-business session strategy (§11).

---

## 1. Recommended system architecture

### 1.1 Three approaches considered

| | **A. Single Express process** | **B. API + WhatsApp Gateway worker** (recommended) | **C. One container per business** |
|---|---|---|---|
| Shape | Express serves the dashboard API *and* runs every `whatsapp-web.js` client in the same Node process | One backend codebase, two entry points: `api` (HTTP) and `wa-gateway` (owns all WhatsApp clients). They talk through Redis. | An orchestrator starts a dedicated container (Chromium + client) per WhatsApp account |
| Effort for a solo dev | Lowest | Low–medium | High (orchestration, networking, image management) |
| Fault isolation | A Chromium crash or memory leak can take down the dashboard API | API keeps working when a browser hangs; API restarts don't drop WhatsApp sessions | Best |
| Deploys | Every API deploy restarts all WhatsApp sessions (each needs ~10–30 s to restore) | You can redeploy the API many times a day without touching sessions | Per-tenant |
| Scaling | Vertical only | Add more gateway workers and shard accounts between them | Horizontal by design |
| When it fits | Prototype with 1 account | First commercial version, 1–~30 accounts per server | Hundreds of accounts |

### 1.2 Recommendation: B, "API + WhatsApp Gateway", in one repository

Why:

- **Each `whatsapp-web.js` client is a real headless Chromium.** It typically uses 150–400 MB of RAM and can hang, leak, or crash. That is a very different failure profile from a stateless HTTP API, so they should not share a process.
- **Restarts are expensive for WhatsApp, cheap for the API.** Separating them lets you iterate on the API without logging every business out of WhatsApp for 30 seconds.
- **It is the natural seam for the future Cloud API migration.** The gateway *is* the provider layer. Replacing it with a Cloud API adapter doesn't touch the API or n8n.
- **It stays simple.** Same codebase, same language, same Docker image, just two start commands (`node src/api.js` and `node src/gateway.js`). No Kubernetes, no microservice sprawl.

Redis, which you'd want anyway for queues and retries, becomes the bridge between the two processes.

### 1.3 Containers (Docker Compose)

```
┌─────────────────────────── docker network: internal ───────────────────────────┐
│                                                                                │
│  ┌──────────┐   REST + SSE    ┌──────────┐  commands/events  ┌──────────────┐   │
│  │ frontend │ ─────────────▶  │   api    │ ◀──── Redis ────▶ │  wa-gateway  │   │
│  │ (nginx + │                 │ Express  │   (BullMQ +       │ whatsapp-web │   │
│  │  React)  │                 │          │    pub/sub)       │ .js clients  │   │
│  └──────────┘                 └────┬─────┘                   └──────┬───────┘   │
│        ▲                           │  ▲                             │           │
│        │                 signed    │  │ /internal/v1 (API key       │ volume:   │
│        │                 webhook   ▼  │ + context token)            ▼ wa_auth   │
│        │                       ┌──────────┐                  (LocalAuth files)  │
│        │                       │   n8n    │                                     │
│        │                       └──────────┘                                     │
│        │                  ┌────────────┐   ┌─────────┐                          │
│        │                  │ PostgreSQL │   │  Redis  │                          │
│        │                  └────────────┘   └─────────┘                          │
└────────┼───────────────────────────────────────────────────────────────────────┘
         │ HTTPS (reverse proxy: Caddy or nginx)
    Browser (business user)
```

Only the reverse proxy is exposed to the internet. It routes `/` to the frontend and `/api` to the API. **n8n's editor is not public** (reach it over an SSH tunnel or VPN, or behind the proxy with separate auth). PostgreSQL, Redis and the gateway have no public ports.

### 1.4 Supporting libraries (kept deliberately small)

| Need | Choice | Why |
|---|---|---|
| DB access + migrations | **Prisma** (7, with the `pg` driver adapter) | A readable schema file (`prisma/schema.prisma`), typed model queries for simple reads and writes, and Prisma Migrate. Queries Prisma can't express (ON CONFLICT, row locks, forward-only status updates, trigram search) stay as SQL through `$queryRaw`, whose values are always sent as parameters. Switched from Knex after M7 (see `docs/milestones/prisma-switch.md`). |
| Validation | **zod** | One schema validates request bodies, internal payloads and env vars |
| Queues / retries | **BullMQ** (on Redis) | Retries with backoff, delayed jobs, per-account concurrency |
| Logging | **pino** | Fast structured JSON logs; one `requestId`/`eventId` follows a message end to end |
| Passwords | **argon2** (argon2id) | Current best-practice password hashing |
| Realtime to dashboard | **Server-Sent Events (SSE)** | QR codes, status changes and new messages flow server→browser only; actions use REST. SSE needs no extra library. |
| Frontend data | **TanStack Query** + React Router | Caching, pagination and refetching without writing it by hand |
| i18n | **i18next** | Mature, supports RTL switching and pluralisation |

---

## 2. Message-flow diagram

### 2.1 End to end

```mermaid
sequenceDiagram
    autonumber
    actor C as Customer
    participant WA as WhatsApp servers / Web
    participant GW as wa-gateway (whatsapp-web.js)
    participant R as Redis (BullMQ)
    participant API as Express API
    participant DB as PostgreSQL
    participant N8N as n8n

    C->>WA: "Hello"
    WA->>GW: message event (client for account X)
    GW->>R: enqueue wa.inbound {accountId, raw}
    R->>API: inbound worker picks job
    API->>DB: resolve account → business, upsert customer & conversation
    API->>DB: insert message (unique provider_message_id → dedupe)
    API->>API: normalize + compute context (first contact? open now? human handling?)
    API->>DB: insert webhook_events (pending)
    API->>N8N: POST /webhook/wa-incoming (HMAC-signed, context token)
    N8N->>API: GET /internal/v1/... (FAQs, menu, customer) with API key + context token
    N8N->>API: POST /internal/v1/messages/send (Idempotency-Key)
    API->>DB: validate (handoff? tenant? rate) → insert outgoing message (queued)
    API->>R: enqueue wa.outbound
    R->>GW: gateway worker for account X
    GW->>WA: client.sendMessage()
    WA->>C: reply
    GW->>R: wa.events message_ack / sent
    R->>API: update message status
    API-->>API: publish to SSE
    Note over API: Dashboard sees conversation update live
```

### 2.2 The same thing in one line

```
Customer → WhatsApp Web → whatsapp-web.js (wa-gateway) → Redis → Backend API → n8n
        ← WhatsApp Web ← whatsapp-web.js (wa-gateway) ← Redis ← Backend API ← n8n
```

### 2.3 Why Redis sits between the gateway and the API

- If the API is down or slow, inbound messages wait in a durable queue instead of being lost.
- If n8n is down, the API retries delivery with backoff (BullMQ) and the dashboard shows it as an automation error.
- Outbound sends are serialized **per account** (concurrency 1 per WhatsApp number) with a small delay. That keeps message order and avoids bursts that look like spam to WhatsApp.

---

## 3. Responsibilities of each technology

| Component | Owns | Must never |
|---|---|---|
| **whatsapp-web.js (inside `wa-gateway`)** | One `Client` per WhatsApp account. QR generation, authentication, the session files, receiving messages, sending messages, `message_ack` delivery events, connection-state events. | Know about businesses, n8n, or automation rules. It only knows `accountId`. |
| **Express API** | Authentication and roles, tenant isolation, CRUD for all settings, mapping account→business, normalizing events, persisting customers/conversations/messages, signing and forwarding events to n8n, validating every send request, SSE to the dashboard, audit logs. | Run Chromium or hold WhatsApp sessions. Trust a `business_id` sent by n8n or the browser. |
| **n8n** | All message analysis and deciding *what to reply*: language, intent, which FAQ/keyword rule answers (Google Gemini, with a keyword fallback), welcome, hours, away, handoff. It gets every per-number setting inside the webhook, and calls the API to report its analysis and to send. | Access WhatsApp clients, session files, or PostgreSQL directly. Be reachable from the browser. |
| **React frontend** | Dashboard UI, QR display, conversations inbox, settings forms, RTL/i18n. | Talk to n8n or the gateway. See session credentials. Enforce security (it only hides buttons, and the API enforces). |
| **PostgreSQL** | Source of truth for all persistent business data and WhatsApp session *metadata*. | Hold the Chromium session directory (see §5.2). |
| **Redis** | Queues (inbound, outbound, n8n delivery), the per-account session lock, pub/sub for SSE fan-out, rate-limit counters, QR codes (short TTL). | Be the only copy of anything important. Everything in Redis can be lost and rebuilt. |
| **Docker Compose** | Reproducible local and production environment, named volumes, private network. | — |

### How they talk (summary)

| From → To | Transport | Auth |
|---|---|---|
| Browser → API | HTTPS REST + SSE | httpOnly session cookie + CSRF token |
| API ↔ wa-gateway | Redis (BullMQ queues + pub/sub) | Private network; Redis password |
| API → n8n | HTTP POST to n8n Webhook node | HMAC-SHA256 signature + timestamp |
| n8n → API | HTTP to `/internal/v1/*` | Bearer API key + per-event context token (JWT) |
| API → PostgreSQL | TCP | DB user with least privilege |

---

## 4. Folder structures

### 4.1 Repository root

```
whatsapp-automation/
├── docker-compose.yml            # postgres, redis, n8n, api, wa-gateway, frontend
├── docker-compose.override.yml   # dev-only: hot reload, exposed ports
├── .env.example                  # every variable documented, no secrets
├── docs/                         # these documents + ADRs (architecture decision records)
├── backend/
├── frontend/
└── n8n/
```

### 4.2 Backend (`backend/`): one codebase, two entry points

```
backend/
├── package.json
├── prisma.config.js              # Prisma CLI settings (schema path, migrations, DATABASE_URL)
├── prisma/
│   ├── schema.prisma             # every table, as Prisma models (snake_case, same as the columns)
│   └── migrations/               # SQL migrations, applied by `npm run migrate` / at dev start-up
├── Dockerfile                    # includes Chromium deps; same image for api and gateway
├── seeds/                        # demo business, demo FAQs
├── src/
│   ├── api.js                    # entry: Express HTTP server + queue consumers
│   ├── gateway.js                # entry: WhatsApp session manager (no HTTP except /health)
│   ├── config/
│   │   └── env.js                # zod-validated env vars; app refuses to start if invalid
│   ├── lib/                      # cross-cutting: db.js, redis.js, logger.js, queues.js, errors.js, crypto.js
│   ├── middleware/
│   │   ├── requireAuth.js        # session cookie → req.user
│   │   ├── requireMembership.js  # :businessId in path → req.business + req.role (tenant gate)
│   │   ├── requireRole.js
│   │   ├── requireInternalAuth.js# n8n API key + context-token verification
│   │   ├── validate.js           # zod body/query/params
│   │   ├── rateLimit.js
│   │   └── errorHandler.js
│   ├── modules/                  # feature modules: routes → controller → service → repository
│   │   ├── auth/
│   │   ├── businesses/
│   │   ├── members/
│   │   ├── whatsapp/             # accounts, connect/logout commands, session status
│   │   ├── customers/
│   │   ├── conversations/        # includes handoff + assignments
│   │   ├── messages/             # inbound pipeline, outbound service, dedupe
│   │   ├── welcome/
│   │   ├── faqs/
│   │   ├── keywords/
│   │   ├── menus/
│   │   ├── hours/                # business_hours, holidays, "is open now" calculator
│   │   ├── away/
│   │   ├── automation/           # n8n forwarder, per-number settings for the webhook, errors
│   │   ├── realtime/             # SSE endpoint + Redis pub/sub subscriber
│   │   ├── analytics/
│   │   └── audit/
│   ├── internal/                 # /internal/v1 router (n8n-facing), reuses module services
│   ├── providers/                # ← the migration seam (see 04-roadmap §14)
│   │   ├── WhatsAppProvider.js   # interface / contract documentation
│   │   ├── wwebjs/
│   │   │   ├── SessionManager.js # owns Map<accountId, ClientWrapper>, locks, restore on boot
│   │   │   ├── ClientWrapper.js  # one whatsapp-web.js Client + state machine + watchdog
│   │   │   ├── normalize.js      # wwebjs Message → internal InboundMessage
│   │   │   └── authStore.js      # LocalAuth paths, cleanup on logout
│   │   └── cloudapi/             # (future) webhook receiver + Graph API sender
│   └── workers/
│       ├── inbound.worker.js     # wa.inbound → persist → n8n.deliver
│       ├── n8nDelivery.worker.js # signed POST to n8n with retries
│       └── outbound.worker.js    # (runs in gateway) wa.outbound → client.sendMessage
└── tests/
    ├── unit/                     # keywords, hours calculator, normalizer, signatures
    └── integration/              # supertest against API with a test DB
```

**Module pattern (example `faqs/`):** `faqs.routes.js` (URL + middleware), `faqs.schemas.js` (zod), `faqs.controller.js` (HTTP in/out only), `faqs.service.js` (business rules), `faqs.repository.js` (SQL; **every function takes `businessId` as its first argument**). That last rule is the main tenant-isolation habit in code.

### 4.3 Frontend (`frontend/`)

```
frontend/
├── package.json, vite.config.js, tailwind.config.js, index.html
└── src/
    ├── main.jsx, App.jsx
    ├── routes/                   # route table, protected routes
    ├── layouts/                  # DashboardLayout (sidebar, topbar, business switcher)
    ├── pages/
    │   ├── Overview/
    │   ├── Connections/          # QR modal, status card, event log
    │   ├── Conversations/        # inbox list + thread view + customer panel
    │   ├── Customers/
    │   ├── AutomatedReplies/     # hub linking welcome/FAQ/keywords/menus
    │   ├── WelcomeMessages/
    │   ├── Faqs/
    │   ├── ChatMenus/
    │   ├── WorkingHours/
    │   ├── AwayMessages/
    │   ├── KeywordRules/
    │   ├── AutomationStatus/
    │   ├── Settings/
    │   └── Auth/                 # login, register, accept invite
    ├── components/
    │   ├── ui/                   # Button, Input, Select, Modal, Table, Badge, Tabs, EmptyState, Toggle
    │   └── domain/               # ConnectionStatusBadge, MessageBubble, LanguageTabs, ...
    ├── features/                 # per-domain hooks + API calls: useConversations(), useFaqs() ...
    ├── lib/
    │   ├── apiClient.js          # fetch wrapper: credentials, CSRF header, error mapping
    │   ├── sse.js                # EventSource with reconnect
    │   └── format.js             # dates in business timezone, phone formatting
    ├── i18n/
    │   ├── index.js              # i18next setup; sets <html dir="rtl"> for ar / ar-TN
    │   └── locales/{en,fr,ar,ar-TN}/common.json
    └── styles/index.css          # Tailwind layers; use logical utilities (ms-*, pe-*) for RTL
```

### 4.4 n8n (`n8n/`)

n8n stores workflows in its own database, so this folder is how they get **version control**:

```
n8n/
├── README.md                     # how to build/import, env vars (Gemini), workflow table
├── package.json                  # npm test (Code-node logic) and npm run build
├── src/                          # the code inside the Code nodes, testable with node --test
│   ├── decide.js                 # fixed checks, fallback analysis, actions plan, Gemini prompt/schema
│   ├── gemini.js                 # Gemini call: timeout, retry on 5xx, pause on 429
│   ├── act.js                    # runs the actions (send, handoff, language list)
│   ├── keywords.js, language.js, normalize.js   # the keyword fallback (no AI)
├── tests/
├── workflows/                    # generated by scripts/build.mjs, then imported
│   ├── 00-incoming-message-handler.json   # verify HMAC → 15 Decide → 80 Act → report + ack
│   ├── 15-decide.json            # fixed checks, then Gemini (or the keyword fallback)
│   ├── 16-test-a-message.json    # dashboard "Test a message" (dry run)
│   ├── 80-act.json               # runs the planned actions through the API
│   └── 90-automation-error-handler.json
└── scripts/
    ├── build.mjs                 # inlines src/*.js into the workflow JSON
    └── import.sh
```

Credentials are **never** exported into git. They're created once in n8n (Header Auth for the API key, and the HMAC secret as an n8n env var).

---

## 5. WhatsApp session-management architecture

### 5.1 State machine per WhatsApp account

```
            connect()                qr event                 scanned
 DISCONNECTED ───────▶ INITIALIZING ─────────▶ QR_PENDING ─────────▶ AUTHENTICATING
      ▲                     │                      │  qr refresh (new code ~every 20–60 s)
      │                     │                      │  after N refreshes w/o scan → QR_EXPIRED
      │                     │ (saved session)      ▼
      │                     └──────────────▶ AUTHENTICATING ──auth_failure──▶ AUTH_FAILED
      │                                            │ ready
      │        disconnected (LOGOUT)               ▼
      ├──────────────────────────────────────── CONNECTED ◀──── reconnect ok ─┐
      │        (user logged out on phone)          │ disconnected (other)      │
      │                                            ▼                           │
      │                                       RECONNECTING ── backoff retry ───┘
      │                                            │ gives up after N attempts
      └──────────────────── LOGGED_OUT / FAILED ◀──┘
```

Every transition is (1) written to `whatsapp_sessions` (current state), (2) appended to `whatsapp_connection_events` (history), and (3) published on Redis so the dashboard updates live over SSE.

| whatsapp-web.js event | Our handling |
|---|---|
| `qr` | Store QR string in Redis (`wa:qr:{accountId}`, TTL 60 s), publish to dashboard, count refreshes. After e.g. 5 unscanned QR codes, destroy the client and set `QR_EXPIRED`. The user clicks "Generate new QR". This stops a forgotten tab from running Chromium forever. |
| `authenticated` | `AUTHENTICATING` |
| `auth_failure` | `AUTH_FAILED`, wipe the session directory (it is unusable), notify. |
| `ready` | `CONNECTED`. Store `wa_id` (the phone's WhatsApp ID), push name, `last_connected_at`. **Check the phone number isn't already connected to another business** (unique constraint). |
| `change_state` | Log it. Used by the watchdog. |
| `disconnected` (reason `LOGOUT`) | `LOGGED_OUT`: the user unlinked the device from their phone. Delete local session files, require a new QR. |
| `disconnected` (other) | `RECONNECTING`: destroy and re-initialize with exponential backoff (5 s, 15 s, 45 s, 2 min, 5 min, cap 15 min) and alert after N failures. |
| `message` | Enqueue `wa.inbound`. Ignore `status@broadcast`, and groups too in v1 (decision in 04 §13). |
| `message_create` (fromMe) | Captures messages the business typed *on the phone itself*, so the history stays complete. Mark `sender_type = 'phone'`. |
| `message_ack` | Map ack levels (`-1` error, `0` pending, `1` server, `2` device, `3` read, `4` played) → `failed/queued/sent/delivered/read/played`. |

### 5.2 Persistent authentication: LocalAuth evaluated

**How `LocalAuth` works:** it points Chromium's user-data directory at `{dataPath}/session-{clientId}`. That directory *is* the login. Anyone with a copy can impersonate the linked device. Size is typically 50–300 MB per account and grows with cache.

**Decision for v1: `LocalAuth`**, with these rules:

- `clientId` = the `whatsapp_accounts.id` UUID. It's never a phone number or business name, so paths leak nothing and can't collide.
- `dataPath` = `/data/wwebjs-auth` mounted from a **named Docker volume** `wa_auth`. Never `/tmp`, never inside the image, never inside the code directory, never served by any web server.
- Only the gateway container mounts this volume. The API, n8n and the frontend have no access to it.
- Directory permissions `0700`, container runs as a non-root user.
- On logout or delete: `client.logout()` then `client.destroy()`, then remove the directory, and record it in the audit log.
- Back up the volume (encrypted) nightly. **Caveat:** restoring an old session snapshot often fails because WhatsApp rotates keys, so a backup mainly saves you from re-scanning after disk loss within a short window. The real recovery plan is "business re-scans the QR". The UI must make that easy.

**Why not store sessions in PostgreSQL columns?** It's a full Chromium profile directory, not a token. Putting it in a `bytea` column means zipping and unzipping hundreds of MB on every save, bloating backups, and giving any DB reader full account takeover.

**Alternative for later: `RemoteAuth`.** It zips the session and stores it in a remote store (S3-compatible or MongoDB). It's needed only when gateway workers run on **multiple machines** and an account must be able to move between them. Adopt it at that point (Phase 3 in §11), with an encrypted bucket.

### 5.3 Restoration after restart

On `gateway.js` boot:

1. Read all accounts with `desired_state = 'connected'` that are assigned to this worker.
2. For each: acquire the Redis lock (see §11), then start a client with the existing LocalAuth directory. **Stagger starts** (e.g. one every 5–10 s) so 20 Chromiums don't spin up at once.
3. If the directory is missing or `auth_failure` fires, set the state to `QR_PENDING`/`LOGGED_OUT` and notify the business ("Please reconnect WhatsApp").

`desired_state` (what the user wants) is kept separate from `status` (what is actually happening). That's what lets the gateway reconcile after crashes. A reconcile loop every 60 s fixes drift, for example "desired connected, but no client is running".

### 5.4 Connection monitoring (watchdog)

`whatsapp-web.js` can get stuck with Chromium alive but the page broken. Every 60 s per client:

- `await client.getState()` with a timeout (e.g. 15 s). If it is not `CONNECTED` or times out twice in a row, restart the client.
- Track `last_seen_at` (last successful heartbeat) and `last_message_at`. The dashboard shows "Last active 3 minutes ago".
- Track Chromium RSS memory. Above a threshold (e.g. 700 MB), schedule a graceful restart during a quiet period.
- Expose `/health` on the gateway: process up, Redis reachable, counts per state.

### 5.5 Logging and error reporting

- Structured logs with `accountId`, `businessId`, `state`, `event`. **Never log QR strings, message bodies at info level, or session paths' contents.**
- Connection history in `whatsapp_connection_events` is visible to the business on the Connections page.
- Platform-level alerts (later: email/Telegram to you): an account stuck in `RECONNECTING`, repeated `auth_failure`, the gateway restarting often.

### 5.6 Risks of whatsapp-web.js (you must accept these knowingly)

1. **It is unofficial.** It automates WhatsApp Web in a browser. WhatsApp's Terms of Service prohibit unauthorized automated access, and **numbers can be restricted or banned** with no appeal path that recognises the platform. The risk rises sharply with bulk/unsolicited messaging, new numbers, and high volume.
2. **It breaks when WhatsApp changes its web app.** Fixes come from volunteers. Outages of hours to days have happened historically. Pin the version, test upgrades on a staging number, and watch the GitHub issues.
3. **No guarantees.** No SLA, no guaranteed delivery receipts, no official support. Acks are best effort.
4. **Interactive messages are not reliable.** Buttons and list messages were deprecated by WhatsApp for non-official clients and generally do not render. Use numbered text menus (see 03 §8.4). Polls are supported by the library but are a poor fit for menus.
5. **Resource cost.** One Chromium per account caps how many businesses fit on one server (roughly 2–4 GB RAM for every 10 accounts, as a planning number to verify in your own load test).
6. **Linked-device limits.** The account is a "linked device". The primary phone must come online periodically (WhatsApp unlinks devices after a long period of phone inactivity, about 14 days), and the business can unlink it from the phone at any time.

**Mitigations designed in:** provider abstraction (migrate to Cloud API per business), outbound throttling, no bulk-broadcast feature in v1, reply-only behaviour by default, clear onboarding text that tells businesses about the risk, and a recommendation that they use a dedicated WhatsApp Business app number rather than a personal one.

---

## 11. Multi-business WhatsApp session strategy

### 11.1 Rules that hold at every scale

1. **One client per WhatsApp account, ever.** Two Chromiums on the same session directory corrupt it and can trigger WhatsApp security logouts.
2. **Ownership is explicit.** A Redis lock `wa:lock:{accountId}` (value = `workerId`, TTL 30 s, renewed every 10 s) must be held before starting a client. If the gateway dies, the lock expires and the account can be picked up. In-process, `SessionManager` keeps `Map<accountId, ClientWrapper>` and rejects duplicate `start()` calls. Concurrent "connect" clicks are therefore safe.
3. **Commands are routed to the owner.** The API never calls a client directly. It enqueues to `wa.commands` / `wa.outbound`, and only the worker holding the lock processes jobs for that account. The outbound queue is partitioned per account (BullMQ group or per-account queue name), so order is preserved and one slow account doesn't block others.
4. **Account → business mapping lives only in PostgreSQL.** The gateway emits `accountId`. The API looks up `business_id`, so a forged event can't choose its tenant.
5. **A phone number can belong to only one business** (unique `wa_id` among active accounts).

### 11.2 Growth phases

| Phase | Setup | Capacity (rough) | Change needed |
|---|---|---|---|
| **1. MVP** | 1 server, 1 `wa-gateway` container, LocalAuth volume | ~10–30 accounts on 8 GB RAM | None |
| **2. More accounts** | 1 server, N gateway containers, each assigned a shard (`worker_id` column on `whatsapp_sessions`) | Limited by server RAM | Assignment logic in reconcile loop; still LocalAuth (shared volume, per-account dirs) |
| **3. Multiple servers** | Gateway workers on several hosts | Horizontal | Switch to `RemoteAuth` (encrypted S3) so an account can move hosts; locks already handle ownership |
| **4. Premium / at-risk tenants** | Move those businesses to the official Cloud API provider | — | Provider switch per account (04 §14) |

Containers per business (approach C) are only worth it in Phase 3+ if you need hard resource isolation. The lock + shard design already gives you safety without it.
