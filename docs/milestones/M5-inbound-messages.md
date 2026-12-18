# M5: Receiving and storing incoming messages

**Status:** built. Tested with the fake provider (101 backend tests, browser check of the live Overview numbers). A real-phone test (steps 2 to 7 below) is pending.

## Goal

When a customer writes to the business's WhatsApp number, the message is **saved once, in the right business, attached to the right customer and conversation**. This holds even if the API was down for a minute, the gateway restarted, or WhatsApp delivered the same message twice. This is the foundation for the inbox (M6) and for n8n automations (M7 and later).

There is no inbox screen yet (that's M6). To let you see it working, the **Overview** page gets three live numbers.

## What you'll learn

- **Normalizing at the edge:** the gateway turns whatsapp-web.js's large, changing message objects into a small, stable shape of our own. Nothing else in the system knows about whatsapp-web.js. That's what will make a later switch to the official Cloud API a gateway-only change.
- **Idempotency:** "at least once" delivery (queues retry) plus a unique index gives "exactly once" storage. A duplicate isn't an error, it's simply skipped.
- **Upserts and race conditions:** two messages from a new customer arriving at the same time must not create two customers or two open conversations.
- **Denormalized counters:** `unread_count` and `last_message_preview` live on the conversation so the inbox list stays fast without counting messages.

## Features

### 1. The gateway listens for messages
For each connected account the gateway listens to whatsapp-web.js's `message_create` event, which covers both kinds of message below (the separate `message` event only covers the first kind, so listening to both would store customer messages twice):
- A customer wrote to the business → **inbound**, sender `customer`.
- A message with `fromMe`: someone typed a reply **on the business phone itself** → **outbound**, sender `phone`. The conversation history then stays complete even when staff answer from the phone.

Ignored for now: groups (`@g.us`), status updates (`status@broadcast`), channels/newsletters, calls, system notices, and the business messaging itself. Each one is skipped with a `debug` log line, never an error.

### 2. A normalized message shape
The gateway converts each message into a small object and puts it on a **new queue, `wa-inbound`**:

```json
{ "accountId": "…", "providerMessageId": "false_21698765432@c.us_3EB0…", "direction": "inbound",
  "from": { "waId": "21698765432@c.us", "phone": "+21698765432", "profileName": "Sami" },
  "type": "text", "body": "Aslema, 9adeh soum terrain?", "media": null,
  "quotedProviderMessageId": null, "timestamp": "2026-12-18T10:15:41Z" }
```

- Types are mapped to ours: `chat`→text, `image`, `ptt`/`audio`→audio, `video`, `document`, `sticker`, `location`, `vcard`→contact, `poll_creation`→poll, anything else → `unsupported` (stored, so nothing silently disappears).
- **Media:** only the metadata is stored in M5 (type, mimetype, file name, size, caption). Downloading files comes with the inbox in M6, where it's actually displayed.
- **Hidden numbers (`@lid`):** WhatsApp sometimes identifies a sender by a private ID instead of their number. The gateway then asks WhatsApp for the contact's real number (`client.getContactLidAndPhone`, available in whatsapp-web.js 1.34.8). If it can't get one, the customer is stored with the private ID and no phone number, rather than dropping the message.
- A separate queue (rather than reusing `wa-events`) means a burst of messages can never delay connection-status updates, and messages get their own retry policy (5 tries with backoff, kept 7 days if they still fail).

### 3. The API stores it (one database transaction per message)
A worker in the API takes each job and:
1. Looks up the account → business **in the database**. The gateway never says which business a message belongs to, same rule as connection events. If the account was deleted, the job is dropped.
2. **Upserts the customer** by `(business_id, wa_id)`: creates them on first contact, otherwise updates their WhatsApp name and `last_contact_at`. It knows whether the customer is new (needed later for welcome messages).
3. **Finds the open conversation** for this customer and number, or opens a new one. A database rule allows only one non-resolved conversation per customer per number, so two simultaneous messages can't open two.
4. **Inserts the message** with `ON CONFLICT DO NOTHING` on `(whatsapp_account_id, provider_message_id)`. If nothing was inserted, it was a duplicate: the job ends there, with no counter changes and nothing sent to the dashboard (and, from M7, nothing sent to n8n).
5. **Updates the conversation:** `last_message_at`, a 120-character preview, `last_inbound_at`, and `unread_count + 1` for inbound. A reply typed on the phone sets `unread_count` back to 0, since someone at the business has clearly seen the conversation.
6. After commit, publishes `message.created` and `conversation.updated` on the live stream, so open dashboards update (used by the Overview numbers now, and the inbox in M6).

Message text is never written to logs, only ids and types.

### 4. Catch-up after a reconnect
whatsapp-web.js doesn't reliably fire events for messages that arrived while the gateway was offline. When an account becomes *Connected*, the gateway checks chats with unread messages and sends their recent messages (at most 50 chats × 20 messages, only from the last 24 hours) through the same queue. Duplicates are skipped by step 4, so this is safe to run as often as needed.

### 5. Text normalizer
A small tested module, `normalize()`, implementing the rules in [02 §6.4](../02-database-schema.md): lowercase, strip Arabic diacritics and tatweel, unify `أ إ آ → ا`, `ة → ه`, `ى → ي`, remove punctuation and emoji, and keep Arabizi digits (`3`, `7`, `9`, `5`) inside words. While building I added two small extras: French accents are removed (`réservé` = `reserve`) and Arabic-Indic digits become `0-9` (`٣` = `3`). It's built and tested now, and used by n8n payloads (M7) and keyword matching (M10).

### 6. Overview page: three live numbers
**Customers**, **Open conversations** and **Unread messages** for the business, updating live when a message arrives. It's a small endpoint (`GET /businesses/:businessId/overview`) that gives you a visible proof without opening `psql`. The full inbox comes in M6.

## Changes by file

### Backend
| File | Change |
|---|---|
| `migrations/…0006_customers_conversations_messages.js` | New. `customers`, `conversations`, `messages` as in [02 §6.3](../02-database-schema.md), with composite tenant foreign keys, the dedupe unique index, the one-open-conversation rule and the inbox indexes |
| `src/providers/messageNormalizer.js` | New. whatsapp-web.js message → our shape; type mapping; which chats to ignore. Pure function, unit tested with recorded sample messages |
| `src/providers/wwebjs/WwebjsProvider.js` | Listens to `message_create`, resolves `@lid` numbers, runs the catch-up on ready |
| `src/providers/fake/FakeProvider.js` | `simulateIncoming()` and `simulatePhoneReply()` test hooks |
| `src/providers/SessionManager.js` | Passes normalized messages to the `wa-inbound` queue (job id = account + message id, a first dedupe layer) |
| `src/lib/queues.js` | `wa-inbound` queue name |
| `src/lib/textNormalize.js` | New. `normalize()` from §5 |
| `src/modules/messaging/inbound.consumer.js` | New. The worker in §3 |
| `src/modules/messaging/customers.repository.js`, `conversations.repository.js`, `messages.repository.js` | New. Tenant-scoped queries (`businessId` first, as everywhere) |
| `src/modules/messaging/inbound.service.js` | New. The transaction in §3 |
| `src/modules/businesses/overview.*` | New. `GET /businesses/:businessId/overview` (any member) |
| `src/modules/whatsapp/whatsapp.routes.js` | `POST /accounts/:accountId/simulate-message`, only when `WA_PROVIDER=fake`, like the existing simulated scan |
| `src/api.js` | Starts the inbound worker |
| `tests/unit/messageNormalizer.test.js`, `tests/unit/textNormalize.test.js` | Type mapping, ignored chats, Arabic/French/Arabizi normalization |
| `tests/integration/inbound.test.js` | With the fake provider: message → customer + conversation + message; same message twice → stored once, unread 1; two messages from a new customer at once → one customer, one conversation; phone reply → outbound, unread reset; resolved conversation → next message opens a new one; message for a deleted account dropped; business A never sees business B's data; Overview numbers and tenant isolation |

### Frontend
| File | Change |
|---|---|
| `src/pages/overview/OverviewPage.jsx` | New. Three number cards, live via the existing stream |
| `src/features/overview/useOverview.js` | New. Query + invalidation on `conversation.updated` |
| `src/features/realtime/useBusinessStream.js` | Handles `message.created` / `conversation.updated` |
| `src/pages/connections/ConnectionsPage.jsx` (fake mode only) | A "Simulate an incoming message" button on a connected account, for demos (accounts now report `isTestMode`) |
| `src/i18n/locales/*.json` | Overview texts in all four languages |

## How you'll test it

With a real test phone (recommended), or with `WA_PROVIDER=fake`:

1. Connect WhatsApp as in M3 and open **Overview**.
2. From a **second phone**, send "Aslema" to the business number. Within a second or two, *Customers* shows 1, *Open conversations* 1 and *Unread* 1, without reloading.
3. Send two more messages, including a photo. *Unread* becomes 3. In `psql`: `select direction, sender_type, type, body from messages order by provider_timestamp;` shows all three, the photo with its caption and mimetype.
4. Reply from the **business phone**. A row appears with `sender_type = phone`, and *Unread* drops to 0.
5. Stop the gateway (`docker compose stop wa-gateway`), send a message from the second phone, start it again. The message shows up after it reconnects (catch-up).
6. Stop the **API** instead, send a message, start the API. The message is stored once it's back (it waited in Redis).
7. Send a message in a **group** that includes the business number. Nothing is stored.
8. `docker compose exec api npm test` passes.

What I can test here: steps 2–4 and 6–8 with the fake provider, plus the browser check of the live Overview numbers. Real-phone steps, the photo and the catch-up for real are yours.

## Not in M5

The inbox screen, sending replies from the dashboard, read ticks and media downloads (M6); sending events to n8n (M7); edited and deleted messages, reactions and groups (later, if needed); message search (with the inbox).
