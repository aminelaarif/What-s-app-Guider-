# How it works

The system as built in version 1.0.0. The reasons behind the design are in the [history documents](README.md#history).

## The services

| Service | Does | Reachable from |
|---|---|---|
| `frontend` | The React dashboard, served by Vite. Forwards `/api` to the API | Port 5173 |
| `api` | Accounts, permissions, all data, live updates, and the bridge to n8n | Port 3000 (public API). Port 3001 (internal API) only inside Docker |
| `wa-gateway` | Holds the WhatsApp connections. Knows nothing about businesses or automation | Only inside Docker |
| `n8n` | Reads messages and decides what to answer | Port 5678, this computer only |
| `postgres` | All lasting data | Port 5432, this computer only |
| `redis` | Queues, rate limits, live updates, QR codes and connection locks | Only inside Docker |

`api` and `wa-gateway` share the code in `backend/` and are separate processes, so restarting the API never disconnects WhatsApp.

## The path of a message

```mermaid
sequenceDiagram
    actor C as Customer
    participant G as wa-gateway
    participant A as API
    participant N as n8n
    participant M as Gemini
    participant D as Dashboard
    C->>G: "How much is a court?"
    G->>A: queue wa-inbound
    A->>A: save the message, check spam limits
    A-->>D: live update
    A->>N: signed webhook: message + all settings of this number
    N->>N: fixed checks: language list, menu, closed...
    N->>M: the message + FAQs, rules, hours (no name or phone)
    M-->>N: intent, language, reply, how sure
    N->>A: send this reply (internal API)
    A->>A: check: still the bot's chat? not sent before?
    A->>G: queue wa-outbound
    G->>C: "A court costs 40 TND per hour"
    N->>A: what was understood, then "done"
    A-->>D: live update
```

1. **The gateway** turns a WhatsApp message into a neutral format and queues it. Groups and status updates are ignored.
2. **The API** finds the business and the customer from the number, and saves the message once even if WhatsApp delivers it twice. In the same transaction it writes an event for n8n in `webhook_events`.
3. **The delivery worker** sends the event with every setting of that number. If n8n is down, it tries again after 10 s, 30 s, 2 min, 10 min and 30 min. The event is in PostgreSQL, so a restart loses nothing.
4. **n8n** runs `00 Incoming Message Handler`, which calls `15 Decide` and then `80 Act`. See the [n8n README](../n8n/README.md).
5. **The API** checks each action and queues the reply. The gateway sends messages one at a time per number, at a calm pace.

### Who decides, who checks

**n8n decides** what to say. All message analysis is there. **The API checks** facts and never trusts n8n's choice blindly:

- one welcome per customer, one away message per interval
- no automatic reply while a person handles the chat (`409`)
- an FAQ or rule must belong to that number (`422`)
- a repeated request with the same `Idempotency-Key` sends nothing twice

## Several numbers

A business has one or more `whatsapp_accounts`. Customers and conversations belong to **one number**. Settings tables have a nullable `whatsapp_account_id`:

- `NULL`: the shared settings ("All numbers")
- a number's id: that number's own settings, which replace the shared ones

This applies to opening hours and away messages, AI, handoff, spam protection, orders and chat menus. FAQs and keyword rules use the same column to answer on all numbers or on one. Welcome messages are per business.

## The data

30 tables, defined in [`schema.prisma`](../backend/prisma/schema.prisma).

| Area | Tables |
|---|---|
| Accounts | `users`, `user_sessions`, `businesses`, `business_members`, `audit_logs` |
| WhatsApp | `whatsapp_accounts`, `whatsapp_sessions`, `whatsapp_connection_events` |
| Chats | `customers`, `conversations`, `messages`, `conversation_assignments` |
| Automatic replies | `welcome_messages`, `faq_items`, `faq_translations`, `keyword_rules`, `keyword_rule_replies`, `chat_menus` |
| Hours | `availability_profiles`, `business_hours`, `business_holidays`, `away_messages` |
| Per-number settings | `ai_settings`, `handoff_settings`, `flood_settings`, `order_settings` |
| Orders | `orders` |
| n8n | `webhook_events`, `automation_errors`, `message_analyses` |

Every table with business data has a `business_id`. Foreign keys include it, so a message can't point at another business's conversation, even if the code has a bug.

A chat has a **status** (`open`, `pending`, `resolved`) and a **handling mode** (`bot`, `human`). A message to a resolved chat starts a new conversation.

## Queues

| Queue | From → to | Carries |
|---|---|---|
| `wa-commands` | API → gateway | Connect, disconnect, log out |
| `wa-events` | Gateway → API | Connection changes |
| `wa-inbound` | Gateway → API | Customer messages |
| `wa-outbound` | API → gateway | Replies |
| `n8n-delivery` | API → API | Wakes the delivery worker |

The dashboard gets live updates over one Server-Sent Events stream per business. QR codes are sent to owners and admins only.

## WhatsApp connections

```
DISCONNECTED → INITIALIZING → QR_PENDING → AUTHENTICATING → CONNECTED
```

Other states are `QR_EXPIRED`, `RECONNECTING`, `AUTH_FAILED`, `LOGGED_OUT` and `FAILED`. The database keeps what the user wants (`desired_state`) apart from what is happening (`status`), and the gateway keeps bringing the two together. A lock in Redis makes sure one number never runs twice.

The library sits behind one [contract](../backend/src/providers/WhatsAppProvider.js) with three implementations: `baileys`, `wwebjs` and `fake`. A future Cloud API provider would be a fourth.

## Security

| Risk | Protection |
|---|---|
| Stolen passwords | argon2id hashes, at least 10 characters, limited login attempts |
| Stolen sessions | `httpOnly` cookie, only its hash is stored, CSRF token on every change |
| Seeing another business | Membership check on every route, and `business_id` in the foreign keys |
| Fake messages to n8n | HMAC-SHA256 signature with a timestamp |
| n8n reaching too much | Secret key, plus a token valid 15 minutes for one conversation. n8n can't choose who to write to |
| A looping workflow | Limits per conversation and per number |
| Leaks in logs | Passwords, tokens and secrets are removed |
| Personal data at Google | Known names and phone numbers are not sent to Gemini |

Logins, settings and team changes are recorded in `audit_logs`.
