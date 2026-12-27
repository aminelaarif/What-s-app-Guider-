# 04 — Roadmap, Open Decisions & Cloud API Migration

> **Design document.** Written before and during the work; some parts were planned and never built, or changed later. For version 1.0.0 as it is, see the [changelog](../CHANGELOG.md).

Covers: development roadmap (§12), risks and decisions to settle before coding (§13), and the migration strategy to the official WhatsApp Cloud API (§14).

---

## 12. Development roadmap

Each milestone is small enough to finish and understand in a few sessions. Before each one I'll list the files to be created and wait for your approval.

### Phase 0: Foundations

| # | Milestone | You'll learn | Done when (test) |
|---|---|---|---|
| **M0** | **Repo & infrastructure skeleton.** `docker-compose.yml` with PostgreSQL, Redis, n8n; `.env.example`; empty backend + frontend that boot; health endpoints. | Docker networks/volumes, env config | `docker compose up` → `GET /health` = ok; n8n editor opens on localhost; `psql` connects |
| **M1** | **Database + auth + businesses.** Knex setup, migrations for `users`, `user_sessions`, `businesses`, `business_members`, `audit_logs`; register/login/logout/me; membership + role middleware. | Migrations, password hashing, cookie sessions, middleware | Integration tests: register → login → me; wrong password = 401; user A can't access business B (404); rate limit on login |
| **M2** | **Dashboard shell.** Vite + Tailwind + Router + TanStack Query + i18next; login page; layout with sidebar of all 13 sections (placeholders); business switcher; **RTL switching from day one**. | React structure, auth flow, RTL with logical Tailwind classes | Log in via UI; switch language to Arabic → whole layout mirrors |

### Phase 1: WhatsApp connection (the riskiest part, so it comes first)

| # | Milestone | Done when (test) |
|---|---|---|
| **M3** | **Gateway process + one QR connection.** `gateway.js`, `SessionManager`, `ClientWrapper` (LocalAuth on volume), Redis command queue, `whatsapp_accounts`/`whatsapp_sessions` migrations, connect endpoint, SSE stream, QR modal in Connections page. | Click Connect → QR appears → scan with a **test number** → status CONNECTED in UI within seconds |
| **M4** | **Session lifecycle.** Restore on restart (staggered), QR expiry + regenerate, logout + file deletion, reconnect with backoff, watchdog, Redis lock, connection history UI, last-active display. | Restart `wa-gateway` container → reconnects without QR. Restart `api` → WhatsApp unaffected. Unlink device from phone → LOGGED_OUT in UI. Double-click connect → still one Chromium (`ps`). |

### Phase 2: Messages flowing

| # | Milestone | Done when (test) |
|---|---|---|
| **M5** | **Inbound pipeline + storage.** Normalizer, `customers`/`conversations`/`messages` migrations, dedupe, unread counts, `message_create` for phone-typed messages. | Send from a second phone → appears in DB; replaying the same event inserts nothing; unit tests for normalizer |
| **M6** | **Conversations inbox UI.** List, search, filters, pagination, thread view, live updates via SSE, mark read, agent reply (outbound queue + acks). | Two-browser test: message arrives live; agent reply reaches phone; ticks update sent → delivered → read |
| **M7** | **n8n bridge.** `webhook_events` outbox, HMAC signing, delivery worker with retries, context token, internal API (port 3001) with `context`, `messages/send`, `automation/errors`, `automation/ack`. Workflows 00, 80, 90 with an "echo" reply. | Customer says "hi" → echo reply comes from n8n. Stop n8n → events retry → start n8n → delivered. Wrong signature → n8n rejects. Send with reused Idempotency-Key → no second message. |

### Phase 3: Module 1 automations

| # | Milestone | Done when (test) |
|---|---|---|
| **M8** ✅ | **Welcome messages** (multi-language, once per customer) + **Customer Identification** workflow (language selection). | First message → welcome; second message → no welcome; language honoured |
| **M9** ✅ | **Working hours, holidays, away messages** + `is_open_now` calculator (timezone, split shifts, overnight) + throttle. | Unit tests for calculator across DST-free `Africa/Tunis` and a DST zone; out-of-hours message sent once per 4 h |
| **M10** ✅ | **FAQs + keyword rules** with normalizer, priority/conflict handling, `test-match` tool in dashboard (matching moved to n8n in the AI milestone). | Test-match shows chosen rule and reason; Arabizi + Arabic keywords both match |
| **M11** ✅ | **Chat menus** (numbered), menu state, invalid input, back to main, decided in n8n's 15 Decide. | Walk through a 2-level menu from a phone; garbage input 3× → handoff |
| **M12** ✅ | **Human handoff & assignments**: handling_mode, assign, statuses, resume automation, 409 guard, agent role. | Agent replies → bot stops; n8n send returns 409; resume → bot answers again |
| **AI** ✅ | **Message analysis in n8n** (Dec 2026, see `milestones/AI-message-analysis.md`): the backend stops reading messages. The webhook carries every setting of the number; n8n decides with Google Gemini (intent, language, which FAQ/rule answers, details) and falls back to keywords. Replaces the backend matcher, the language guesser and workflows 10/20/30/40/50/70. | A message in Arabizi gets the right FAQ through Gemini; with no key the keywords answer; 429 → fallback; the dashboard shows what the bot understood |

### Phase 4: Product polish & production

| # | Milestone | Done when (test) |
|---|---|---|
| **M13** | **Overview, Automation Status, errors page**, retry dead events, Customers page (block, notes; ✅ done, see `milestones/customers.md`), "needs a person" notifications. | Kill n8n → error visible + retry button works |
| **M14** | **Hardening**: rate limits everywhere, helmet/CORS/CSRF review, audit log coverage, log redaction, backups + restore drill, Caddy HTTPS, production compose. | Restore DB backup to a fresh machine; security checklist in 03 ticked |
| **M15** | **Pilot** with 1–2 real businesses (e.g. a padel club) on dedicated numbers; monitor for 2–4 weeks. Move Gemini to a paid plan first (the free plan may use the data). | Feedback list → next module plan (booking) |

Later modules: booking (Google Calendar), Google Sheets export, payments, industry templates, billing, Cloud API provider.

---

## 13. Risks and decisions to resolve before implementation

### 13.1 Decisions (my recommendation in **bold**)

> **Status: all recommendations approved by Amine on 2026-12-18.** The bold option is the decision for D1–D13.

| # | Decision | Options | Recommendation |
|---|---|---|---|
| D1 | Process architecture | A single process / **B API + gateway** / C container per tenant | **B** (01 §1) |
| D2 | Session storage | **LocalAuth on Docker volume** / RemoteAuth (S3) now | **LocalAuth** now, RemoteAuth at multi-server stage |
| D3 | DB access | Knex / **Prisma** / raw `pg` | **Prisma** since the switch after M7 (asked for by the owner). M0 to M7 were built with Knex. |
| D4 | Dashboard realtime | **SSE** / Socket.IO | **SSE** (one-way is enough; no extra dependency) |
| D5 | Dashboard auth | **Cookie session** / JWT | **Cookie session** (simpler revocation, safer storage) |
| D6 | Matching logic location | **n8n (Gemini + keyword fallback)** / backend matcher | **n8n**, changed on 2026-12-20 by Amine: all message analysis in n8n with Google Gemini; on 2026-12-21 moved to n8n's native Gemini node (Gemini writes the replies); the Code nodes stay unit-tested from the workflow JSON. The backend matcher was removed. |
| D7 | Groups & status broadcasts | **Ignore in v1** / support | **Ignore** |
| D8 | Media in v1 | Store metadata only / **download + store images & voice notes** | **Metadata + download small media (≤ 16 MB) to a local volume**; S3 later |
| D9 | One or many numbers per business in v1 | **One** / many | **Many** (up to `WA_MAX_NUMBERS_PER_BUSINESS`, default 5). Was one until Dec 2026 |
| D10 | Resolved conversation + new message | **New conversation** / reopen old | **New conversation** (cleaner per-issue history) |
| D11 | Hosting target | **One VPS (8 GB RAM, e.g. Hetzner/OVH/Contabo)** / managed PaaS | **VPS with Docker Compose.** PaaS platforms handle Chromium + persistent volumes poorly. |
| D12 | n8n edition & license | Self-hosted Community Edition (Sustainable Use License) | Fine for automating *your own* product's internal workflows. **Don't** expose the n8n editor to customers or resell n8n itself; read the license before launch. |
| D13 | Tunisian Arabic handling | Arabic script only / **Arabic script + Arabizi keywords** | **Both**; language detection is best effort, with business default as fallback |

### 13.2 Risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| WhatsApp bans/restricts a business number for unofficial-client use | Medium | High (business loses its number) | Reply-only automation, throttling, no broadcast feature, warm-up guidance, dedicated numbers, honest onboarding disclaimer, Cloud API path |
| WhatsApp Web update breaks `whatsapp-web.js` | High (happens periodically) | High (all tenants down) | Pin versions, staging number for upgrades, watch releases/issues, status page for customers, fast rollback via image tags |
| Chromium memory/CPU exhaustion | Medium | Medium | Per-client memory watchdog, staggered starts, capacity planning per server, limits in compose |
| Duplicate replies (retries, double events) | Medium | Medium (annoys customers) | Unique constraints, idempotency keys, event dedupe (02, 03) |
| Cross-tenant data leak | Low with design | Critical | Composite FKs, mandatory businessId, context tokens, isolation tests |
| Session file theft | Low | Critical (account takeover) | Volume isolation, non-root, encrypted backups, no exposure path |
| n8n becomes a single point of failure | Medium | Medium | Outbox + retries, error workflow, backend-computed flags so workflows stay simple, optional "static fallback reply" by backend when n8n is down > N minutes |
| Scope creep / solo-dev burnout | High | High | Strict milestones, approve one at a time, pilot early |
| Legal (data protection, WhatsApp ToS) | Medium | High | Privacy policy, DPA template for businesses, data export/delete, be transparent that it's not the official API |

---

## 14. Migration strategy: whatsapp-web.js → WhatsApp Cloud API

### 14.1 The seam: a provider contract

Everything above the provider speaks **internal, provider-neutral types** (the payloads in 03 §9 contain no wwebjs-specific fields apart from opaque IDs).

```
WhatsAppProvider (contract)
  start(accountId)                 → wwebjs: launch client + QR | cloud: verify token & phone_number_id
  stop(accountId)
  logout(accountId)                → wwebjs: unlink + delete files | cloud: deregister webhook / no-op
  getStatus(accountId)
  sendMessage(accountId, OutboundMessage) → { providerMessageId }
  capabilities()                   → { qrAuth, interactiveButtons, lists, templates, serviceWindowHours, polls }

Emits (normalized):
  InboundMessage { accountId, providerMessageId, fromWaId, type, text, media, timestamp }
  MessageStatus  { accountId, providerMessageId, status }
  ConnectionUpdate { accountId, status, reason }
```

- `whatsapp_accounts.provider` decides which adapter handles each account, **per business**. You can run both side by side and move businesses one by one.
- `messages.provider_message_id` is an opaque string, which works for wwebjs IDs and Cloud API `wamid`s alike.
- Menus are stored as data and rendered by the provider: numbered text for wwebjs, interactive buttons/lists for Cloud API (using `capabilities()`).

### 14.2 What changes for a Cloud API account

| Area | whatsapp-web.js | Cloud API adapter |
|---|---|---|
| Connect | QR scan | Meta Embedded Signup / system-user token, `phone_number_id` (token encrypted in `integration_settings`) |
| Inbound | `message` event in gateway | Meta webhook → new public endpoint `POST /webhooks/meta` (verify `X-Hub-Signature-256`) → **same** `wa.inbound` queue |
| Outbound | `client.sendMessage` | Graph API `POST /{phone_number_id}/messages` (no Chromium, no gateway needed) |
| 24-hour window | none | Free-form replies only within 24 h of the customer's last message; outside it, an **approved template** is required. Outbound service checks `conversations.last_inbound_at` and returns `TEMPLATE_REQUIRED`. |
| Pricing | free (but risky) | Meta charges per template message by category and country; service replies inside the window are generally free. Verify current rates before pricing your plans. |
| Interactive | numbered text | Reply buttons (3), lists (10 rows), templates |
| Reliability | best effort | Official SLA-backed infrastructure, no ban risk for unofficial-client use (normal policy enforcement still applies) |

### 14.3 What does **not** change

- n8n workflows (they call `/internal/v1/messages/send` and receive the same `message.received` payload)
- PostgreSQL schema (only uses the existing `provider` and `provider_config` columns)
- Dashboard (Connections page shows a different "connect" flow based on provider)
- Business logic: FAQs, keywords, menus, hours, handoff

### 14.4 Migration steps (when the time comes)

1. Implement `providers/cloudapi/` adapter + `POST /webhooks/meta` + template management.
2. Add `TEMPLATE_REQUIRED` handling to `80-send-message` workflow (fallback: handoff to a human).
3. Pilot one business on a new or migrated number (a number can't be on the WhatsApp Business app and the Cloud API at the same time without Meta's coexistence onboarding, so check current Meta rules).
4. Offer Cloud API as a premium/"official" plan; keep wwebjs for small businesses who accept the risk, or phase it out.

---

## Next step

Decisions D1–D13 are approved. The plan for **M0** is in [milestones/M0-infrastructure-skeleton.md](milestones/M0-infrastructure-skeleton.md) and waits for approval before any code is written.
