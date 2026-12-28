# 03 — APIs, n8n Workflows, Payloads & Security

> **Design document.** Written before and during the work; some parts were planned and never built, or changed later. For version 1.0.0 as it is, see the [API reference](api-reference.md).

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
| POST | `.../conversations/:conversationId/unpause-bot` | **(Spam protection)** End the pause, the bot answers again | G |
| POST | `.../conversations/:conversationId/spam` | **(Spam protection)** `{ spam: true \| false }`: mark or unmark the customer as a spammer | G |
| GET | `.../conversations/:conversationId/history` | **(M12)** Handling history (handoffs, assignments, status) | G |
| GET · POST · PATCH | `/businesses/:businessId/members[/:memberId]` | **(M12)** Team: list (G), add / change role / remove (O A; admins manage agents only) | G · O A |
| GET · PUT · POST/DELETE `/own` | `/businesses/:businessId/handoff-settings?accountId=` | **(M12)** Handoff message + auto-resume, per number or shared | G · O A |
| GET · PUT · POST/DELETE `/own` | `/businesses/:businessId/flood-settings?accountId=` | **(Spam protection)** Message limits, pause and notice, per number or shared | G · O A |
| GET | `/businesses/:businessId/flood-settings/spammers?accountId=` | **(Spam protection)** Customers marked as spammers | G |
| GET | `/businesses/:businessId/orders?accountId=&status=&cursor=` · `/orders/counts` · `/orders/:orderId/message?status=` | **(Orders)** The list, the counts per status and number, the message the customer would get | G |
| POST | `/businesses/:businessId/orders/:orderId/confirm` · `/reject` `{reason?}` | **(Orders)** Decide and tell the customer. 409 `ORDER_ALREADY_DECIDED` | O A G |
| GET · PUT · POST/DELETE `/own` | `/businesses/:businessId/order-settings?accountId=` | **(Orders)** On/off, words and messages, per number or shared | G · O A |
| GET | `/businesses/:businessId/customers?accountId=&filter=&tag=&q=&cursor=` · `/customers/summary?accountId=` | The list (`filter` = all, blocked, spam); counts per number and the tags in use | G |
| GET / PATCH | `/businesses/:businessId/customers/:customerId` | Detail with chats, orders and the same person on other numbers / edit `displayName`, `tags`, `notes`, `language`, `isBlocked`, `spam` | G |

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
| POST | `.../automation/test-match` | `{ text, accountId?, language? }` → n8n's real decision in dry run (workflow 16): intent, language, matched rule/FAQ, details, and what would be sent. Nothing is sent or saved. `502 N8N_TEST_FAILED` if n8n doesn't answer | O A |
| GET / PUT | `/businesses/:businessId/ai-settings?accountId=` | AI settings of the shared scope (no `accountId`, plus every number's scope) or of one number: `{ enabled, businessDescription, instructions, minConfidence, handoffWhenUnsure, extractFields }` | read G · write O A |
| POST / DELETE | `.../ai-settings/own?accountId=` | Give a number its own AI settings / send it back to the shared ones | O A |
| GET | `.../automation/ai-usage?accountId=` | Last 24 h: messages read by the AI, by the keyword fallback, by fixed steps, errors, 429s, last error | O A |
| GET | `.../conversations/:conversationId/analysis` | The last 5 analyses n8n reported for the conversation ("What the bot understood") | G |
| GET · PUT · POST/DELETE `/own` | `/businesses/:businessId/chat-menu?accountId=` | **(M11)** The menu with all its options in one document, per number or shared. `422 MENU_FAQ_NOT_FOUND` | G · O A |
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
| GET | `/internal/v1/context` | Trusted context for the token's conversation (business, number, customer, conversation). Usually already inside the event. |
| POST | `/internal/v1/ai/analysis` | What n8n understood: `{ source: ai\|fallback\|rules, language, language_source, intent, match: {kind, id, confidence}?, wants_human, entities, sentiment, urgent, summary, actions[], model, latency_ms, error }`. Needs the event's `event_id`; one row per event (a repeat answers `200 { duplicate: true }`). The backend checks it on the data: the language must be enabled (`422 LANGUAGE_NOT_ENABLED`), a FAQ/rule id that doesn't answer on this number is dropped (`match_accepted: false`). It saves the customer's language (a choice or request always, a guess only when none is saved) and refreshes the dashboard. |
| POST | `/internal/v1/language-menu` | Numbered language list for a new customer; remembers it's waiting for the answer. `{ send, text, options }` or `{ send: false, reason }` |
| POST | `/internal/v1/conversation/handoff` | `{ reason, language?, rule_id?, send_message? }` + `Idempotency-Key`: sends the handoff message (rule text → number's text → built-in) and switches to human in one transaction; answers `{ handed_off, already_human, message_sent, message_id, duplicate }`. A `rule_id` that doesn't answer on this number → `422 AUTOMATION_REF_NOT_ON_NUMBER`. |
| POST | `/internal/v1/orders/ask` · `/internal/v1/orders` · `/internal/v1/orders/cancel` | Order details (`language`, `items?`, `address?`, `customer_name?`, `latitude?`, `longitude?`; for `ask` also `only_address?`) + `Idempotency-Key`: sends the question, creates the order (or adds to the open one) and tells the customer, or drops the request. 422 `ORDERS_OFF` when Orders is off for this number |
| POST | `/internal/v1/menu/show` | **(M11)** `{ menu_id: "main" or a submenu's id, language?, lost? }` + `Idempotency-Key`: sends the list and remembers which options the customer sees. 422 `MENU_OFF`, 409 `MENU_ALREADY_SHOWN` (two quick messages) |
| POST | `/internal/v1/messages/send` | **Outgoing Message Request.** Header `Idempotency-Key` required. `automation_source` = `welcome` (one per customer, `409 ALREADY_WELCOMED`), `away` (one per interval, `409 AWAY_ALREADY_SENT`), `faq` / `keyword` with `automation_ref` (must answer on this number, else `422 AUTOMATION_REF_NOT_ON_NUMBER`; counts "times sent"), `language`, `test`. `409 CONVERSATION_IN_HUMAN_MODE` while a person handles the chat. |
| POST | `/internal/v1/automation/errors` | n8n reports a failure |
| POST | `/internal/v1/automation/ack` | n8n confirms it finished processing `event_id` (`result` = what was sent, e.g. `welcome_faq`, `handoff`, `ignored`) |

There is no matching, language-detection, FAQ or template endpoint: n8n gets all of that inside the webhook (`settings`, §9.1) and decides itself. The backend only checks the data (one welcome, the away interval, human mode, ids that belong to the number).

`/internal/v1/health` exists without a context token so n8n can check the backend.

---

## 8. n8n workflow structure and webhook contracts

### 8.1 Principles

- **One entry webhook, many small sub-workflows** called with the *Execute Workflow* node. Each sub-workflow has a single job and can be tested on its own with pinned data.
- **Respond to the webhook immediately** (Webhook node "Respond: Immediately" → HTTP 200 `{received:true}`). Processing then continues asynchronously, so backend delivery doesn't time out while n8n is thinking.
- **n8n never trusts IDs from message content.** It only forwards the `context_token` it received.
- **Every action goes through one sub-workflow** (`80 Act`), so idempotency keys, error handling and logging live in one place.
- **All message analysis happens in n8n** (Google Gemini, with a keyword fallback). The webhook carries every setting of the number, so n8n needs no extra calls to decide.
- **Webhook URLs aren't hardcoded in the backend code.** They're built from `N8N_BASE_URL` + a logical target map in config (`n8n.incoming → /webhook/wa-incoming`), with an optional per-business override in `integration_settings`. n8n calls the backend via `{{$env.BACKEND_INTERNAL_URL}}`.

### 8.2 Workflows

| # | Workflow | Trigger | Does |
|---|---|---|---|
| 00 | **Incoming Message Handler** | Webhook `POST /webhook/wa-incoming` | Verify HMAC → respond 200 → 15 Decide → 80 Act → `POST /ai/analysis` → `automation/ack` |
| 15 | **Decide** | Execute Workflow | Fixed checks, then one Gemini call (or the keyword fallback), then the plan of actions (see 8.3) |
| 16 | **Test a Message** | Webhook `POST /webhook/ai-test` | The dashboard's "Test a message": runs 15 with `dry_run: true` and answers the analysis and the planned actions. Nothing is sent or saved. |
| 80 | **Act** | Execute Workflow | Runs the actions in order: `messages/send` (idempotency key `{event_id}:{step}`), `conversation/handoff`, `language-menu`, `orders/ask`, `orders`, `orders/cancel`, `menu/show`. 409 → stop quietly; 5xx/429 → retry ×3; other 4xx → report error |
| 90 | **Automation Error Handler** | n8n *Error Trigger* (error workflow for all others) | `POST /internal/v1/automation/errors` with workflow, node, message and `event_id` |

### 8.3 Decision order inside 15 Decide

```
1. Fixed checks (no AI, from the webhook's settings)
  ├─ automation paused / customer blocked / handling_mode = human ─▶ stop (ack: ignored)
  ├─ "#ping" ───────────────────────────────────────────────────────▶ "pong ✅"
  ├─ new customer, several languages ──────────────────────────────▶ numbered language list
  ├─ the message is a language ("2" after the list, "français") ───▶ save it → welcome or confirmation
  ├─ waiting for order details and a location pin arrives ─────────▶ the order is placed
  ├─ closed and replies_when_closed = false, or no text ───────────▶ away message only
  └─ a word that opens the menu, or a number right after it ───────▶ menu (settings.menu.enabled)
2. Understanding (text messages)
  ├─ settings.ai.enabled and not paused ───────────────────────────▶ n8n Gemini node (LLM chain + structured
  │                                                                   output): intent, language, its own reply,
  │                                                                   the rule/FAQ it is based on, confidence
  └─ otherwise, or Gemini failed (no key, 5xx, 429, bad answer, unknown id) ▶ keyword fallback
3. The plan
  welcome (first message) → away message (once per interval) → handoff (rule action, customer asked)
                          → order (settings.orders.enabled): ask for the details, place, add to it, or cancel
                          → a menu option Gemini recognised
                          → wants to buy but orders are off, no keyword rule: handoff (ai:wants_to_order)
                          → a keyword rule's own text, or Gemini's reply if confidence ≥ min_confidence
                            (a greeting gets the menu instead, if show_on_greeting)
                          → or handoff (unsure + handoff_when_unsure), or the menu again (show_when_lost)
                          → language confirmation (before the away message)
```

Gemini writes the reply itself, using only the knowledge in the prompt (FAQs, rules, description, hours; never customer names or phones). It is sent with `automation_source: ai` and, when it relies on an FAQ, that FAQ's id as `automation_ref` (checked against the number, counted as a hit). A keyword rule's text is always sent word for word. A 429 pauses Gemini for 60 s (or until the daily reset) in the workflow's static data, so a burst doesn't burn the quota.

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
- Selection accepts `1`, `١` (Arabic-Indic digit), `1️⃣`, and an option's exact name.
- Unclear input → the menu again; the third time in a row → a person (`menu_lost`).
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

### 9.1 Incoming message (backend → n8n, `message.received`, schema 2.0)

The stored event holds the message and its context. `settings` and `recent_messages` are added **when the webhook is sent** (also on retries), so n8n always gets the number's current settings.

```json
{
  "schema_version": "2.0",
  "event_id": "4f6c1d0e-2a8b-4a39-9f0e-5a7c2b1e9d11",
  "event_type": "message.received",
  "occurred_at": "2026-12-18T10:15:42Z",
  "context_token": "eyJhbGciOiJIUzI1NiJ9...sig",
  "business": { "id": "b1f0...", "name": "Padel Club Lac 2", "timezone": "Africa/Tunis", "default_language": "ar-TN", "enabled_languages": ["ar-TN", "fr"], "automation_enabled": true },
  "whatsapp_account": { "id": "a7d1...", "label": "Lac 2", "provider": "baileys", "phone_number": "+21671000000" },
  "customer": { "id": "c9a8...", "phone_number": "+21698765432", "name": "Sami", "language": null, "is_new": true, "is_blocked": false },
  "conversation": { "id": "c2e4...", "status": "open", "handling_mode": "bot", "assigned_member_id": null },
  "message": { "id": "e1d2...", "provider_message_id": "3EB0A1B2C3D4E5F6", "type": "text", "text": "Aslema, 9adeh soum terrain?", "media": null, "timestamp": "2026-12-18T10:15:41Z" },
  "settings": {
    "languages": { "default": "ar-TN", "enabled": ["ar-TN", "fr"], "confirmations": { "fr": "C'est noté, je vous réponds en français." } },
    "hours": { "state": "open", "is_open": true, "away_kind": null, "replies_when_closed": true, "timezone": "Africa/Tunis", "next_open_at": null, "back_at": {}, "uses_shared_settings": true },
    "away": { "kind": null, "interval_minutes": 240, "recently_sent": false, "texts": {}, "assistant_note": {}, "assistant_note_answering": {} },
    "welcome": { "welcomed": false, "ask_language": false, "awaiting_language_choice": false, "asked_options": [], "texts": { "ar-TN": "Aslema 👋 ..." } },
    "handoff": { "send_message": true, "auto_resume_hours": 4 },
    "keyword_rules": [{ "id": "…", "name": "Employee", "keywords": ["employé"], "keywords_normalized": ["employe"], "match_type": "contains_any", "priority": 0, "action": "handoff", "own_number": false, "replies": {} }],
    "faqs": [{ "id": "…", "keywords": ["soum", "prix"], "keywords_normalized": ["soum", "prix"], "match_type": "contains_any", "priority": 0, "own_number": false, "texts": { "ar-TN": { "question": "9adeh soum?", "answer": "60 DT/sé3a" } } }],
    "ai": { "enabled": true, "business_description": "", "instructions": "", "min_confidence": 0.6, "handoff_when_unsure": false, "extract_fields": ["date", "time", "party_size"], "uses_shared_settings": true }
  },
  "recent_messages": [{ "from": "customer", "text": "..." }]
}
```

Notes: `customer.phone_number` and `customer.name` are for the business; n8n never sends them to Gemini. The payload never contains session data, auth paths, or other customers. `recent_messages` = the last 6 text messages before this one (customer / team / bot, no names).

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
  "workflow_name": "80 Act",
  "workflow_execution_id": "18342",
  "node_name": "Run actions",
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
| **Capability limits** | — | Send endpoint can only reply within the token's conversation; rate-limited per conversation (the number's spam limit + 2 per minute, 12 by default) and per WhatsApp number (60 / minute) |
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
| **Rate limiting** | express-rate-limit with Redis store: login (5/min/IP + per email), public API (300/min/user), internal send (per conversation + per WhatsApp number), incoming messages (spam protection, `milestones/spam-protection.md`), outbound gateway throttle (≥1–2 s between messages per account) |
| **Security headers** | helmet, strict CORS (dashboard origin only), HTTPS via Caddy |
| **Session file protection** | Volume only on gateway, non-root, `0700`, not in image, not in backups unencrypted, never in API responses or logs |
| **Secrets** | `.env` never committed; `.env.example` documents them; zod refuses to boot if missing; integration secrets AES-256-GCM encrypted at rest |
| **Idempotency / duplicates** | Unique `provider_message_id` (inbound), unique `idempotency_key` (outbound), unique `webhook_events.idempotency_key`, n8n dedupe on `event_id` |
| **Retries** | BullMQ exponential backoff for n8n delivery and outbound sends; dead-letter → `automation_errors` + manual retry button; sends **not** retried automatically after the gateway reports the message may have been sent (avoid double messages) |
| **Logging** | pino JSON with `requestId`/`eventId`; PII minimization (no message bodies at info level); log rotation |
| **Audit logs** | Login (success/fail), WhatsApp connect/logout, settings changes, role changes, handoffs, data exports |
| **Backup & recovery** | Nightly `pg_dump` (encrypted, off-server, 14-day retention) + weekly restore test; n8n DB + `N8N_ENCRYPTION_KEY` backed up; workflows in git; `wa_auth` volume backed up encrypted but **recovery plan = re-scan QR**; documented runbook |
| **Privacy** | Customer phone numbers and messages are personal data: retention setting per business (later), data export/delete per customer, Tunisian personal-data law (Loi organique 2004-63) and GDPR for EU customers to be reviewed before selling |
