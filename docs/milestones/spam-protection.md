# Spam protection: pause the bot for a customer who floods it

**Status:** built. Tested with unit and integration tests, a fresh Docker build of every image, the migration on a database that already had data, and the full stack (fake WhatsApp provider, the real n8n container, a stand-in for the Gemini API) with two numbers. Real-phone test pending.

## Goal

A customer who sends too many messages must not cost Gemini calls or fill WhatsApp with bot replies, and no message may be lost. Everything is **per WhatsApp number**: shared settings for all numbers, or a number's own.

## How it works

```
message ─▶ gateway ─▶ wa-inbound ─▶ API: stored, shown in the inbox (always)
                                     │
                                     ├─ under the limit ─▶ n8n ─▶ Gemini ─▶ reply
                                     ├─ goes over it    ─▶ bot paused in this chat, one short message to the customer
                                     └─ while paused    ─▶ event "skipped: flood_paused" (no n8n, no Gemini, no reply)
```

| Setting (page **Spam protection**) | Default | Range |
|---|---|---|
| Messages in a minute, one customer | 10 | 3–100 |
| Messages in an hour, one customer | 60 | 10–1000 |
| Pause | 15 minutes | 1–1440 |
| Messages in a minute, whole number | 60 | 10–1000 |

- **During the pause** the chat shows *Bot paused* in the inbox. The team can reply, or press **Let the bot answer** to end it. If the customer keeps going over the limit per minute, the pause is extended; the short message is not sent again.
- **After the pause** counting starts again. The same goes for a chat a person hands back to the bot: the talk with the person doesn't count.
- **Whole number:** if many customers write at once, the messages over the limit are still answered, from keyword rules and FAQs only. The webhook says `settings.ai.enabled: false` for them, so the n8n workflows didn't change.
- Messages are counted by **WhatsApp's time**, not arrival: messages that waited while the number was offline are not a flood.
- Counts come from PostgreSQL under the conversation's row lock, so a restart (or an emptied Redis) loses nothing and two messages can't both start a pause.

## Marked spammers

- Going over the limit marks the customer as a **Spammer** (`customers.spam_at`), with how many times and when. The migration also marks customers who triggered a pause before this existed.
- **Per number:** customers are per WhatsApp number, so someone who floods Shop isn't marked on Courts.
- It is only a label. The bot still answers a marked customer; the pause is what stops it.
- Shown as a tag in the inbox and the chat header, with an inbox filter **Spammers**, and in the **Who spammed** list on the Spam protection page.
- The team can add or remove the mark (chat header menu, or the list). After *Not a spammer*, the next flood marks the customer again; the count is kept.

## The bot's own reply caps

These protect customers from a looping workflow, and changed with this feature:

- Per conversation: was 5 a minute, now the customer's limit per minute + 2 (12 by default; 5 when spam protection is off). Otherwise messages 6 to 10 were sent to Gemini and their answers were then refused.
- Per business (60 a minute) is now **per WhatsApp number**, so a busy number can't block the others.

## Changes by file

| Area | File | Change |
|---|---|---|
| DB | `prisma/migrations/20261224000000_flood_protection` | `flood_settings`, two columns on `conversations`, two history actions |
| | `prisma/migrations/20261224100000_spam_marks` | The spammer mark on `customers` |
| Backend | `src/modules/flood/*` | Limits, pause, notice, settings API |
| | `src/modules/automation/events.service.js`, `messaging/inbound.service.js` | The check, in the transaction that stores the message |
| | `src/modules/automation/decisionSettings.js` | The whole-number limit |
| | `src/middleware/rateLimit.js`, `automation/internal.routes.js` | The reply caps above |
| Frontend | `pages/flood/SpamProtectionPage.jsx` | The settings page |
| | `pages/conversations/HandlingBar.jsx`, `ConversationList.jsx` | *Bot paused*, *Let the bot answer* |
| Tests | `tests/integration/flood.test.js` | 16 tests |

## How you'll test it

1. `docker compose up -d --build` (the API applies the migration when it starts). No n8n import is needed.
2. **Spam protection** → *Messages in a minute*: `3` → Save.
3. From another phone, send 5 quick messages. The bot answers 3, then sends "We got your messages…" once. All 5 are in **Conversations**, marked *Bot paused*.
4. Press **Let the bot answer** and write again: the bot replies.
5. With two numbers: pick one in the number switcher → *Use its own settings* → another limit. The other number keeps the shared one.
