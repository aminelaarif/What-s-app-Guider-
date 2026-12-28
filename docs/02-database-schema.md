# 02 — PostgreSQL Schema (§6)

> **Design document.** Written before and during the work; some parts were planned and never built, or changed later. For version 1.0.0 as it is, see [How it works](how-it-works.md#the-data) and [`schema.prisma`](../backend/prisma/schema.prisma).

PostgreSQL 16. All primary keys are `uuid` (`gen_random_uuid()`), so IDs aren't guessable or enumerable across tenants. All timestamps are `timestamptz` stored in UTC, with the business timezone applied only for display and for working-hours logic.

---

## 6.1 Tenant-isolation strategy

1. **Every tenant-owned table has `business_id NOT NULL`.** Global tables (no tenant): `users`, `audit_logs` (has a nullable business_id), and the auth session tables.
2. **Composite foreign keys keep children inside the same tenant.** Each tenant table has `UNIQUE (business_id, id)`, and children reference `(business_id, parent_id)`. Example: a message *cannot* point at a conversation of another business, even if application code has a bug.
   ```sql
   FOREIGN KEY (business_id, conversation_id) REFERENCES conversations (business_id, id)
   ```
3. **Every repository function takes `businessId` first** and every query has `WHERE business_id = $1`. `businessId` always comes from `req.business` (set by `requireMembership` after checking the user is a member), or, for n8n calls, from the verified context token. It never comes from a request body.
4. **Indexes start with `business_id`**, so tenant-scoped queries are fast and naturally partitioned.
5. **Later (optional):** PostgreSQL Row-Level Security (`SET app.business_id`) as a second safety net. It's not needed for v1 if rules 1–4 are followed and tested.

---

## 6.2 Entity-relationship overview

```mermaid
erDiagram
    users ||--o{ business_members : "belongs to"
    businesses ||--o{ business_members : has
    businesses ||--o{ whatsapp_accounts : has
    whatsapp_accounts ||--|| whatsapp_sessions : "runtime state"
    whatsapp_accounts ||--o{ whatsapp_connection_events : logs
    businesses ||--o{ customers : has
    customers ||--o{ conversations : has
    whatsapp_accounts ||--o{ conversations : "via number"
    conversations ||--o{ messages : contains
    conversations ||--o{ conversation_assignments : "assigned history"
    business_members ||--o{ conversation_assignments : assignee
    businesses ||--o{ welcome_messages : has
    businesses ||--o{ faq_items : has
    businesses ||--o{ automation_rules : "keyword rules"
    businesses ||--o{ chat_menus : has
    businesses ||--o{ business_hours : has
    businesses ||--o{ business_holidays : has
    businesses ||--o{ away_messages : has
    businesses ||--o{ webhook_events : has
    businesses ||--o{ automation_errors : has
    businesses ||--o{ integration_settings : has
    businesses ||--o{ audit_logs : has
```

---

## 6.3 Tables

Notation: **PK** primary key, **FK** foreign key, **UQ** unique, **IX** index. Columns `created_at` / `updated_at timestamptz NOT NULL DEFAULT now()` exist on every table unless noted.

### Identity & tenancy

#### `users`: people who log into the dashboard (global)
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| email | citext | **UQ**, case-insensitive |
| password_hash | text | argon2id |
| full_name | text | |
| preferred_language | text | `en` `fr` `ar` `ar-TN`, the UI language |
| email_verified_at | timestamptz null | |
| last_login_at | timestamptz null | |
| disabled_at | timestamptz null | |

#### `user_sessions`: dashboard login sessions (opaque cookie token)
| id uuid PK · user_id FK→users · token_hash text **UQ** (SHA-256 of cookie value) · ip inet · user_agent text · expires_at · revoked_at |
|---|
IX `(user_id)`. Revocation on logout or password change = delete/revoke rows.

#### `businesses`: tenants
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| name | text | |
| slug | text **UQ** | |
| industry | text | `padel`, `restaurant`, `gym`… (for future templates) |
| timezone | text | IANA, e.g. `Africa/Tunis`. Validated. |
| default_language | text | `ar-TN` / `ar` / `fr` / `en` |
| enabled_languages | text[] | e.g. `{ar-TN,fr}` |
| phone, email, address, location_url | text | Business info that n8n can reply with |
| automation_enabled | boolean | Global kill-switch for the business |
| plan | text | `trial`, `basic`… (future billing) |
| deleted_at | timestamptz null | Soft delete |

#### `business_members`: user ↔ business with role
| id uuid PK · business_id FK · user_id FK · role text CHECK in (`owner`,`admin`,`agent`) · display_name text · is_active bool · invited_by FK→users null |
|---|
**UQ** `(business_id, user_id)`; **UQ** `(business_id, id)`; IX `(user_id)`.

**Roles (v1):** `owner` (everything, incl. delete business and billing), `admin` (settings, WhatsApp connect, members except owner), `agent` (conversations, customers: read/reply/handoff only).

### WhatsApp

#### `whatsapp_accounts`: a WhatsApp number connected to a business (configuration)
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | Also the LocalAuth `clientId` |
| business_id | uuid FK | |
| label | text | "Main reception" |
| provider | text | `wwebjs` now; `cloud_api` later (**migration seam**) |
| wa_id | text null | e.g. `21612345678@c.us`, filled on first `ready` |
| phone_number | text null | E.164 `+21612345678` |
| display_name | text null | Push name from WhatsApp |
| desired_state | text | `connected` / `disconnected` (user intent) |
| provider_config | jsonb | Cloud API later: phone_number_id, waba_id (no secrets) |
| deleted_at | timestamptz null | |

**UQ** `(business_id, id)`; **partial UQ** `(wa_id) WHERE deleted_at IS NULL AND wa_id IS NOT NULL`, so one phone number can't be connected to two businesses.
v1 limit: one account per business (enforced in the service), but the schema allows several.

#### `whatsapp_sessions`: runtime metadata only (1:1 with account)
| Column | Type | Notes |
|---|---|---|
| whatsapp_account_id | uuid PK, FK | |
| business_id | uuid | Denormalized for tenant queries |
| status | text | State machine (01 §5.1): `DISCONNECTED`, `INITIALIZING`, `QR_PENDING`, `QR_EXPIRED`, `AUTHENTICATING`, `CONNECTED`, `RECONNECTING`, `AUTH_FAILED`, `LOGGED_OUT`, `FAILED` |
| worker_id | text null | Gateway worker that owns it now |
| auth_strategy | text | `local` / `remote` |
| auth_storage_ref | text | e.g. `local:session-<uuid>`, a **reference** to where the files live, never the files |
| last_qr_at, last_authenticated_at, last_connected_at, last_disconnected_at, last_seen_at | timestamptz null | |
| last_error_code, last_error_message | text null | Shown in UI |
| reconnect_attempts | int | Reset on `CONNECTED` |
| wwebjs_version, wa_web_version | text null | Very useful when debugging breakages |

The session **files** live on the gateway's `wa_auth` volume (01 §5.2). This table only tells you their state and where they are.

#### `whatsapp_connection_events`: append-only connection history
| id bigserial PK · business_id · whatsapp_account_id · event text (`qr`, `authenticated`, `ready`, `disconnected`, `auth_failure`, `reconnect_attempt`, `logout`, `watchdog_restart`) · from_status · to_status · reason text · meta jsonb · created_at |
|---|
IX `(business_id, whatsapp_account_id, created_at DESC)`. Retention: 90 days (scheduled cleanup).

### Customers & conversations

#### `customers`
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| business_id | uuid FK | |
| wa_id | text | `21698765432@c.us`, the stable identity within a business |
| phone_number | text | E.164 |
| profile_name | text null | WhatsApp push name (can change) |
| display_name | text null | Name set by staff (wins over profile_name) |
| language | text null | Detected or chosen language, used for replies |
| tags | text[] | |
| notes | text | |
| first_contact_at, last_contact_at | timestamptz | |
| welcomed_at | timestamptz null | **Set when the welcome is sent → prevents repeats** |
| former_names | text[] | Names the team gave before: older messages hold them, so n8n hides them from Gemini too |
| is_blocked | boolean | Automation ignores blocked customers |

**UQ** `(business_id, wa_id)`; **UQ** `(business_id, id)`; IX `(business_id, last_contact_at DESC)`; trigram IX on `(display_name, profile_name, phone_number)` for search (`pg_trgm`).

#### `conversations`: one *open thread* between a customer and an account
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| business_id | uuid | |
| customer_id | uuid | FK `(business_id, customer_id)` |
| whatsapp_account_id | uuid | FK `(business_id, whatsapp_account_id)` |
| status | text | `open`, `pending`, `resolved` |
| handling_mode | text | `bot` / `human`. **The handoff switch.** |
| assigned_member_id | uuid null | FK `(business_id, assigned_member_id)` → business_members |
| handoff_at, handoff_reason | timestamptz/text null | |
| bot_resume_at | timestamptz null | Optional: auto-return to bot after X hours of human inactivity |
| automation_state | jsonb | What the bot waits for: a pending order, and `menu`: the list the customer sees `{ menu_id, options: [ids], language, shown_at, lost_count }` |
| last_message_at | timestamptz | |
| last_message_preview | text | |
| last_inbound_at | timestamptz | Needed later for the Cloud API 24-h window |
| unread_count | int | Incremented on inbound, reset on "mark read" |
| last_away_sent_at | timestamptz null | **Away/out-of-hours throttle** |
| last_away_kind | text null | `out_of_hours` \| `manual_away`: which text that was. The other kind may go out at once |
| resolved_at | timestamptz null | |

**UQ** `(business_id, id)`. **Partial UQ** `(whatsapp_account_id, customer_id) WHERE status <> 'resolved'`, so there is at most one active conversation per customer per number. A new message after `resolved` opens a new conversation, which gives clean history per issue.
IX `(business_id, status, last_message_at DESC)` (inbox), IX `(business_id, assigned_member_id, status)`, IX `(business_id, unread_count) WHERE unread_count > 0`.

#### `messages`
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| business_id | uuid | |
| conversation_id | uuid | FK `(business_id, conversation_id)` |
| whatsapp_account_id | uuid | |
| direction | text | `inbound` / `outbound` |
| sender_type | text | `customer`, `automation`, `agent`, `phone` (typed on the business phone), `system` |
| sender_member_id | uuid null | Which agent, when `agent` |
| automation_source | text null | `welcome`, `faq`, `keyword`, `menu`, `away`, `fallback`, `handoff`… (analytics) |
| type | text | `text`, `image`, `audio`, `video`, `document`, `sticker`, `location`, `contact`, `poll`, `unsupported` |
| body | text null | Text or caption |
| media | jsonb null | `{ mimetype, filename, size, storage_key }` (media files stored on disk/S3, not in DB) |
| provider_message_id | text null | wwebjs `msg.id._serialized` / Cloud API `wamid` |
| quoted_provider_message_id | text null | Replies |
| status | text | Outbound: `queued`, `sending`, `sent`, `delivered`, `read`, `played`, `failed`. Inbound: `received`. |
| error_code, error_message | text null | |
| idempotency_key | text null | From the send request |
| provider_timestamp | timestamptz | Time on WhatsApp |
| created_at | timestamptz | Time we stored it |
| webhook_event_id | uuid null | Which n8n event produced this reply (traceability) |

**Duplicate protection:**
- **Partial UQ** `(whatsapp_account_id, provider_message_id) WHERE provider_message_id IS NOT NULL`. Inbound inserts use `ON CONFLICT DO NOTHING`. If nothing was inserted, it's a duplicate and the pipeline stops (no second n8n call).
- **Partial UQ** `(business_id, idempotency_key) WHERE idempotency_key IS NOT NULL`. A retried n8n send returns the original message instead of sending twice.

IX `(business_id, conversation_id, created_at DESC)` (thread pagination by cursor). Full-text search later: a `tsvector` column with `simple` config (Arabic, French and Arabizi don't fit one stemmer).

Volume note: messages is the biggest table. If it grows into tens of millions, partition by month. That's not needed now.

#### `conversation_assignments`: history of who handled what
| id · business_id · conversation_id · member_id null · action (`assigned`, `unassigned`, `handoff_to_human`, `returned_to_bot`, `status_changed`, `bot_paused`, `bot_unpaused`, `marked_spam`, `unmarked_spam`) · from_value · to_value · actor_type (`member`, `automation`, `system`) · actor_member_id null · note · created_at |
|---|
IX `(business_id, conversation_id, created_at)`. The current assignee lives on `conversations` for speed; this table is the audit trail.

> **As built in M12:** as above. Plus `handoff_settings` (business_id, `whatsapp_account_id` null = shared by all numbers, `send_message`, `messages` jsonb `{language: text}`, `auto_resume_hours` 1–168 or null). `bot_resume_at` is set at handoff and pushed back by each agent reply when the number has an auto-resume time. Keyword rules accept `action_type = 'handoff'`.

> **Spam protection (Dec 2026):** `flood_settings` (business_id, `whatsapp_account_id` null = shared by all numbers, `enabled`, `max_per_minute` 3–100, `max_per_hour` 10–1000, `pause_minutes` 1–1440, `send_notice`, `messages` jsonb `{language: text}`, `number_max_per_minute` 10–1000). On `conversations`: `bot_paused_until` (the bot is quiet until then) and `flood_counted_from` (older messages no longer count). Paused messages have a `webhook_events` row with status `skipped`, `skip_reason = 'flood_paused'`. On `customers` (per number): `spam_at` + `spam_source` (`auto` / `member`; null = not marked), `flood_count`, `last_flood_at`. See `milestones/spam-protection.md`.

> **Orders (Dec 2026):** `order_settings` (business_id, `whatsapp_account_id` null = shared by all numbers, `enabled` default false, `keywords`, `keywords_normalized`, `messages` jsonb `{ask, received, confirmed, rejected}` → `{language: text}`). `orders` (`number` counts per business, whatsapp_account_id, conversation_id, customer_id, `status` new/confirmed/rejected, `items`, `address`, `latitude`/`longitude`, `customer_name`, `customer_messages`, `language`, `reject_reason`, `decided_at`, `decided_by_member_id`). While the bot waits for the details, `conversations.automation_state` says so. See `milestones/orders.md`.

### Automation configuration

#### `welcome_messages`
| id · business_id · language · body text · is_enabled · send_menu_after (uuid null → chat_menus) |
|---|
**UQ** `(business_id, language)`. Placeholders allowed: `{{customer_name}}`, `{{business_name}}`.

#### `faq_items`
| Column | Notes |
|---|---|
| id, business_id | |
| question | Short label shown in dashboard |
| answer | Reply text (placeholders allowed) |
| language | `ar-TN`, `fr`… or `any` |
| keywords | text[]: normalized at save time |
| match_type | `contains_any` / `exact` / `regex` (regex: admin only, with a length limit to avoid ReDoS) |
| priority | int, higher wins |
| is_enabled | |
| translation_group_id | uuid null: groups the same FAQ in several languages |
| hit_count, last_hit_at | Analytics |

IX `(business_id, is_enabled, language)`; GIN IX on `keywords`.

> **As built in M10:** one `faq_items` row per FAQ (no `language`/`translation_group_id`), with `whatsapp_account_id` (null = all numbers, else one number), `keywords` + `keywords_normalized`, and the question/answer per language in `faq_translations (faq_id, language, question, answer)`. Keywords are shared by all languages. `match_type` is `contains_any` / `exact` / `starts_with`; regex was left out (ReDoS risk, not needed yet). Matching runs in JS on the enabled items of one business, so no GIN index.

#### `automation_rules`: keyword rules (generic table to allow other trigger types later)
| Column | Notes |
|---|---|
| id, business_id, name | |
| trigger_type | `keyword` (v1). Later: `first_message`, `media_received`, `schedule`. |
| keywords | text[] normalized |
| match_type | `contains_any` / `exact` / `starts_with` / `regex` |
| language | or `any` |
| action_type | `reply_text`, `show_menu`, `handoff`, `send_location`, `trigger_workflow` |
| action_payload | jsonb, e.g. `{ "text": "..."}` / `{ "menu_id": "..." }` |
| priority | int. **Conflict handling:** highest priority wins; ties → longest matching keyword → oldest rule. Only one rule fires per message. |
| stop_processing | bool, default true |
| is_enabled | |
| hit_count, last_hit_at | |

IX `(business_id, trigger_type, is_enabled, priority DESC)`; GIN on `keywords`. The dashboard warns when two enabled rules share a keyword at the same priority.

> **As built in M10:** the table is `keyword_rules` (name, `whatsapp_account_id`, keywords, `match_type`, priority 0–100, `action_type` = `reply_text` only for now) with the reply per language in `keyword_rule_replies (rule_id, language, body)`. M12 added the `handoff` action. Winner order: rules before FAQs → priority → this number's own item before an all-numbers one → longer matched keyword → older. `availability_profiles.replies_when_closed` (default true) says whether rules and FAQs still answer while a number is closed or away.

#### `chat_menus` (M11)
id · business_id · `whatsapp_account_id` null (null = shared "All numbers" menu, else one number's own) · enabled (default false) · keywords, keywords_normalized (words that open it) · show_on_greeting · show_when_lost · handoff_when_lost · header jsonb `{language: text}` · items jsonb: the tree of options `[{id, action (reply, faq, submenu, order, handoff), labels, texts, faqId, items}]`
**Partial UQ** `(business_id) WHERE whatsapp_account_id IS NULL`, `(whatsapp_account_id) WHERE NOT NULL`. The tree is saved as one document, because it is always read and written whole.

#### `availability_profiles` (M9)
| id · business_id · whatsapp_account_id null (null = shared "All numbers" settings, else one number's own) · hours_enabled · manual_away · manual_away_until · away_interval_minutes (default 240) |
|---|
One shared profile per business, at most one per number (partial unique indexes). `business_hours`, `business_holidays` and `away_messages` belong to a profile (`profile_id`, ON DELETE CASCADE), so all opening-hours settings are per number. **As built in M9**, holidays use `starts_on`/`ends_on` + optional `opens_at`/`closes_at`, and manual away lives on the profile.

#### `business_hours`
| id · business_id · day_of_week smallint (0=Sun … 6=Sat) · opens_at time · closes_at time · is_closed bool |
|---|
Several rows per day are allowed (split shifts, e.g. 09:00–13:00 and 15:00–22:00). Overnight ranges (`closes_at < opens_at`, e.g. 18:00–02:00) are allowed and handled by the calculator. IX `(business_id, day_of_week)`.

#### `business_holidays`
| id · business_id · date · name · is_closed bool · special_opens_at / special_closes_at null (reduced hours, e.g. during Ramadan) |
|---|
**UQ** `(business_id, date)`.

#### `away_messages`: out-of-hours and manual "away"
| id · business_id · language · kind (`out_of_hours`, `manual_away`) · body · is_enabled · min_interval_minutes (default 240) · manual_until timestamptz null |
|---|
**UQ** `(business_id, kind, language)`. Throttle: send only if `conversations.last_away_sent_at` is older than `min_interval_minutes`. It counts for the same message in the same absence only: the other kind (`last_away_kind`), or "I'm away" switched on again (`manual_away_since`), may go out at once. With only one of the two kinds written, its texts are used for both cases (`awayTextsFor`).

### Integration & reliability

#### `integration_settings`: per-business integration config
| id · business_id · provider (`n8n`, later `google_calendar`, `openai`, `payments`) · is_enabled · config jsonb (non-secret: webhook path override, workflow version) · secret_ciphertext bytea null (AES-256-GCM, key from env, **never returned by any API**) · updated_by |
|---|
**UQ** `(business_id, provider)`. The **n8n base URL and HMAC secret are platform-level env vars**, not per business. This table lets a business opt into a different workflow set later without hardcoding URLs.

#### `webhook_events`: every event we send to n8n (outbox + idempotency)
| Column | Notes |
|---|---|
| id | uuid PK, sent to n8n as `event_id` |
| business_id | |
| event_type | `message.received`, `connection.updated`… |
| idempotency_key | e.g. `msg:{account}:{provider_message_id}`, **UQ** `(business_id, idempotency_key)` |
| conversation_id, message_id | null-able refs |
| payload | jsonb (exact body sent) |
| target | Logical name, e.g. `n8n.incoming` (resolved to URL at send time) |
| status | `pending`, `delivered`, `failed`, `dead` |
| attempts | int |
| next_attempt_at | timestamptz |
| last_response_code, last_error | |
| delivered_at | |

IX `(status, next_attempt_at)`; IX `(business_id, created_at DESC)`. Retention: 30 days for delivered rows.

#### `automation_errors`: failures reported by n8n or the API (Automation Status page)
| id · business_id · webhook_event_id null · conversation_id null · source (`n8n`, `api`, `gateway`) · workflow_name · node_name · error_code · message · details jsonb · severity (`warning`,`error`) · resolved_at · created_at |
|---|
IX `(business_id, resolved_at, created_at DESC)`.

#### `audit_logs`
| id bigserial · business_id null · actor_type (`user`, `n8n`, `system`) · actor_user_id null · action (`whatsapp.connect`, `whatsapp.logout`, `faq.update`, `member.role_change`, `conversation.handoff`, `auth.login_failed`…) · target_type · target_id · ip · user_agent · changes jsonb (before/after, secrets redacted) · created_at |
|---|
IX `(business_id, created_at DESC)`, IX `(actor_user_id, created_at DESC)`. Append-only: the app DB user gets `INSERT, SELECT` only on this table.

---

## 6.4 Text normalization (for keyword/FAQ matching)

Keywords and incoming text pass through the same `normalize()` before comparison:

- lowercase, Unicode NFKC, trim, collapse whitespace
- strip Arabic diacritics (tashkeel) and tatweel `ـ`
- unify Arabic letter variants: `أ إ آ → ا`, `ة → ه`, `ى → ي`
- strip punctuation and emoji for matching (the original is kept in `messages.body`)
- **Tunisian Arabizi:** keep digits that act as letters (`3`, `7`, `9`, `5`) inside words. Businesses add both scripts as keywords, e.g. `{سوم, soum, prix, price, 9adeh, قداش}`.

This lives in one tested backend module, used both when saving keywords and when matching.
