# M7: The n8n bridge (events out, replies back)

**Status:** built. Tested here with the fake WhatsApp provider, a fake n8n inside the tests, and the real n8n 3.6.8 container. Real-phone test pending.

## Goal

Every new customer message is **delivered to n8n reliably and securely**, and n8n can **reply through the backend**. n8n can't touch WhatsApp, the database, or another business's data. If n8n is down, events wait and are retried. If a workflow fails, the error is recorded and visible.

M7 builds the pipe, not the automations. Welcome messages (M8), opening hours (M9), FAQs and keywords (M10) and menus (M11) are workflows that plug into this pipe later. To prove the loop works end to end, M7 ships one harmless test workflow: **a customer who writes `#ping` gets "pong ✅"**. Nothing else gets an automatic reply yet, so you can connect a real number without surprising real customers.

## What you'll learn

- **The outbox pattern:** the event for n8n is saved in the same database transaction as the message. If the message exists, its event exists, so nothing is lost between "saved" and "sent to n8n", even if the API crashes at that exact moment.
- **Signed webhooks (HMAC):** n8n can prove a request really came from our backend and wasn't replayed later.
- **Scoped tokens:** each event carries a short-lived token that only allows actions on *that* conversation. A buggy or compromised workflow can't message other customers or read other businesses.
- **Idempotency across systems:** n8n may retry, and so may we. Event ids and idempotency keys make every step safe to repeat.

## Features

### 1. Events to n8n (outbox)
When a **customer** message is stored (not a duplicate, not a reply from staff or the phone), the same transaction adds a row to a new **`webhook_events`** table: event id, business, conversation, message, the exact JSON body, status `pending`.
- A delivery worker in the API sends it to `{N8N_BASE_URL}/webhook/wa-incoming` with the payload from [03 §9.1](../03-api-n8n-contracts-security.md): business, customer, conversation, message, the normalized text (M5's `normalize()`), and a few flags. Flags that need later milestones (`needs_welcome`, `is_open_now`…) are present with safe defaults until those milestones fill them in.
- **Headers:** `X-Event-Id`, `X-Timestamp`, `X-Signature: sha256=HMAC(N8N_WEBHOOK_SECRET, timestamp + "." + body)`.
- n8n answers `200` straight away. Anything else, or no answer within 10 s, means **retry** after 10 s, 30 s, 2 min, 10 min and 30 min. After 5 failures the event is `dead` and an **automation error** is recorded.
- A sweeper runs every minute and re-queues `pending` events whose retry time has passed. So even if Redis loses its queue, nothing is forgotten (the database is the source of truth).
- Events are skipped (status `skipped`, no call to n8n) when the business has automation turned off (`automation_enabled = false`) or the customer is blocked. Conversations in human mode (M12) will be skipped the same way.
- Delivered events are deleted after 30 days.

### 2. The context token
Each event carries a `context_token`: a signed token (HS256, `CONTEXT_TOKEN_SECRET`) with the business, conversation, customer, event id and a **15-minute expiry**. The internal API takes the business and conversation **only from this token**, never from the request body. Built with Node's own `crypto` (no new library) and unit-tested (expired, tampered, wrong secret, wrong algorithm).

### 3. The internal API (port 3001, n8n only)
Never published by Docker. Every call needs `Authorization: Bearer <N8N_INTERNAL_API_KEY>` (compared in constant time; a `_PREVIOUS` key is accepted too, so the key can be rotated without downtime) **and** `X-Context-Token`.

| Method | Path | What it does |
|---|---|---|
| GET | `/internal/v1/health` | No token needed: lets n8n check the backend is up |
| GET | `/internal/v1/context` | Fresh context for the token's conversation (same shape as the event) |
| POST | `/internal/v1/messages/send` | Reply in the token's conversation. `Idempotency-Key` header **required**. Body: `{ type: "text", text, automation_source }`. No phone number, no business id: n8n can only answer the customer who wrote. Same key twice → the first message, sent once (`200 duplicate: true`) |
| POST | `/internal/v1/automation/errors` | A workflow reports a failure → `automation_errors` row |
| POST | `/internal/v1/automation/ack` | A workflow says it finished an event, and which branch handled it (`ignored`, `test`, later `welcome`, `faq`…) |

Send rules:
- Uses the same sending path as dashboard replies (M6): pacing, ticks, retries. The reply shows in the inbox as **Automation**, linked to the event that caused it.
- **409 `CONVERSATION_IN_HUMAN_MODE`** if a person has taken over (the switch arrives in M12, the guard is built now).
- **503 `WHATSAPP_NOT_CONNECTED`** if the number is offline. Nothing is stored; n8n's send workflow retries a few times, then reports an error. (Small change from the original design, which stored it as failed: this matches how dashboard replies behave since M6.)
- Rate limits: at most **5 automatic replies per minute per conversation** and **60 per minute per business**, so a looping workflow can't spam a customer or get the number banned.

### 4. n8n workflows, versioned in git
In a new `n8n/` folder, importable with one command (`n8n/scripts/import.sh`):
- **00 Incoming Message Handler:** webhook → verify the signature and timestamp (rejects anything older than 5 minutes) → respond 200 → guard checks (event type, automation on, not human mode, not blocked) → **if the text is `#ping`, call 80 with "pong ✅"** → `automation/ack`.
- **80 Send Message:** the single place where n8n sends replies. Builds the idempotency key `{event_id}:{step}`, calls `/messages/send`, stops quietly on 409, retries 3× on 5xx/503, reports anything else to `/automation/errors`.
- **90 Automation Error Handler:** set as the error workflow for the others; reports the workflow, node and message to `/automation/errors`.
- No secrets in the exported files. n8n reads the backend URL, webhook secret and API key from its environment (already set in `docker-compose.yml` since M0).
- **n8n is pinned** to a specific version instead of `latest`. `latest` just moved to n8n v3, and a surprise major upgrade could break workflows. I'll pin the current v3 release and check two n8n details against it while building: reading the raw request body in the webhook, and allowing Node's `crypto` module in the Code node (`NODE_FUNCTION_ALLOW_BUILTIN=crypto`), both needed for the signature check.

### 5. Automation status page (first version)
The **Automation status** page stops being a placeholder:
- Whether n8n is reachable, and the last successful delivery.
- Events in the last 24 hours: delivered, waiting to retry, failed for good.
- The latest automation errors, with time, workflow, a readable message and the customer's conversation link.
- Owners and admins see it; agents don't (it's about configuration, not conversations).

Retry buttons for dead events, an error counter on Overview and alerts stay in M13, as planned.

## Changes by file

### Backend
| File | Change |
|---|---|
| `migrations/…0008_webhook_events_automation_errors.js` | New. `webhook_events` (with `idempotency_key` unique per business, status/next-attempt index, `processed_at` and `result` from the ack) and `automation_errors`, as in [02](../02-database-schema.md) |
| `src/lib/hmac.js`, `src/lib/contextToken.js` | New. Signing and token helpers, constant-time comparisons |
| `src/modules/automation/events.service.js` | New. Builds the `message.received` payload and inserts the outbox row (called inside M5's inbound transaction) |
| `src/modules/automation/delivery.worker.js` | New. BullMQ worker that posts to n8n with the signature, timeout and retry schedule; the minute sweeper; dead → automation error |
| `src/modules/automation/internal.routes.js`, `internal.auth.js`, `internal.schemas.js` | New. The internal API above, its API-key + token middleware, and validation |
| `src/modules/automation/automation.routes.js` | New. Dashboard endpoints for the Automation status page (owners/admins) |
| `src/modules/messaging/inbound.service.js` | Adds the outbox row in the same transaction |
| `src/modules/messaging/outbound.service.js` | Accepts `senderType: automation`, `webhookEventId`, the human-mode guard |
| `src/jobs/cleanup.js` | Deletes delivered events after 30 days |
| `src/app.js` | Mounts the internal routes on the internal app (port 3001) |
| `docker-compose.yml`, `.env.example`, `src/config/env.js` | n8n image pinned; `NODE_FUNCTION_ALLOW_BUILTIN=crypto` for n8n; optional `N8N_INTERNAL_API_KEY_PREVIOUS`; `N8N_DELIVERY_ENABLED` (on by default, so tests and machines without n8n can turn delivery off) |
| `tests/unit/hmac.test.js`, `tests/unit/contextToken.test.js` | Signatures, expiry, tampering |
| `tests/integration/n8nBridge.test.js` | A fake n8n server in the test: customer message → one signed event delivered; signature verifies; staff and phone replies don't create events; duplicates don't create a second event; n8n down → retries → delivered when it comes back; 5 failures → dead + automation error; automation off → skipped |
| `tests/integration/internalApi.test.js` | No key / wrong key / no token / expired token → 401; the token for business A can never read or send in business B; send → queued → reaches the customer; same Idempotency-Key → one message; missing key → 400; human mode → 409; not connected → 503; rate limit → 429; errors and ack recorded; the internal port isn't reachable through the public app |

### n8n
| File | Change |
|---|---|
| `n8n/workflows/00-incoming-message-handler.json`, `80-send-message.json`, `90-automation-error-handler.json` | New |
| `n8n/scripts/import.sh`, `export.sh`, `n8n/README.md` | New. One-command import/export and setup notes |

### Frontend
| File | Change |
|---|---|
| `src/pages/automation/AutomationStatusPage.jsx` | New. Reachability, 24-hour counts, latest errors |
| `src/features/automation/useAutomationStatus.js` | New |
| `src/pages/conversations/MessageBubble.jsx` | Automation replies labelled *Automation* (the label exists since M6) |
| `src/i18n/locales/*.json` | Texts in all four languages |

## How you'll test it

With a real test phone (recommended), or with `WA_PROVIDER=fake`:

1. `docker compose up`, then `./n8n/scripts/import.sh` and activate workflow 00 in the n8n editor (http://localhost:5678).
2. Open **Automation status**: n8n shows as reachable.
3. From the second phone, send `#ping`. Within a few seconds "pong ✅" arrives on the phone, and the inbox shows it labelled *Automation*.
4. Send "Aslema". It's delivered to n8n (visible in n8n's executions) and nothing is sent back.
5. `docker compose stop n8n`, send `#ping`, wait a minute, `docker compose start n8n`. The pong arrives once n8n is back (after the next retry).
6. In n8n, open workflow 00 and change the secret it checks to a wrong value. Send `#ping`: n8n rejects it, the backend retries, and after the retries an error appears on **Automation status**. Put the secret back.
7. `curl` the internal API from your machine: it can't be reached (port 3001 isn't published).
8. `docker compose exec api npm test` passes.

What I can test here: everything with the fake provider and a fake n8n inside the tests, plus a run with the real n8n container if it can start in this sandbox. The real-phone steps are yours.

## Not in M7

The real automations: welcome (M8), hours and away messages (M9), FAQs and keywords (M10), menus (M11), handoff (M12). Retrying dead events from the dashboard, error counters and alerts (M13). Per-business n8n settings (`integration_settings`): not needed yet, since every business uses the same workflows; it comes back when a business needs its own.

## Notes from building it

- **n8n version:** pinned to `n8nio/n8n:3.6.8` (the current v3 release when M7 was built). Both details I wanted to check work on it: the webhook gives the raw body to the signature check (option "Raw body"), and the Code node can use `crypto` with `NODE_FUNCTION_ALLOW_BUILTIN=crypto`.
- **Retries:** the first try, then a retry after 10 s, 30 s, 2 min, 10 min and 30 min. If the last one fails (so 6 tries in about 43 minutes), the event is `dead` and an `N8N_DELIVERY_FAILED` error appears on Automation status. The plan said "after 5 failures"; I kept all five waits it listed instead.
- **Activating workflows:** n8n 3 replaced "activate" with **publish**. `n8n/scripts/import.sh` imports and publishes all three; you don't need to do it in the editor.
- **Workflow crashes:** n8n's error workflow (90) is only told which workflow and node failed, not which customer message, so it has no context token. It reports to a separate endpoint, `POST /internal/v1/automation/workflow-errors` (API key only), which writes to the API logs. To still show these on Automation status, the backend notices when n8n received an event but never said it finished (no `ack` within 5 minutes) and records an `N8N_NOT_PROCESSED` warning on that conversation.
- **Send failures inside n8n:** workflow 80 does the sending and its own retries in one Code node (3 retries after 5 s, 15 s and 30 s on 5xx, 503, 429 or network errors), stops quietly on human mode, and reports anything else to `/automation/errors` with the token.
- **Idempotency keys** from n8n are stored as `n8n:<key>`, so they can never collide with a dashboard key.
- **Old events:** delivered and skipped events are deleted after 30 days; `dead` ones are kept for M13's retry button.
- **Tested with the real n8n container:** `#ping` → "pong ✅" on the (fake) phone, shown as *Automation* in the inbox, with the event acked as `test`; "Aslema" delivered and acked as `ignored`; with a wrong secret in n8n the event was refused (401), and once the secret was fixed the next retry delivered it and the pong arrived.
