# AI milestone: message analysis moves to n8n (Google Gemini)

**Status:** built (Dec 2026). Asked for by Amine on 2026-12-20: no message analysis in the backend; n8n reads every message with an AI API (Google Gemini, free tier for development) and the backend reacts to n8n's result and feeds the dashboard.

## What changed

| Before | Now |
|---|---|
| The backend normalized the text, guessed the language, matched keywords (`matcher.js`, `languageDetect.js`) and computed `flags` | The backend reads nothing. The webhook (schema **2.0**) carries the message and **every setting of the number**: languages, hours/away state, welcome, handoff, keyword rules, FAQs (all languages), AI settings, plus the last 6 messages |
| n8n workflows 10, 20, 30, 40, 50, 70 called `/automation/match`, `/faqs`, `/welcome`, `/away`, `/customer/language` | **15 Decide** decides from the webhook alone, **80 Act** carries it out, **00** reports the analysis to `POST /internal/v1/ai/analysis` |
| Keywords only | Gemini picks the rule/FAQ by meaning, in any language or Arabizi; keywords are the fallback |

Decisions (Amine, 2026-12-20):
1. The AI only **picks** the business's own FAQ/rule texts; it never writes an answer.
2. The AI decides keyword rules too (no exact-keyword precheck).
3. Free Gemini tier for development only; paid tier before the pilot (free-tier prompts may be used by Google). Names and phone numbers are never sent to Gemini.

## How 15 Decide works

1. **Fixed checks** (no AI): automation paused, blocked customer, a person handles the chat → stop. `#ping`. Welcome step and numbered language list, a language choice/request. Closed with `replies_when_closed = false` → away message only.
2. **Gemini** (one call per text message): JSON answer with a `responseSchema` whose `language` and `match_id` enums are this number's own. Timeout 8 s, one retry on 5xx, 429 pauses Gemini for 60 s (or until 08:00 UTC for the daily quota) in the workflow's static data. Any failure, AI switched off for the number, or no `GEMINI_API_KEY` → **keyword fallback** (the old matching and language guess, now in `n8n/src/`).
3. **Plan**: welcome → rule/FAQ reply when `confidence ≥ min_confidence` → or handoff (rule action, customer asked, or unsure + `handoff_when_unsure`) → language confirmation → away message.

The backend still enforces, on the data: 409 in human mode, one welcome per customer, one away message per interval, the FAQ/rule id must answer on this number (`422 AUTOMATION_REF_NOT_ON_NUMBER`), the language must be enabled.

## Per number

- `ai_settings`: one shared row (`whatsapp_account_id` null) and optional own rows per number: enabled, business description, instructions, min confidence (30–95 %), hand over when unsure, details to pick up (date, time, party size, name, product/service).
- `message_analyses`: one row per event with source (`ai` / `fallback` / `rules`), language and why, intent, match + confidence, wants human, details, mood, urgent, summary, actions, model, latency, error.

## Dashboard

- **AI assistant** page (owners/admins): per-number scope like Human handoff, the settings, a 24-hour usage card (read by AI, keywords instead, free limit reached, last error), and **Test a message** (runs workflow 16 in dry run: nothing sent or saved).
- **Conversations**: intent chip and "Urgent" tag in the list; "What the bot understood" bar in the thread (refreshed live).
- **Automation status**: the same AI usage card.

## Files

| Part | Files |
|---|---|
| Backend | `prisma/migrations/20261222000000_ai_analysis`, `src/modules/ai/*`, `src/modules/automation/decisionSettings.js`, `events.service.js` (schema 2.0), `internal.routes.js` (`/ai/analysis`, ref checks), `delivery.worker.js` (settings at send time, `callN8n`), `replies/keywords.js`; removed `replies/matcher.js`, `lib/languageDetect.js` |
| n8n | `src/*.js` + `tests/` (`npm test`), `scripts/build.mjs`, `workflows/00, 15, 16, 80` (generated), `scripts/import.sh` (unpublishes 10/20/30/40/50/70 on upgrade) |
| Frontend | `features/ai/useAi.js`, `pages/ai/*`, `pages/replies/TestMatchCard.jsx`, `pages/conversations/AnalysisBar.jsx`, list chips, 4 locales |

## Tested here

- Backend: 240 unit + integration tests; n8n code: 49 unit tests.
- Docker E2E: fresh build of every image, migrations on a new database, real n8n 3.6.8, fake WhatsApp provider, a **mock Gemini** (`GEMINI_BASE_URL`), 3 numbers with different FAQs/rules/AI settings, ~30 customer messages in French, English, Tunisian (Arabic letters and Arabizi): price question without the keyword, Arabizi, booking details, unsure → handoff on one number only, a number with the AI off, another number's FAQ not reachable, handoff rule, complaint (urgent), 500, timeout, invalid JSON, foreign id, low confidence, 429 + pause (the next message did not call Gemini), no API key, welcome + language list, away while closed, language request, Test a message (nothing saved). No customer name or phone reached the mock. Upgrade from the previous workflows: the old ones end up unpublished.
- Not tested here: the real Gemini API (no key in the sandbox) and the Docker `apt-get` layers (the Debian mirror is blocked in the sandbox; the E2E images were built without them).

## Check it locally with a real key

1. Get a key in Google AI Studio, put `GEMINI_API_KEY=...` in `.env`.
2. `docker compose up -d --build`, then `node n8n/scripts/build.mjs && ./n8n/scripts/import.sh`.
3. Dashboard → **AI assistant** → Test a message: "9adeh l terrain?" should pick your price FAQ with "AI (Gemini)".
4. Send a few real messages; **Automation status** shows them under "Read by the AI". If they all show "Keywords instead", the last error on that card says why.
5. In n8n, delete the old unpublished workflows 10, 20, 30, 40, 50, 70.
