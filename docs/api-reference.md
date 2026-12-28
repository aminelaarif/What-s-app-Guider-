# API reference

Every endpoint of version 1.0.0. The rules for each field are in the zod schemas next to the routes in `backend/src/modules/`.

- [Conventions](#conventions)
- [Public API](#public-api): used by the dashboard, on port 3000 under `/api/v1`
- [Internal API](#internal-api): used by n8n only, on port 3001 under `/internal/v1`
- [Webhooks](#webhooks-to-n8n): what the API sends to n8n

## Conventions

**Logging in.** `POST /auth/login` sets the `sid` cookie and returns a `csrfToken`. Send that token as `X-CSRF-Token` with every request that isn't a `GET`. `GET /auth/me` returns it again.

**JSON.** Send `Content-Type: application/json`. Unknown fields are refused on most routes.

**Lists** return `items` and `nextCursor`. Pass `?cursor=` to get the next page and `?limit=` to change its size.

**Errors** look like this:

```json
{ "error": { "code": "VALIDATION_FAILED", "message": "Some fields are invalid.", "details": [{ "path": "name", "message": "..." }] } }
```

| Status | Meaning |
|---|---|
| 401 | Not logged in, or the wrong key |
| 403 | Your role isn't allowed, or the CSRF token is missing |
| 404 | Doesn't exist, or belongs to another business |
| 409 | Not possible right now, for example `ORDER_ALREADY_DECIDED` |
| 422 | A field is wrong |
| 429 | Too many requests. See `Retry-After` |

**Limits.** 300 requests a minute per user, 5 logins a minute per address and 10 an hour per email, 5 new accounts an hour per address, 30 sent messages a minute per user.

**Roles.** *All* means owner, admin and agent. *Managers* means owner and admin.

**Per-number settings.** Endpoints marked **scoped** work the same way:

| Request | Does |
|---|---|
| `GET /x` | The shared settings, and what each number uses |
| `GET /x?accountId=` | One number's settings: its own, or the shared ones it follows |
| `PUT /x[?accountId=]` | Save them (managers) |
| `POST /x/own?accountId=` | Give the number its own, copied from the shared ones (managers) |
| `DELETE /x/own?accountId=` | Follow the shared settings again (managers) |

## Public API

`GET /health` (also `/api/v1/health`) needs no login and reports the database and Redis.

### Account: `/auth`

| Method | Path | Body or purpose |
|---|---|---|
| POST | `/register` | `email`, `password`, `fullName`, `businessName`; optional `preferredLanguage`, `businessTimezone`, `businessDefaultLanguage` |
| POST | `/login` | `email`, `password` |
| POST | `/logout` | |
| GET | `/me` | The user, their businesses and the CSRF token |
| PATCH | `/me` | `fullName`, `preferredLanguage` |
| POST | `/password` | `currentPassword`, `newPassword`. Logs out other devices |

### Businesses: `/businesses`

| Method | Path | Who | Purpose |
|---|---|---|---|
| GET | `/` | All | Your businesses |
| POST | `/` | Anyone logged in | Create one: `name`, optional `industry`, `timezone`, `defaultLanguage`, `enabledLanguages` |
| GET | `/:businessId` | All | One business |
| PATCH | `/:businessId` | Managers | Profile, languages, and `automationEnabled` |

**All the paths below start with `/api/v1/businesses/:businessId`.**

| Method | Path | Who | Purpose |
|---|---|---|---|
| GET | `/overview?accountId=` | All | Counts, and the counts per number |
| GET | `/stream` | All | Live updates (Server-Sent Events). QR codes go to managers only |

### Team: `/members`

| Method | Path | Who | Purpose |
|---|---|---|---|
| GET | `/` | All | The team |
| POST | `/` | Managers | `email`, `role` (`admin`, `agent`); `fullName` and `password` for a new account |
| PATCH | `/:memberId` | Managers | `role`, `isActive`. Only the owner manages admins |

### WhatsApp numbers: `/whatsapp/accounts`

| Method | Path | Who | Purpose |
|---|---|---|---|
| GET | `/` | All | Numbers with their status |
| POST | `/` | Managers | Add one: `label` |
| PATCH | `/:accountId` | Managers | Rename: `label` |
| DELETE | `/:accountId` | Managers | Unlink and remove |
| POST | `/:accountId/connect` | Managers | Start connecting |
| GET | `/:accountId/qr` | Managers | The current QR code |
| POST | `/:accountId/qr/refresh` | Managers | A new QR code after it expired |
| POST | `/:accountId/logout` | Managers | Unlink the phone |
| GET | `/:accountId/events` | All | Connection history |
| POST | `/:accountId/dev/simulate-scan` | Managers | Test mode only |
| POST | `/:accountId/dev/simulate-message` | Managers | Test mode only: `from`, `profileName`, `body`, `type` |

### Conversations: `/conversations`

Open to all members.

| Method | Path | Purpose |
|---|---|---|
| GET | `/` | The inbox. Filters: `accountId`, `status`, `unread`, `q`, `mode` (`bot`, `human`), `assigned` (`me`, `none`, a member id), `spam` |
| GET | `/:conversationId` | One conversation |
| PATCH | `/:conversationId` | `status`: `open`, `pending`, `resolved` |
| GET | `/:conversationId/messages` | Its messages, newest first |
| POST | `/:conversationId/messages` | Send `body`. Needs the header `Idempotency-Key`. Stops the bot in this chat |
| POST | `/:conversationId/messages/:messageId/retry` | Send a failed message again |
| GET | `/:conversationId/messages/:messageId/media` | The photo, voice note or file |
| POST | `/:conversationId/read` | Mark as read |
| POST | `/:conversationId/handoff` | Take over: optional `reason`, `assignToMe` |
| POST | `/:conversationId/resume-automation` | Hand back to the bot |
| POST | `/:conversationId/assign` | `memberId`, or `null` for nobody |
| POST | `/:conversationId/unpause-bot` | End a spam pause |
| POST | `/:conversationId/spam` | `spam`: `true` or `false` |
| GET | `/:conversationId/history` | Who took it, assigned it or closed it |
| GET | `/:conversationId/analysis` | What the bot understood |

### Customers: `/customers`

Open to all members.

| Method | Path | Purpose |
|---|---|---|
| GET | `/` | Filters: `accountId`, `filter` (`all`, `blocked`, `spam`), `tag`, `q` |
| GET | `/summary?accountId=` | Counts and the tags in use |
| GET | `/:customerId` | One customer with chats and orders |
| PATCH | `/:customerId` | `displayName`, `tags`, `notes`, `language`, `isBlocked`, `spam` |

### Orders

| Method | Path | Who | Purpose |
|---|---|---|---|
| GET | `/orders` | All | Filters: `accountId`, `status` (`new`, `confirmed`, `rejected`, `all`) |
| GET | `/orders/counts` | All | Counts per status and number |
| GET | `/orders/:orderId/message?status=` | All | The message the customer would get |
| POST | `/orders/:orderId/confirm` | All | Confirm and tell the customer |
| POST | `/orders/:orderId/reject` | All | Reject, with an optional `reason` |
| | `/order-settings` | | **Scoped**: `enabled`, `keywords`, `messages` |

### Automatic replies

| Method | Path | Who | Purpose |
|---|---|---|---|
| GET, PUT | `/welcome-messages` | All, managers | `items` (one per language) and `askLanguage`. Not per number |
| GET | `/faqs?accountId=` | All | The FAQs, or those that answer on one number |
| POST | `/faqs` | Managers | `keywords`, `translations`; optional `accountId`, `matchType`, `priority`, `isEnabled` |
| GET, PUT, DELETE | `/faqs/:id` | All, managers | One FAQ |
| PATCH | `/faqs/:id/enabled` | Managers | `isEnabled` |
| | `/keyword-rules` | | The same routes as `/faqs`. A rule has `name`, `actionType` (`reply_text`, `handoff`) and `replies` instead of `translations` |
| | `/chat-menu` | | **Scoped**: the whole menu in one document |
| | `/ai-settings` | | **Scoped**: `enabled`, `businessDescription`, `instructions`, `minConfidence`, `handoffWhenUnsure`, `extractFields` |
| | `/handoff-settings` | | **Scoped**: `sendMessage`, `messages`, `autoResumeHours` |
| | `/flood-settings` | | **Scoped**: the spam limits, the pause and its message |
| GET | `/flood-settings/spammers?accountId=` | All | Customers marked as spammers |

### Opening hours: `/availability`

| Method | Path | Who | Purpose |
|---|---|---|---|
| GET | `/?accountId=` | All | Hours, holidays, away settings and the status now |
| GET | `/numbers` | All | The status of every number |
| PUT | `/hours?accountId=` | Managers | `hoursEnabled`, `weekly`, `holidays` |
| PUT | `/away?accountId=` | Managers | `manualAway`, `awayIntervalMinutes`, `repliesWhenClosed`, `messages` |
| POST, DELETE | `/own?accountId=` | Managers | As in the scoped endpoints |

### Automation: `/automation`

| Method | Path | Who | Purpose |
|---|---|---|---|
| GET | `/status` | Managers | n8n, the last 24 hours and the latest errors |
| GET | `/ai-usage?accountId=` | Managers | How many messages the AI read, and the last error |
| POST | `/test-match` | Managers | "Test a message": `text`, optional `accountId`, `language`. Sends nothing |

## Internal API

Not reachable from outside Docker. Every request except `/health` needs `Authorization: Bearer <N8N_INTERNAL_API_KEY>`. Every request except `/health` and `/automation/workflow-errors` also needs `X-Context-Token`, which comes with each event. The business and the conversation are read from that token, never from the body.

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | Is the API up? |
| GET | `/context` | The business, number, customer and conversation |
| POST | `/messages/send` | Send a reply* |
| POST | `/language-menu` | Prepare the numbered language list |
| POST | `/menu/show` | Send a chat menu* |
| POST | `/conversation/handoff` | Hand over to a person* |
| POST | `/orders/ask`, `/orders`, `/orders/cancel` | Ask for the details, create the order, or drop the request* |
| POST | `/ai/analysis` | Report what was understood |
| POST | `/automation/ack` | Report that the event is finished |
| POST | `/automation/errors` | Report a failure in one conversation |
| POST | `/automation/workflow-errors` | Report a failed workflow |

\* Sending needs an `Idempotency-Key`: the same key never sends twice. Common refusals are `409 CONVERSATION_IN_HUMAN_MODE`, `409 ALREADY_WELCOMED`, `409 AWAY_ALREADY_SENT`, `422 AUTOMATION_REF_NOT_ON_NUMBER` and `503 WHATSAPP_NOT_CONNECTED`.

## Webhooks to n8n

| Address in n8n | When |
|---|---|
| `POST /webhook/wa-incoming` | A customer message (`message.received`) |
| `POST /webhook/ai-test` | "Test a message" in the dashboard |

Each request has `X-Event-Id`, `X-Timestamp` and `X-Signature`. The signature is `sha256=` followed by HMAC-SHA256 of `timestamp + "." + body` with `N8N_WEBHOOK_SECRET`. n8n refuses a wrong signature or a timestamp more than 5 minutes off. A full example of the body is in the [design document, section 9.1](03-api-n8n-contracts-security.md#91-incoming-message-backend--n8n-messagereceived-schema-20).
