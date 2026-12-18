# M4: WhatsApp session lifecycle (restore, reconnect, watchdog, history)

**Status:** built. Tested with the fake provider (67 backend tests, browser check of the gateway restart). A real-phone test (restart the gateway with a linked phone and watch it reconnect without a new QR) is pending.

## Goal

Once a business has scanned the QR, its WhatsApp should **stay connected without anyone watching**. That holds across gateway restarts, server reboots, network drops and a browser that hangs. When it really can't stay connected, the dashboard says so clearly and shows what happened.

This milestone finishes the session-management design in [01 §5](../01-system-architecture.md).

## What you'll learn

- **Desired state vs. actual state:** the database records what the user *wants* (`desired_state = connected`), and a reconcile loop keeps making reality match it. This is the same idea Kubernetes is built on, and it is what makes the system recover from crashes on its own.
- **Exponential backoff:** retrying at 5 s, 15 s, 45 s… instead of hammering a failing service, and giving up gracefully.
- **Watchdogs:** detecting a process that is "alive but stuck", which is the most common failure with headless browsers.
- **Graceful degradation:** what the user sees at each step when things go wrong.

## Features

### 1. Restore sessions on start-up
When the gateway starts, it loads every account whose `desired_state = connected` and starts their clients **one by one, 5 seconds apart**. Starting them all at once would launch many Chromiums simultaneously and overload the server. Accounts with a saved session reconnect **without a QR**. If the saved session is missing or rejected, the account moves to *Login failed* and the business is asked to scan again.

### 2. Reconcile loop (every 60 s)
The gateway compares what should be running with what is running:
- Desired *connected* but no client here and no other gateway holds the lock → start it.
- A client is running but desired is *disconnected* → stop it.
- Any stuck in-between status (for example *Starting…* for more than 3 minutes) → restart.

This also covers anything the gateway missed while it was down.

### 3. Automatic reconnection with backoff
When WhatsApp disconnects for a reason other than the phone unlinking the device, the status becomes **Reconnecting** and the gateway retries after 5 s, 15 s, 45 s, 2 min and 5 min, then every 15 min. The attempt count is shown in the dashboard. After 6 failed attempts the account is marked **Error** with the reason, and the reconcile loop keeps trying every 15 minutes in the background.

### 4. Detect unlinking from the phone
If someone removes the device from the phone's *Linked devices* list, the session is useless. The gateway deletes it, sets the status to **Unlinked from phone** and `desired_state = disconnected`, and does **not** keep retrying. (The basic handling exists since M3. M4 makes sure the reconnect logic and the reconcile loop respect it.)

### 5. Watchdog (every 60 s per client)
- Asks WhatsApp Web for its state, with a 15-second timeout. Two failures in a row → restart that client. This catches "Chromium alive but the page is frozen".
- Records `last_seen_at` on every successful check. The dashboard shows **"Last active 2 min ago"**.
- Checks Chromium's memory. Above a limit (700 MB by default) → a controlled restart, which keeps the saved session, so no QR is needed.

### 6. Connection history in the dashboard
A **History** section on the Connections page lists the latest 50 events with time, from → to status, and a readable reason ("Connected", "Connection lost, reconnecting (attempt 2)", "Unlinked from phone", "Restarted by watchdog: not responding"…). It's paginated, and agents can view it too. Events older than 90 days are deleted automatically.

### 7. Alerts for you (platform level)
The gateway logs a clear `ALERT` line when an account stays in *Reconnecting* or *Error* for more than 15 minutes, or when the gateway restarts more than 3 times in an hour. Sending these by email or Telegram comes in a later milestone. M4 makes them easy to find with `docker compose logs wa-gateway | grep ALERT`.

## Changes by file

### Backend
| File | Change |
|---|---|
| `src/providers/SessionManager.js` | Restore on boot (staggered), reconcile loop, reconnect scheduler with backoff, stuck-status detection, graceful shutdown that keeps sessions |
| `src/providers/wwebjs/WwebjsProvider.js` | `healthCheck()` (state with timeout) and `memoryUsage()` (Chromium process RSS) |
| `src/providers/fake/FakeProvider.js` | Test hooks: `simulateDisconnect()`, `simulateUnlink()`, `simulateHang()`, `simulateRestoreFailure()` |
| `src/providers/watchdog.js` | New. Per-client health and memory checks; tells SessionManager to restart a client. |
| `src/providers/backoff.js` | New. The retry schedule as a small, tested function. |
| `src/gateway.js` | Starts restore, reconcile and watchdog; exposes counts per status on `/health` |
| `src/modules/whatsapp/events.consumer.js` | Handles `RECONNECTING` (attempt count), `last_seen` heartbeats (DB only, no event row, to avoid flooding history), and readable reasons |
| `src/modules/whatsapp/accounts.repository.js` | Paginated history query; `listDesiredConnected()` for the gateway |
| `src/modules/whatsapp/whatsapp.routes.js` | `GET /accounts/:accountId/events?cursor=` |
| `src/jobs/cleanup.js` | New. Daily job that deletes connection events older than 90 days |
| `.env.example`, `src/config/env.js` | `WA_RESTORE_STAGGER_MS=5000`, `WA_WATCHDOG_INTERVAL_MS=60000`, `WA_MAX_CLIENT_MEMORY_MB=700`, `WA_RECONNECT_MAX_ATTEMPTS=6` |
| `tests/unit/backoff.test.js` | Retry schedule |
| `tests/integration/sessionLifecycle.test.js` | With the fake provider: restore after gateway restart (no QR); restore failure → AUTH_FAILED; disconnect → RECONNECTING → CONNECTED; repeated failures → FAILED; unlink → no retries; frozen client → restarted by watchdog; reconcile starts a missing client and stops an unwanted one; two gateways never run the same account; history endpoint pagination and tenant isolation |

### Frontend
| File | Change |
|---|---|
| `src/pages/connections/ConnectionsPage.jsx` | "Last active X min ago" (updates every 30 s), reconnect attempt shown under *Reconnecting* |
| `src/pages/connections/ConnectionHistory.jsx` | New. History list with readable reasons and "Load more" |
| `src/lib/relativeTime.js` | New. "2 minutes ago" in all four languages, using the browser's built-in `Intl.RelativeTimeFormat` |
| `src/i18n/locales/*.json` | Reasons and history texts in all four languages |

## How you'll test it

With a real test phone (recommended), or with `WA_PROVIDER=fake`:

1. Connect WhatsApp as in M3.
2. `docker compose restart wa-gateway`. The status goes *Starting…* → *Connected* **without a QR**, within about 30 seconds.
3. `docker compose restart api`. WhatsApp stays *Connected* the whole time.
4. Turn off Wi-Fi on the **server** machine (or `docker network disconnect` the gateway) for a minute. The status shows *Reconnecting (attempt N)*, then *Connected* again when the network returns.
5. On the phone, remove the linked device. Within seconds the dashboard shows *Unlinked from phone*, and the gateway logs show no further retries.
6. Open **History** on the Connections page. Every step above is listed with a readable reason.
7. Leave it connected for 10 minutes. "Last active" keeps updating, and the gateway logs show watchdog checks at `debug` level.
8. `docker compose exec api npm test` passes (fake-provider lifecycle tests).

What I can test here: everything with the fake provider (steps 2, 3, 5, 6 and 8 in simulated form). Steps with a real phone (1–7 for real) are again yours.

## Not in M4

Receiving and storing messages (M5), multiple gateway processes or servers (later; the lock and reconcile loop already make it safe), and alert notifications by email or Telegram (later).

## Fixes found while testing

- **First boot race:** on a fresh database the gateway could start before the API finished migrations and crash. The gateway now retries the restore (2 s, 4 s, … up to 15 s) until the tables exist.
- **Clean shutdown in Docker:** containers ran `npm → sh → node`, and the shell never passed SIGTERM on, so the gateway was killed without recording *Server restarting* and without releasing its lock. Both the Dockerfile and docker-compose now start `node` directly, and the shutdown handler is registered before the restore begins.
