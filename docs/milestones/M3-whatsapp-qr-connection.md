# M3: WhatsApp gateway and QR connection

**Status:** built (approved 2026-12-18). 51 automated tests pass with the fake provider, and the Connections page was checked in Chrome. **The real QR scan (steps 3–9) is still to be confirmed on your machine.**

> **Try the page without a phone:** set `WA_PROVIDER=fake` in `.env` and restart. The page shows a fake QR with a **Simulate a scan** button.

## Goal

From the **WhatsApp Connections** page, a business owner or admin clicks **Connect**. A QR code appears within seconds, and they scan it with WhatsApp on their phone (*Linked devices → Link a device*). The page then switches to **Connected** and shows the phone number and WhatsApp name. They can also **Disconnect**, which unlinks the device and deletes its session files. Everything updates live, with no page refresh.

This is the riskiest part of the project, so it comes before any messaging features.

## Scope: what's in M3 and what waits for M4

| In M3 | In M4 (session lifecycle) |
|---|---|
| The gateway runs real whatsapp-web.js clients, with Chromium in the gateway image only | Restoring sessions automatically after a restart, with staggered start-up |
| Connect → QR → scan → Connected | Reconnecting with backoff when the connection drops |
| QR refresh, and expiry after 5 unscanned codes (so a forgotten tab doesn't keep Chromium running forever) | Watchdog: health check every 60 s, memory limit, restarting stuck clients |
| Disconnect: unlink, delete session files, record it in the audit log | Detecting when the device is unlinked from the phone |
| A Redis lock, so one account can never get two Chromiums | Connection history list in the UI, and "last active 3 min ago" |
| Live status in the dashboard (SSE) | |

## How it works

```
Browser                 API                         Redis                       wa-gateway
───────                 ───                         ─────                       ──────────
POST .../connect  ──▶ check role, set
                      desired_state=connected
                      enqueue {start, accountId} ──▶ queue "wa.commands" ──────▶ take lock wa:lock:{id}
                                                                                 new Client(LocalAuth)
GET .../stream (SSE) ◀── subscribe ◀────────────── channel "wa.events" ◀────────  'qr' event
  show QR                                                                        (QR kept in Redis, 60 s)
  user scans  ─────────────────────────────── (phone ↔ WhatsApp servers) ──────▶ 'authenticated', 'ready'
  "Connected" ◀────── save status + phone ◀─────── "wa.events" ◀──────────────── status CONNECTED
```

- The API never touches a WhatsApp client. It sends **commands** through a queue (BullMQ on Redis) and listens for **events** on a Redis channel.
- The gateway knows only the `accountId`. The API maps it to the business and decides which dashboard users may see it. QR events go only to owners and admins of that business.
- The QR code is never saved in PostgreSQL. It sits in Redis for 60 seconds and is sent to the browser over SSE.

## Database (migration `005_whatsapp.js`)

As designed in [02 §6.3](../02-database-schema.md):

- `whatsapp_accounts`: id (also the LocalAuth `clientId`), business_id, label, provider (`wwebjs`), wa_id, phone_number, display_name, desired_state. A phone number can only be connected to one business.
- `whatsapp_sessions`: status, worker_id, auth strategy and storage reference, timestamps (last QR, connected, disconnected, seen), last error, library versions.
- `whatsapp_connection_events`: append-only history (used by the M4 UI, but recorded from M3).

## API endpoints (public, `/api/v1/businesses/:businessId/whatsapp/...`)

| Method | Path | Who |
|---|---|---|
| GET | `/accounts` | any member |
| POST | `/accounts` | owner, admin (v1: one account per business) |
| POST | `/accounts/:accountId/connect` | owner, admin. Safe to click twice, because it never starts a second client. |
| POST | `/accounts/:accountId/qr/refresh` | owner, admin (after the QR expired) |
| GET | `/accounts/:accountId/qr` | owner, admin (fallback if the live stream isn't connected) |
| POST | `/accounts/:accountId/logout` | owner, admin |
| GET | `/businesses/:businessId/stream` | any member. **SSE**: `whatsapp.status` to everyone, `whatsapp.qr` to owner/admin only. |

## Files to be created or changed

### Backend
| File | Purpose |
|---|---|
| `Dockerfile` | Split into two targets: **`api`** (small, no browser) and **`gateway`** (Debian slim + the system Chromium package + fonts). `PUPPETEER_SKIP_DOWNLOAD` is set, so npm doesn't download a second browser. |
| `package.json` | Adds `whatsapp-web.js` **pinned to 1.34.8** (no automatic upgrades, see risk 2 in [01 §5.6](../01-system-architecture.md)), `bullmq`, `qrcode` |
| `migrations/…005_whatsapp.js` | The three tables |
| `src/lib/queues.js` | Queue and channel names in one place, plus BullMQ connection setup |
| `src/lib/lock.js` | Redis lock with expiry and renewal (`SET NX PX` plus a safe release script) |
| `src/providers/WhatsAppProvider.js` | The provider contract (start, stop, logout, getStatus, capabilities). It's the seam for the future Cloud API ([04 §14](../04-roadmap-risks-migration.md)). |
| `src/providers/wwebjs/SessionManager.js` | Owns `Map<accountId, ClientWrapper>`, processes commands, takes and renews locks |
| `src/providers/wwebjs/ClientWrapper.js` | One whatsapp-web.js `Client`: LocalAuth on `/data/wwebjs-auth`, the state machine, QR counting and expiry, clean shutdown |
| `src/providers/wwebjs/authStore.js` | Session folder paths and safe deletion (refuses any path outside the session directory) |
| `src/providers/fake/FakeProvider.js` | A pretend provider that emits QR → ready on command. Used by automated tests, and on machines that can't run Chromium. |
| `src/gateway.js` | Changed: starts the SessionManager and the command worker, and closes every client cleanly on shutdown |
| `src/modules/whatsapp/` | routes, schemas, controller, service, `accounts.repository.js`, `sessions.repository.js`, `events.consumer.js` (gateway events → DB → dashboard) |
| `src/modules/realtime/` | `stream.routes.js` (SSE endpoint with heartbeat), `broker.js` (Redis pub/sub → the right business's open browser connections, respecting roles) |
| `tests/integration/whatsapp.test.js` | Uses FakeProvider: connect → QR event → ready → CONNECTED in DB and SSE; double connect gives one client; agent can't connect (403) or see QR; other business gets 404; logout deletes files |
| `tests/unit/lock.test.js`, `tests/unit/authStore.test.js` | |

### Frontend
| File | Purpose |
|---|---|
| `src/lib/sse.js` | `EventSource` wrapper that reconnects automatically |
| `src/features/whatsapp/` | `useWhatsAppAccounts()`, `useConnect()`, `useLogout()`, `useRefreshQr()`, `useBusinessStream()` (live updates go straight into the TanStack Query cache) |
| `src/pages/connections/ConnectionsPage.jsx` | Status card: badge (Not connected / Waiting for scan / Connecting / Connected / Error), phone number, WhatsApp name, connected since, last error, and Connect / Disconnect buttons |
| `src/pages/connections/QrPanel.jsx` | Large QR with step-by-step scan instructions, a countdown, "Generate new QR" after expiry, and a success state |
| `src/components/ui/ConfirmDialog.jsx` | "Disconnect WhatsApp?" confirmation |
| `src/i18n/locales/*.json` | New texts in all four languages |
| `src/App.jsx`, `navigation.js` | The Connections route now uses the real page |

### Root
| File | Purpose |
|---|---|
| `docker-compose.yml` | `api` builds the `api` target and `wa-gateway` the `gateway` target. The gateway gets `shm_size: 1gb` (Chromium crashes with Docker's small default shared memory) and a memory limit. Adds `WA_PROVIDER=wwebjs` (or `fake`). |
| `.env.example` | `WA_PROVIDER`, `WA_QR_MAX_REFRESHES=5` |

## Important: please use a test number

Link a **spare WhatsApp number you don't mind losing**, not your personal or main business number. whatsapp-web.js is unofficial, and while risk is low for one linked device with no automated sending, it isn't zero ([01 §5.6](../01-system-architecture.md)). A cheap prepaid SIM works well, with WhatsApp or WhatsApp Business installed on any phone.

## How you'll test it

1. `docker compose up --build`. The first build of the gateway image takes a few minutes, because it installs Chromium.
2. `docker compose exec api npm test` passes. These tests use the fake provider, so no phone is needed.
3. Open **WhatsApp Connections** and click **Connect**. A QR appears within about 10–20 seconds.
4. On the test phone, open WhatsApp → *Settings → Linked devices → Link a device*, and scan. The page shows **Connected** with the number and name.
5. On the phone, the linked device appears in the list.
6. Leave a QR unscanned for about 2 minutes. It changes several times, then shows **QR expired** with a **Generate new QR** button. `docker compose exec wa-gateway ps aux | grep -c chrome` confirms Chromium stopped.
7. Double-click **Connect** quickly, or click it in two tabs. There's still only one client (check the gateway logs and the `ps` count).
8. Log in as an agent of the business (or use the API with an agent session). You see the status but not the QR, and Connect returns 403.
9. Click **Disconnect** and confirm. The status becomes **Not connected**, the device disappears from the phone's linked list, and the session folder is gone (`docker compose exec wa-gateway ls /data/wwebjs-auth`).
10. Check `audit_logs` for `whatsapp.connect` and `whatsapp.logout` rows.

**What I can and can't test here:** my sandbox can't reach `web.whatsapp.com`, and I have no phone to scan with. I'll run the full automated suite with the fake provider and check that Chromium launches in the gateway image. Steps 3–9 with a real QR scan need to be done by you on your machine.

## Not in M3

Session restore after a restart, reconnection, watchdog, and the connection history UI (all M4). Receiving or sending messages (M5 and M6).
