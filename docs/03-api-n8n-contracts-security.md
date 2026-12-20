# 03 — APIs, n8n Workflows, Payloads & Security

Covers: backend API endpoints for Module 1 (§7), n8n workflow structure and webhook contracts (§8), example payloads (§9), backend↔n8n security (§10), and the overall security and reliability strategy.

---

## Three kinds of endpoints, kept strictly apart

| Kind | Base path | Called by | Reachable from internet? | Auth |
|---|---|---|---|---|
| **Public API** | `https://app.example.com/api/v1/...` | React dashboard (browser) | Yes, via reverse proxy | httpOnly session cookie + CSRF header, then membership + role checks |
| **Internal API** | `http://api:3000/internal/v1/...` | n8n only | **No.** The reverse proxy blocks `/internal/*`, and it's only on the Docker network | Bearer API key **and** per-event context token |
| **n8n webhooks** | `http://n8n:5678/webhook/...` | Backend only | **No** (n8n not public in v1) | HMAC-SHA256 signature + timestamp |
| *(Gateway commands)* | Redis queues `wa.commands`, `wa.outbound`, `wa.inbound`, `wa.events` | API ↔ gateway | No | Private network + Redis AUTH |

The internal API is served by the **same Express app** on a **separate port** (`INTERNAL_PORT=3001`) that is never mapped by the proxy. That is a stronger guarantee than relying only on a path rule.

---

## 7. Backend API endpoints (Module 1)

All public tenant routes are under `/api/v1/businesses/:businessId/`. Middleware chain: `requireAuth → requireMembership(:businessId) → requireRole(...) → validate(schema) → controller`.
Roles: **O** owner, **A** admin, **G** agent. Lists use **cursor pagination** (`?limit=30&cursor=<opaque>`).

### 7.1 Public API: auth & account

| Method | Path | Purpose | Roles |
|---|---|---|---|
| POST | `/api/v1/auth/register` | Create user + first business (user becomes owner) | public, rate-limited |
| POST | `/api/v1/auth/login` | Sets session cookie; returns user + memberships | public, rate-limited |
| POST | `/api/v1/auth/logout` | Revokes session | any |
| GET | `/api/v1/auth/me` | Current user, memberships, CSRF token | any |
| POST | `/api/v1/auth/password` | Change password (revokes other sessions) | any |
| GET | `/api/v1/businesses` | Businesses the user belongs to | any |
| POST | `/api/v1/businesses` | Create another business | any |

### 7.2 Public API: business, members, settings

| Method | Path | Purpose | Roles |
|---|---|---|---|
| GET / PATCH | `/businesses/:businessId` | Profile, timezone, default language, enabled languages, automation kill-switch | read G · write O A |
| GET | `/businesses/:businessId/members` | List members | O A |
| POST | `/businesses/:businessId/members/invitations` | Invite by email with role | O A |
| PATCH / DELETE | `/businesses/:businessId/members/:memberId` | Change role / remove | O (A can't touch owner) |
| GET / PUT | `/businesses/:businessId/integrations/n8n` | Enabled flag, workflow set (no secrets returned) | O A |

### 7.3 Public API: WhatsApp connections

| Method | Path | Purpose | Roles |
|---|---|---|---|
| GET | `/businesses/:businessId/whatsapp/accounts` | Accounts + session status, last active, last error | G (read) |
| POST | `/businesses/:businessId/whatsapp/accounts` | Create account record (label) | O A |
| GET | `/businesses/:businessId/whatsapp/accounts/:accountId` | Detail | G |
| POST | `/businesses/:businessId/whatsapp/accounts/:accountId/connect` | `desired_state=connected`, enqueue `start`. Idempotent (no duplicate client). | O A |
| POST | `.../accounts/:accountId/qr/refresh` | After `QR_EXPIRED`: restart QR cycle | O A |
| GET | `.../accounts/:accountId/qr` | Current QR (if `QR_PENDING`) as data-URL. Fallback when SSE isn't connected. | O A |
| POST | `.../accounts/:accountId/reconnect` | Force restart client (keeps session) | O A |
| POST | `.../accounts/:accountId/logout` | Unlink device, delete session files, `desired_state=disconnected` | O A |
| DELETE | `.../accounts/:accountId` | Logout + soft delete | O |
| GET | `.../accounts/:accountId/events` | Connection history (paginated) | O A |

### 7.4 Public API: conversations, messages, customers

| Method | Path | Purpose | Roles |
|---|---|---|---|
| GET | `/businesses/:businessId/conversations` | Inbox. Filters `status`, `handling_mode`, `assigned_to=me\|<id>\|none`, `unread=true`, `q` (name/phone/text search) | G |
| GET | `/businesses/:businessId/conversations/:conversationId` | Detail + customer + assignment | G |
| GET | `.../conversations/:conversationId/messages` | Thread, cursor-paginated newest-first | G |
| POST | `.../conversations/:conversationId/messages` | Agent sends a reply (body + `Idempotency-Key` header). **Automatically sets `handling_mode=human`** if it was `bot`. | G |
| POST | `.../conversations/:conversationId/read` | Reset unread count | G |
| PATCH | `.../conversations/:conversationId` | `status` (`open/pending/resolved`) | G |
| POST | `.../conversations/:conversationId/assign` | `{ memberId \| null }` | G (self) · A O (anyone) |
| POST | `.../conversations/:conversationId/handoff` | Switch to human `{ reason }` | G |
| POST | `.../conversations/:conversationId/resume-automation` | Back to bot, clears menu state | G |
| GET | `.../conversations/:conversationId/history` | **(M12)** Handling history (handoffs, assignments, status) | G |
| GET · POST · PATCH | `/businesses/:businessId/members[/:memberId]` | **(M12)** Team: list (G), add / change role / remove (O A; admins manage agents only) | G · O A |
| GET · PUT · POST/DELETE `/own` | `/businesses/:businessId/handoff-settings?accountId=` | **(M12)** Handoff message + auto-resume, per number or shared | G · O A |
| GET | `/businesses/:businessId/customers` | List/search | G |
| GET / PATCH | `/businesses/:businessId/customers/:customerId` | Detail / edit name, tags, notes, language, `is_blocked` | G |
| GET | `.../customers/:customerId/conversations` | Customer's conversation history | G |

### 7.5 Public API: automation configuration

| Method | Path | Purpose | Roles |
|---|---|---|---|
| GET / PUT | `/businesses/:businessId/welcome-messages` | All languages in one document `{ items: [{language, body, is_enabled, send_menu_after}] }` | read G · write O A |
| GET / POST | `/businesses/:businessId/faqs` | List (filter `language`, `enabled`, `q`) / create | read G · write O A |
| GET / PUT / DELETE | `/businesses/:businessId/faqs/:faqId` | | O A |
| PATCH | `/businesses/:businessId/faqs/:faqId/enabled` | `{ is_enabled }` toggle | O A |
| GET / POST | `/businesses/:businessId/keyword-rules` | | read G · write O A |
| GET / PUT / DELETE | `.../keyword-rules/:ruleId` | | O A |
| PATCH | `.../keyword-rules/:ruleId/enabled` | toggle | O A |
| POST | `.../automation/test-match` | `{ text, language }` → which welcome/FAQ/rule/menu would fire and why (great for debugging and for teaching businesses) | O A |
| GET / POST | `/businesses/:businessId/menus` | | read G · write O A |
| GET / PUT / DELETE | `.../menus/:menuId` | Menu + options in one document | O A |
| GET | `/businesses/:businessId/availability?accountId=` | **(M9)** Hours, holidays, away settings and live status of the shared settings (no `accountId`) or of one number (its own, or the shared ones it follows) | G |
| GET | `/businesses/:businessId/availability/numbers` | **(M9)** Every number's live status and whether it uses the shared settings | G |
| PUT | `.../availability/hours?accountId=` · `.../availability/away?accountId=` | **(M9)** Save hours + holidays, or manual away + interval + texts. A number without its own settings gets them (copied from the shared ones) | O A |
| POST / DELETE | `.../availability/own?accountId=` | **(M9)** Give a number its own settings / send it back to the shared ones | O A |
| ~~GET / PUT~~ | ~~`/businesses/:businessId/business-hours`~~ | Replaced in M9 by `/availability` (per number) | |
| GET / POST | `/businesses/:businessId/holidays` | | O A |
| PUT / DELETE | `.../holidays/:holidayId` | | O A |
| GET | `/businesses/:businessId/business-hours/status` | `{ is_open, opens_next_at, closes_at }` computed in business timezone | G |
| GET / PUT | `/businesses/:businessId/away-messages` | Out-of-hours + manual away (per language), `manual_until` | read G · write O A |

### 7.6 Public API: status, analytics, realtime

| Method | Path | Purpose | Roles |
|---|---|---|---|
| GET | `/businesses/:businessId/overview?range=7d` | Connection status, open/unread conversations, inbound/outbound counts, automation replies by source, error count | G |
| GET | `/businesses/:businessId/automation/status` | n8n reachability, last successful delivery, pending/failed event counts | O A |
| GET | `/businesses/:businessId/automation/errors` | Paginated errors, filter `resolved` | O A |
| POST | `.../automation/errors/:errorId/resolve` | Mark resolved | O A |
| POST | `.../automation/events/:eventId/retry` | Re-deliver a failed webhook event to n8n | O A |
| GET | `/businesses/:businessId/audit-logs` | | O |
| GET | `/businesses/:businessId/stream` | **SSE**: `whatsapp.status`, `whatsapp.qr`, `message.created`, `message.status`, `conversation.updated`, `automation.error` | G (QR events only to O A) |

### 7.7 Internal API (n8n → backend), port 3001

Every call needs `Authorization: Bearer <N8N_INTERNAL_API_KEY>` **and** `X-Context-Token: <token from the event>`. The backend takes `business_id` and `conversation_id` **from the verified token**, so n8n cannot read or write another business's data even if a workflow is misconfigured.

| Method | Path | Purpose |
|---|---|---|
| GET | `/internal/v1/context` | Full trusted context for the token's conversation: business info, hours status, customer, conversation (`handling_mode`, `automation_state`), welcome needed? away needed? Usually already inside the event, and this endpoint refreshes it. |
| POST | `/internal/v1/automation/match` | `{ text }` → `{ faq?, keyword_rule?, menu_selection? }` using the shared normalizer and priority rules. *n8n decides what to do; the backend does the deterministic matching so it can be unit-tested.* |
| GET | `/internal/v1/faqs?language=` | Enabled FAQs (if a workflow wants to do its own logic, e.g. send to OpenAI later) |

> **As built in M10:** `POST /internal/v1/automation/match` takes `{ text, language? }` and answers for the token conversation's number: `{ matched: false }` or `{ matched: true, kind: "keyword" | "faq", id, label, keyword, action_type, reply: { language, text, fell_back } }` (text in the asked language → customer's → business default, placeholders filled). `GET /internal/v1/faqs` returns `{ language, faqs: [{ id, language, question, answer, keywords, for_this_number_only }] }`. `/messages/send` accepts `automation_ref` (the FAQ/rule id) so its "times sent" counter goes up once per stored reply. Events carry `flags.replies_allowed`. Dashboard: `/faqs` and `/keyword-rules` take `accountId` (null = all numbers) in the body and `?accountId=` on the list; `POST /automation/test-match { text, accountId?, language? }` is owner/admin.
| GET | `/internal/v1/menus/main?language=` · `/internal/v1/menus/:menuId` | Menu with options, pre-rendered text |
| GET | `/internal/v1/welcome?language=` · `/internal/v1/away?language=` | Templates with placeholders already filled. **(M9)** `/away` answers `{ send, kind, language, text }` or `{ send: false, kind, reason }` (`open`, `no_text`, `recently_sent`); sending with `automation_source=away` answers `409 AWAY_ALREADY_SENT` inside the interval |
| PATCH | `/internal/v1/conversation/automation-state` | Set menu position / counters (`{ automation_state }`) |
| POST | `/internal/v1/conversation/handoff` | **(M12)** `{ reason, language?, rule_id?, send_message? }` + `Idempotency-Key`: sends the handoff message (rule text → number's text → built-in) and switches to human in one transaction; answers `{ handed_off, already_human, message_sent, message_id, duplicate }`. Number offline: switches without a message |
| POST | `/internal/v1/language-menu` | **(M8)** Numbered language list for a new customer; remembers it's waiting for the answer. `{ send, text, options }` or `{ send: false, reason }` |
| POST | `/internal/v1/customer/language` | **(M8)** `{ language, only_if_empty }`: saves the customer's reply language (must be enabled for the business); returns a localized `confirmation_text` |
| — | ~~`/internal/v1/customer/mark-welcomed`~~ | **Dropped in M8:** sending with `automation_source=welcome` marks the customer atomically and answers `409 ALREADY_WELCOMED` to a second welcome, so a separate call isn't needed |
| POST | `/internal/v1/messages/send` | **Outgoing Message Request.** Header `Idempotency-Key` required. |
| POST | `/internal/v1/automation/errors` | n8n reports a failure |
| POST | `/internal/v1/automation/ack` | n8n confirms it finished processing `event_id` (status `processed` / `ignored`, plus which branch fired, for analytics) |

`/internal/v1/health` exists without a context token so n8n can check the backend.

---

## 8. n8n workflow structure and webhook contracts

### 8.1 Principles

- **One entry webhook, many small sub-workflows** called with the *Execute Workflow* node. Each sub-workflow has a single job and can be tested on its own with pinned data.
- **Respond to the webhook immediately** (Webhook node "Respond: Immediately" → HTTP 200 `{received:true}`). Processing then continues asynchronously, so backend delivery doesn't time out while n8n is thinking.
- **n8n never trusts IDs from message content.** It only forwards the `context_token` it received.
- **Every send goes through one sub-workflow** (`80-send-message`), so idempotency keys, error handling and logging live in one place.
- **Webhook URLs aren't hardcoded in the backend code.** They're built from `N8N_BASE_URL` + a logical target map in config (`n8n.incoming → /webhook/wa-incoming`), with an optional per-business override in `integration_settings`. n8n calls the backend via `{{$env.BACKEND_INTERNAL_URL}}`.

### 8.2 Workflows

| # | Workflow | Trigger | Does |
|---|---|---|---|
| 00 | **Incoming Message Handler** | Webhook `POST /webhook/wa-incoming` | Verify HMAC → respond 200 → guard checks → route to sub-workflows in order (see 8.3) → `automation/ack` |
| 10 | **Customer Identification** | Execute Workflow | Picks reply language (customer.language → detect from text → business default). Saves detected language if it was empty. |
| 20 | **Welcome Message** | Execute Workflow | If `context.flags.needs_welcome`: get welcome template → send → optionally show main menu. Returns `handled=true`. |
| 30 | **Business Hours / Away** | Execute Workflow | If closed (or manual away) and `flags.away_allowed`: send away message. Policy: continue to FAQ/menu after away (configurable). |
| 40 | **FAQ Automation** | Execute Workflow | `automation/match` → if FAQ matched, send answer |
| 50 | **Keyword Automation** | Execute Workflow | If keyword rule matched: perform `action_type` (reply, show menu, handoff, location) |
| 60 | **Menu Navigation** | Execute Workflow | If `automation_state.awaiting = menu_choice`: handle number/`0`/invalid input, submenus, max invalid attempts → offer handoff |
| 70 | **Human Handoff** | Execute Workflow | Calls `conversation/handoff`, sends "An employee will reply shortly" (localized) |
| 80 | **Send Message (Outgoing Message Request)** | Execute Workflow | Builds idempotency key `{event_id}:{step}` → `POST /internal/v1/messages/send` → handles 409 (human took over → stop quietly) / 4xx (report error) / 5xx (retry ×3) |
| 85 | **Fallback** | Execute Workflow | Nothing matched: send fallback text + menu hint (rate-limited by backend flags) |
| 90 | **Automation Error Handler** | n8n *Error Trigger* (set as error workflow for all others) | `POST /internal/v1/automation/errors` with workflow, node, message and `event_id`. If possible, sends a safe generic reply ("Sorry, an employee will contact you") and hands off. |
| 99 | Booking Automation | (future) | Placeholder |

### 8.3 Routing order inside the Incoming Message Handler

```
Webhook (verify signature, reject if timestamp > 5 min old)
  │
  ├─ IF event.type != message.received ─────────────▶ stop (ack: ignored)
  ├─ IF context.business.automation_enabled = false ▶ stop
  ├─ IF context.conversation.handling_mode = human ─▶ stop   ◀── human handoff guard
  ├─ IF context.customer.is_blocked ───────────────▶ stop
  ├─ IF message.type not text (v1) ────────────────▶ 85 Fallback ("I can only read text for now")
  │
  ├─ 10 Customer Identification (language)
  ├─ 20 Welcome           → handled? stop
  ├─ 60 Menu Navigation   → (only if awaiting menu choice) handled? stop
  ├─ 50 Keyword Rules     → handled? stop     (explicit business rules beat FAQs)
  ├─ 40 FAQ               → handled? stop
  ├─ 30 Hours / Away      (if closed: send away; continue only if policy says so)
  └─ 85 Fallback
  │
  └─ automation/ack { result: "welcome" | "menu" | "keyword" | "faq" | "away" | "fallback" | "ignored" }
```

**Defense in depth for handoff:** even if a workflow forgets the guard, `/internal/v1/messages/send` **rejects automation sends with HTTP 409 `CONVERSATION_IN_HUMAN_MODE`** when `handling_mode = human`. This also covers the race where an agent takes over while n8n is mid-flow.

### 8.4 Interactive menus with whatsapp-web.js

- **Buttons and list messages don't work reliably** on non-official clients. WhatsApp stopped rendering them, and the library marks them deprecated. So v1 menus are **numbered text**:
  ```
  مرحبا بيك في Padel Club 👋 كيفاش نجموا نعاونوك؟
  1️⃣ حجز ملعب
  2️⃣ الخدمات
  3️⃣ الأسعار
  4️⃣ نحكي مع موظف
  اكتب الرقم · 0 = القائمة الرئيسية
  ```
- Selection accepts `1`, `١` (Arabic-Indic digit), `1️⃣`, and option-label keywords.
- Invalid input → `invalid_input_text`; after `max_invalid_attempts` → offer handoff.
- **Official Cloud API, for comparison:** native *reply buttons* (max 3) and *list messages* (max 10 rows), plus approved templates. When an account migrates, the same menu definition can be rendered as an interactive message by the Cloud API provider. The menu **data model doesn't change**, only the renderer does.

### 8.5 Webhook contract: backend → n8n

```
POST {N8N_BASE_URL}/webhook/wa-incoming
Content-Type: application/json
X-Event-Id: 9b2f...            (= body.event_id)
X-Timestamp: 1766058000        (unix seconds)
X-Signature: sha256=<hex HMAC-SHA256(secret, timestamp + "." + rawBody)>
```

n8n response: `200 {"received":true}` immediately. Any non-2xx or timeout (10 s) → backend retries with backoff (10 s, 30 s, 2 min, 10 min, 30 min) → after 5 failures, `webhook_events.status = dead` and an `automation_errors` row is visible in the dashboard with a "Retry" button.

---

## 9. Example JSON payloads

### 9.1 Incoming message (backend → n8n, `message.received`)

```json
{
  "schema_version": "1.0",
  "event_id": "4f6c1d0e-2a8b-4a39-9f0e-5a7c2b1e9d11",
  "event_type": "message.received",
  "occurred_at": "2026-12-18T10:15:42Z",
  "context_token": "eyJhbGciOiJIUzI1NiJ9.eyJidXMiOiJiMWYuLi4iLCJjb252IjoiYzJlLi4uIiwiZXZ0IjoiNGY2Li4uIiwiZXhwIjoxNzY2MDU4OTQyfQ.sig",
  "business": {
    "id": "b1f0c6c2-6a8d-4a57-9a4d-0f3e2b7d9c01",
    "name": "Padel Club Lac 2",
    "timezone": "Africa/Tunis",
    "default_language": "ar-TN",
    "enabled_languages": ["ar-TN", "fr"],
    "automation_enabled": true
  },
  "whatsapp_account": {
    "id": "a7d1e3f4-0b2c-4d5e-8f9a-1b2c3d4e5f60",
    "provider": "wwebjs",
    "phone_number": "+21671000000"
  },
  "customer": {
    "id": "c9a8b7c6-d5e4-4f3a-9b2c-1d0e9f8a7b6c",
    "phone_number": "+21698765432",
    "name": "Sami",
    "language": null,
    "is_new": true,
    "is_blocked": false
  },
  "conversation": {
    "id": "c2e4a6b8-1357-4bdf-9ace-0246813579bd",
    "status": "open",
    "handling_mode": "bot",
    "assigned_member_id": null,
    "automation_state": {}
  },
  "message": {
    "id": "e1d2c3b4-a596-4877-8695-a4b3c2d1e0f9",
    "provider_message_id": "false_21698765432@c.us_3EB0A1B2C3D4E5F6",
    "type": "text",
    "text": "Aslema, 9adeh soum terrain?",
    "text_normalized": "aslema 9adeh soum terrain",
    "media": null,
    "quoted_message_id": null,
    "timestamp": "2026-12-18T10:15:41Z"
  },
  "flags": {
    "needs_welcome": true,
    "is_open_now": true,
    "away_allowed": false,
    "fallback_allowed": true
  }
}
```

Notes: `customer.phone_number` is included because businesses need it, but the payload never contains session data, auth paths, or other customers. `flags` are computed by the backend (timezone math, throttles), so n8n doesn't re-implement them.

### 9.2 Outgoing message request (n8n → backend)

```http
POST http://api:3001/internal/v1/messages/send
Authorization: Bearer n8n_live_2b9f...redacted
X-Context-Token: eyJhbGciOiJIUzI1NiJ9...
Idempotency-Key: 4f6c1d0e-2a8b-4a39-9f0e-5a7c2b1e9d11:welcome
Content-Type: application/json
```
```json
{
  "type": "text",
  "text": "Aslema Sami 👋 Merhbé bik fi Padel Club Lac 2!",
  "automation_source": "welcome",
  "reply_to_message_id": null
}
```

Note what is **not** in the body: no `business_id`, no `to` phone number. The backend sends to the customer of the conversation in the verified token, through that conversation's WhatsApp account. n8n can't message arbitrary numbers. That stops a compromised workflow from being turned into a spam cannon.

**Responses**

```json
// 202 Accepted (queued for the gateway)
{ "message_id": "f0e1d2c3-b4a5-4697-8879-6a5b4c3d2e1f", "status": "queued", "duplicate": false }

// 200 OK: same Idempotency-Key seen before, nothing re-sent
{ "message_id": "f0e1d2c3-b4a5-4697-8879-6a5b4c3d2e1f", "status": "delivered", "duplicate": true }

// 409 Conflict: a human took over
{ "error": { "code": "CONVERSATION_IN_HUMAN_MODE", "message": "Automation replies are paused for this conversation." } }

// 503: WhatsApp account not connected (message stored as failed, visible in dashboard)
{ "error": { "code": "WHATSAPP_NOT_CONNECTED", "message": "WhatsApp account is reconnecting.", "retry_after_seconds": 60 } }

// 422: validation
{ "error": { "code": "VALIDATION_FAILED", "details": [{ "path": "text", "message": "Max 4096 characters" }] } }
```

### 9.3 Connection event (gateway → API via Redis, and API → dashboard via SSE)

Internal event on `wa.events`:
```json
{
  "schema_version": "1.0",
  "event_type": "connection.updated",
  "event_id": "0c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f",
  "occurred_at": "2026-12-18T09:02:11Z",
  "whatsapp_account_id": "a7d1e3f4-0b2c-4d5e-8f9a-1b2c3d4e5f60",
  "worker_id": "gw-1",
  "from_status": "RECONNECTING",
  "to_status": "CONNECTED",
  "reason": null,
  "details": {
    "wa_id": "21671000000@c.us",
    "push_name": "Padel Club Lac 2",
    "reconnect_attempts": 2,
    "wa_web_version": "2.3000.x"
  }
}
```

What the dashboard receives (SSE `event: whatsapp.status`). The API adds the business scope and strips internal fields:
```json
{
  "account_id": "a7d1e3f4-0b2c-4d5e-8f9a-1b2c3d4e5f60",
  "status": "CONNECTED",
  "phone_number": "+21671000000",
  "last_connected_at": "2026-12-18T09:02:11Z",
  "last_error": null
}
```

QR event to the dashboard (owner/admin only, never persisted in PostgreSQL):
```json
{ "account_id": "a7d1...", "status": "QR_PENDING", "qr_data_url": "data:image/png;base64,iVBOR...", "expires_in_seconds": 45, "refresh_count": 2, "max_refreshes": 5 }
```

### 9.4 Automation failure (n8n → backend)

```http
POST http://api:3001/internal/v1/automation/errors
Authorization: Bearer n8n_live_...
X-Context-Token: eyJhbGciOi...
```
```json
{
  "event_id": "4f6c1d0e-2a8b-4a39-9f0e-5a7c2b1e9d11",
  "workflow_name": "40-faq-automation",
  "workflow_execution_id": "18342",
  "node_name": "HTTP: automation/match",
  "error_code": "HTTP_500",
  "message": "Request failed with status code 500",
  "severity": "error",
  "fallback_sent": true,
  "details": { "attempts": 3 }
}
```
Response `201 { "id": "..." }`. The error appears on **Automation Status** and the Overview error counter.

Backend-side failure (n8n unreachable), stored in `automation_errors` by the delivery worker:
```json
{
  "source": "api",
  "error_code": "N8N_DELIVERY_FAILED",
  "message": "n8n webhook unreachable after 5 attempts (ECONNREFUSED)",
  "webhook_event_id": "4f6c1d0e-2a8b-4a39-9f0e-5a7c2b1e9d11",
  "details": { "target": "n8n.incoming", "last_status": null, "attempts": 5 }
}
```

---

## 10. Security strategy for backend ↔ n8n

Layered, so one leaked secret isn't enough:

| Layer | Backend → n8n | n8n → Backend |
|---|---|---|
| **Network** | n8n on the private Docker network; editor not public; webhook path not exposed by proxy | Internal API on separate port 3001, never published |
| **Authentication** | HMAC-SHA256 over `timestamp.rawBody` with `N8N_WEBHOOK_SECRET`. n8n verifies in the first Code node (`crypto.timingSafeEqual`) and rejects if timestamp skew > 300 s (replay protection). | `Authorization: Bearer N8N_INTERNAL_API_KEY` (only its hash stored server-side; compared timing-safe) |
| **Authorization / tenant scope** | Payload contains only that event's business data | `X-Context-Token`: a JWT (HS256, separate secret) issued by the backend per event, with claims `bus`, `conv`, `cust`, `evt`, `exp` (15 min). The backend derives tenant scope **only** from it. |
| **Capability limits** | — | Send endpoint can only reply within the token's conversation; rate-limited per conversation (e.g. max 5 automation messages / minute) and per business |
| **Idempotency** | `event_id` + `X-Event-Id`, so n8n can dedupe if the backend retries | `Idempotency-Key` mandatory on send |
| **Rotation** | Secrets in env vars / Docker secrets; support two active values (`_CURRENT`, `_PREVIOUS`) during rotation | Same |
| **n8n hardening** | Owner account with strong password + 2FA, `N8N_ENCRYPTION_KEY` set and backed up, community nodes restricted, `N8N_BLOCK_ENV_ACCESS_IN_NODE` reviewed (we need `$env` for URLs/secret), executions pruned (`EXECUTIONS_DATA_MAX_AGE`) because they contain customer messages | — |

---

## Security & reliability checklist (prompt §9)

| Topic | Approach |
|---|---|
| **Authentication** | Email + password. Opaque random session token in `httpOnly; Secure; SameSite=Lax` cookie, SHA-256 stored in `user_sessions`, 7-day sliding expiry. Simple revocation, no JWT-in-localStorage. |
| **Passwords** | argon2id, min length 10, check against a small common-password list, rate-limited login, generic error messages, password reset via signed single-use token (milestone with email). |
| **CSRF** | SameSite cookie + `X-CSRF-Token` header (double-submit) on state-changing requests |
| **Roles** | owner / admin / agent; `requireRole` per route; permission matrix unit-tested |
| **Tenant isolation** | `requireMembership` sets `req.business`; repositories require `businessId`; composite FKs; integration tests that try to read business B's data with business A's session (must 404) |
| **Input validation** | zod on every body/query/param, internal payloads included; max text length 4096; regex rules length-limited and run with a timeout (or use `re2`) |
| **Output** | React escapes by default; never `dangerouslySetInnerHTML` for message bodies |
| **Rate limiting** | express-rate-limit with Redis store: login (5/min/IP + per email), public API (300/min/user), internal send (per conversation + per business), outbound gateway throttle (≥1–2 s between messages per account) |
| **Security headers** | helmet, strict CORS (dashboard origin only), HTTPS via Caddy |
| **Session file protection** | Volume only on gateway, non-root, `0700`, not in image, not in backups unencrypted, never in API responses or logs |
| **Secrets** | `.env` never committed; `.env.example` documents them; zod refuses to boot if missing; integration secrets AES-256-GCM encrypted at rest |
| **Idempotency / duplicates** | Unique `provider_message_id` (inbound), unique `idempotency_key` (outbound), unique `webhook_events.idempotency_key`, n8n dedupe on `event_id` |
| **Retries** | BullMQ exponential backoff for n8n delivery and outbound sends; dead-letter → `automation_errors` + manual retry button; sends **not** retried automatically after the gateway reports the message may have been sent (avoid double messages) |
| **Logging** | pino JSON with `requestId`/`eventId`; PII minimization (no message bodies at info level); log rotation |
| **Audit logs** | Login (success/fail), WhatsApp connect/logout, settings changes, role changes, handoffs, data exports |
| **Backup & recovery** | Nightly `pg_dump` (encrypted, off-server, 14-day retention) + weekly restore test; n8n DB + `N8N_ENCRYPTION_KEY` backed up; workflows in git; `wa_auth` volume backed up encrypted but **recovery plan = re-scan QR**; documented runbook |
| **Privacy** | Customer phone numbers and messages are personal data: retention setting per business (later), data export/delete per customer, Tunisian personal-data law (Loi organique 2004-63) and GDPR for EU customers to be reviewed before selling |
