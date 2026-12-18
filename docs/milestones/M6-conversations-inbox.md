# M6: Conversations inbox (read, reply, ticks, media)

**Status:** built. Tested with the fake provider (126 backend tests, a two-browser check with an owner and an agent, phone and Arabic layouts). A real-phone test (steps 2 to 10 below) is pending.

## Goal

Staff can **read and answer WhatsApp conversations from the dashboard**. New messages appear live. Replies reach the customer's phone, and their ticks update (sent, delivered, read). Photos, voice notes and documents can be opened. Several people can work in the same inbox at once, and every member sees only their own business.

This is the first milestone where the platform **sends** WhatsApp messages, so it also builds the outbound path that n8n will use in M7.

## What you'll learn

- **Optimistic UI with a real queue behind it:** the reply shows instantly with a clock icon, then turns into ticks as the gateway reports progress. The screen never lies: if sending fails, the message turns red with a Retry button.
- **Idempotency keys:** a double click or a network retry sends the message once, not twice.
- **Cursor pagination:** infinite scrolling in both the inbox list and a long thread, without the "page 2 shows a message twice" bugs of page numbers.
- **Per-number ordering:** replies on one WhatsApp number go out one at a time and in order, without slowing down other businesses.

## Features

### 1. Inbox list
The **Conversations** page lists conversations, newest activity first:
- Customer name (the name staff set, otherwise their WhatsApp name, otherwise the number), last message preview, time, and an unread badge.
- **Tabs:** Open (default), Pending, Resolved, All. An **Unread only** toggle.
- **Search** by customer name, phone number or message text (fast fuzzy search, using the `pg_trgm` index added in M5 plus a new one on message text).
- Infinite scroll, 30 at a time.
- Live: a new message moves its conversation to the top and updates the badge, without reloading.
- The browser tab title shows the unread total, for example *(3) Guider*.

### 2. Conversation thread
Clicking a conversation opens it on the right (on a phone, full screen with a back button):
- Messages as chat bubbles, grouped by day, with time and, for replies, who sent them: an agent's name, *from the phone*, or later *automation*.
- Loads the latest 50 and more when you scroll up.
- **Opening it marks it as read** (unread → 0 for everyone). New messages arriving while it's open are marked read too.
- **Status** menu: Open, Pending, Resolved. A customer message after *Resolved* opens a new conversation (the M5 rule), so each issue has its own clean history.
- A small header with the customer's name, number, and first contact date.

### 3. Replying
A text box at the bottom. **Enter** sends, **Shift+Enter** adds a new line, up to 4,096 characters. Text only in M6 (sending files is later).
1. The browser sends the reply with a random **Idempotency-Key**. If the same key arrives twice (double click, network retry), the API returns the first message instead of creating a second one.
2. The API checks that the number is **Connected**. If not, it answers right away with a clear error ("WhatsApp is not connected"), so nobody types into a dead line.
3. The message is saved as **queued**, linked to the agent who wrote it, and a job goes on a new **`wa-outbound`** queue.
4. The gateway sends it with whatsapp-web.js. Sends are done **one at a time per number, at least 1 second apart**, which keeps the order and avoids bursts that look like spam to WhatsApp. Other numbers are not slowed down.
5. The gateway reports back the WhatsApp message id, then each **ack**: sent ✓, delivered ✓✓, read (blue ✓✓), played for voice notes. Status only ever moves forward.
6. If sending fails, it's retried a few times. If it still fails, the message shows **Failed** with the reason and a **Retry** button.

**Not stored twice:** whatsapp-web.js also reports our own sent message as a new message "from the phone". The gateway recognises its own sends and links them to the agent's message instead of creating a phone reply.

**Bot or human:** replying does **not** yet switch the conversation to "human handling". That switch, assignment and "resume automation" all come together in M12 (handoff). Until M8 there is no automation to switch off anyway.

### 4. Photos, voice notes, documents
WhatsApp's download links expire, so the gateway **downloads media when the message arrives** (also during catch-up), up to **16 MB** per file. Larger files keep their details and show "File too large to download".
- Files go on a new private Docker volume, **`wa_media`**. The gateway writes it; the API mounts it **read-only**. Files are named by random ids, never by the customer's file name.
- The dashboard loads them through `GET …/messages/:messageId/media`, which checks membership like every other route. There's no public file URL.
- Images and stickers show inline (click to enlarge), voice notes and audio get a player, video plays inline, documents download with their original name. Locations open in OpenStreetMap. Contact cards show as text.
- Files are sent with safe headers: their real type, `nosniff`, and **download-only for anything that isn't an image, audio or video** (so an uploaded HTML file can never run in the dashboard).
- Media older than **90 days** is deleted by the daily cleanup job. The message stays and shows "File no longer available". The number of days is a setting (`MEDIA_RETENTION_DAYS`).

### 5. Who can do what
All members (owners, admins and agents) can read, reply, mark as read and change the status. Every query is scoped to the member's business: a conversation id from another business returns 404, like everywhere else. Sending is rate-limited per user (30 replies a minute) on top of the per-number pacing.

## Changes by file

### Backend
| File | Change |
|---|---|
| `migrations/…0007_inbox.js` | New. Trigram index on `messages.body` for search; `media.storage_key`/download status live in the existing `media` JSON column |
| `src/modules/messaging/conversations.routes.js` | New. `GET /conversations` (filters, search, cursor), `GET /conversations/:id`, `PATCH /conversations/:id` (status), `POST /conversations/:id/read`, `GET /conversations/:id/messages` (cursor), `POST /conversations/:id/messages` (reply), `POST /conversations/:id/messages/:messageId/retry`, `GET …/messages/:messageId/media` |
| `src/modules/messaging/conversations.service.js`, `conversations.schemas.js` | New. Rules above: status changes, mark read, reply with idempotency key, retry, "not connected" guard |
| `src/modules/messaging/*.repository.js` | Inbox query (filters, search, cursor on `last_message_at, id`), thread query, status updates that only move forward |
| `src/modules/messaging/outbound.service.js` | New. Saves the queued message and puts the send job on `wa-outbound` (the same function n8n will use in M7) |
| `src/modules/messaging/messageEvents.consumer.js` | New. Handles `message.sent`, `message.failed` and `message.ack` from the gateway; publishes `message.updated` to dashboards |
| `src/modules/messaging/inbound.service.js` | Accepts media details (`storageKey`, `downloadStatus`); links the gateway's own sends instead of storing them as phone replies |
| `src/lib/queues.js` | `wa-outbound` queue |
| `src/providers/outbound.js` | New. Gateway side: per-number send chain with 1 s spacing, reports the result |
| `src/providers/mediaStore.js` | New. Saves downloaded media under random names on `wa_media`, with a size limit and path checks (same idea as `authStore.js`) |
| `src/providers/wwebjs/WwebjsProvider.js` | `sendText()`, `message_ack` listener, media download, recognises its own sends |
| `src/providers/fake/FakeProvider.js` | Fake sending with acks (sent → delivered → read), `simulateSendFailure`, fake images for incoming media |
| `src/providers/SessionManager.js`, `src/gateway.js` | Runs the outbound worker for the accounts this gateway owns |
| `src/gateway.js` (daily timer) | Deletes media files older than `MEDIA_RETENTION_DAYS`. It runs in the gateway, because only the gateway can write to `wa_media` |
| `docker-compose.yml`, `.env.example`, `src/config/env.js`, `Dockerfile` | `wa_media` volume (gateway read-write, API read-only), `MEDIA_DIR`, `MEDIA_MAX_MB=16`, `MEDIA_RETENTION_DAYS=90`, `OUTBOUND_RETRY_DELAY_MS` (first retry wait, shortened in tests) |
| `tests/unit/mediaStore.test.js` | Size limit, random names, no path tricks |
| `tests/integration/inbox.test.js` | List, filters, search, cursor pagination without gaps or repeats; thread pagination; mark read; status changes; agent can reply; tenant isolation (another business's conversation, message or media → 404) |
| `tests/integration/outbound.test.js` | With the fake provider: reply → queued → sent → delivered → read; same Idempotency-Key twice → one message; not connected → 409; failure → failed → retry → sent; order kept for 10 quick replies; own sends not stored twice; ack never moves backwards |

### Frontend
| File | Change |
|---|---|
| `src/pages/conversations/ConversationsPage.jsx` | New. Two-pane layout (one pane on phones), routes `/conversations` and `/conversations/:conversationId` |
| `src/pages/conversations/ConversationList.jsx`, `ConversationFilters.jsx` | New. Tabs, unread toggle, search, infinite scroll |
| `src/pages/conversations/Thread.jsx`, `MessageBubble.jsx`, `MessageMedia.jsx`, `MessageTicks.jsx`, `Composer.jsx` | New. Thread, bubbles by day, media display, ticks, reply box |
| `src/features/conversations/useConversations.js` | New. Queries, mutations (reply with optimistic update, mark read, status, retry) |
| `src/features/realtime/useBusinessStream.js` | `message.created`, `message.updated`, `conversation.updated` update the list and the open thread in place |
| `src/components/layout/navigation.js`, `App.jsx` | Conversations becomes a real page; unread total in the tab title |
| `src/i18n/locales/*.json` | Inbox texts in all four languages |

## How you'll test it

With a real test phone (recommended), or with `WA_PROVIDER=fake`:

1. Connect WhatsApp and open **Conversations** in two browsers (for example you as owner, and an agent you invite, or a private window).
2. From a second phone send "Aslema". It appears at the top of both inboxes within a second or two, with an unread badge.
3. Open it in browser 1. The badge disappears in both.
4. Reply "Ahla bik". It shows a clock, then ✓, then ✓✓ when the phone receives it, then blue ✓✓ when you open it on the phone. Browser 2 sees the reply and the ticks too.
5. Double-click Send quickly: the customer receives the message once.
6. Send a photo, a voice note and a PDF from the phone. The photo shows inline, the voice note plays, the PDF downloads with its name.
7. Search for the customer's name, part of their number, and a word from a message: each finds the conversation.
8. Mark it **Resolved**, then send another message from the phone: a new conversation opens.
9. Disconnect WhatsApp and try to reply: you get "WhatsApp is not connected" right away.
10. Log in as another business and paste the conversation URL: "Not found".
11. `docker compose exec api npm test` passes.

What I can test here: everything with the fake provider (simulated acks, images and failures) plus a two-browser check. Real ticks, real media and real delivery are yours.

## Not in M6

Sending files, emoji reactions, editing or deleting sent messages (later, if needed); assignment, handoff and "resume automation" (M12); customer profile editing (name, tags, notes) and the Customers page (with M12, where agents need it); sending to a number that never wrote first (not planned: reply-only keeps the number safe from WhatsApp bans); n8n (M7).

## Notes from building it

- **Where results travel:** send results and ticks (`message.sent`, `message.failed`, `message.ack`) go on the existing `wa-events` queue, so they stay in order with each other. The handler is `src/modules/messaging/messageEvents.js`.
- **Own sends:** the gateway skips WhatsApp's echo of a message it is sending. If an echo still slips through (for example when WhatsApp reports the chat under a hidden `@lid` id), the API removes the duplicate "phone" copy when the send result arrives, and tells open dashboards to drop it.
- **Live updates:** the stream now also carries `message.created`, `message.updated` and `message.removed`; `conversation.updated` carries the same shape as the inbox list. The browser tab shows the unread total.
- **Test mode:** `POST …/dev/simulate-message` accepts `"type": "image"` to send a small test picture.
- **Customers page:** moved to M12 with the other customer-profile work, as agreed in the plan.
