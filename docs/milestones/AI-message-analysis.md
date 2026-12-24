# AI milestone: message analysis moves to n8n (Google Gemini)

**Status:** built (Dec 2026). Asked for by Amine on 2026-12-20: no message analysis in the backend; n8n reads every message with an AI API (Google Gemini, free tier for development) and the backend reacts to n8n's result and feeds the dashboard.

## What changed

| Before | Now |
|---|---|
| The backend normalized the text, guessed the language, matched keywords (`matcher.js`, `languageDetect.js`) and computed `flags` | The backend reads nothing. The webhook (schema **2.0**) carries the message and **every setting of the number**: languages, hours/away state, welcome, handoff, keyword rules, FAQs (all languages), AI settings, plus the last 6 messages |
| n8n workflows 10, 20, 30, 40, 50, 70 called `/automation/match`, `/faqs`, `/welcome`, `/away`, `/customer/language` | **15 Decide** decides from the webhook alone, **80 Act** carries it out, **00** reports the analysis to `POST /internal/v1/ai/analysis` |
| Keywords only | Gemini (n8n's native Gemini node) understands the message in any language or Arabizi and writes the reply from the business's own information; keywords are the fallback |

Decisions (Amine, 2026-12-20, updated 2026-12-21):
1. ~~The AI only picks the business's own FAQ/rule texts.~~ **Gemini writes the reply itself** (2026-12-21), grounded only on the webhook context (FAQs, rules, description, hours). A keyword rule's own text is still sent word for word, and "hand over" rules still hand over.
2. The AI decides keyword rules too (no exact-keyword precheck).
3. Everything happens in n8n, with n8n's own **Google Gemini** node (2026-12-21): no hand-written HTTP call, no build step; the key in `.env` becomes the n8n credential through `import.sh`.
4. Free Gemini tier for development only; paid tier before the pilot (free-tier prompts may be used by Google). Names and phone numbers are never sent to Gemini.

## How 15 Decide works

1. **Fixed checks** (no AI): automation paused, blocked customer, a person handles the chat → stop. `#ping`. Welcome step and numbered language list, a language choice/request. Closed with `replies_when_closed = false` → away message only.
2. **Gemini: understand and reply**: a Basic LLM Chain with the Google Gemini Chat Model (`GEMINI_MODEL`, temperature 0.2) and a Structured Output Parser (language, language request, intent, reply, match kind/id, confidence, wants human, mood, urgent, summary, details). The prompt holds the number's knowledge only. The chain's error output goes to Decide: no key, 5xx (the Gemini SDK retries twice), invalid answer, unknown id or 429 → **keyword fallback**. A 429 pauses Gemini for 60 s (or until the daily reset) in the workflow's static data. AI switched off for the number → fallback without calling Gemini.
3. **Plan** (Decide): welcome → away message (once per interval; a plain greeting then gets no reply of its own) → handoff (rule action, customer asked) → a keyword rule's own text → Gemini's reply when `confidence ≥ min_confidence` → otherwise handoff if `handoff_when_unsure` and the message needs an answer, else nothing. The language of the newest message wins over the saved one (Gemini answers in the language the customer just wrote); an explicit request wins over both.

The backend still enforces, on the data: 409 in human mode, one welcome per customer, one away message per interval, the FAQ/rule id must answer on this number (`422 AUTOMATION_REF_NOT_ON_NUMBER`; Gemini's replies are sent with `automation_source: ai` and the FAQ they rely on as ref), the language must be enabled.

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
| n8n | `workflows/00, 15, 16, 80` (the source of truth, editable in n8n), `tests/` (`npm test`, loads the Code nodes from the JSON), `scripts/import.sh` (Gemini credential from `.env`; unpublishes 10/20/30/40/50/70 on upgrade), `scripts/export.sh` |
| Frontend | `features/ai/useAi.js`, `pages/ai/*`, `pages/replies/TestMatchCard.jsx`, `pages/conversations/AnalysisBar.jsx`, list chips, 4 locales |

## Tested here

Follow-up PR (Gemini node, Gemini writes replies):
- Backend: full test suite; n8n: unit tests against the Code nodes inside the workflow JSON.
- Docker E2E: fresh build of the api, wa-gateway and frontend images, real n8n 3.6.8 with the langchain nodes, a mock Gemini speaking the real `generateContent` format, 3 numbers with different FAQs/rules/AI settings. 26 customer messages: French, English and Arabizi questions answered with Gemini's own text, booking details, unsure → handoff on one number only, AI off on one number, another number's FAQ not in the prompt, handoff rule, urgent complaint, 500, invalid answer, unknown id, low confidence, customer asks for a person, `#ping`, 429 + pause, welcome + language list, away while closed, language request, Test a message (nothing saved). No customer name or phone in any Gemini request. A fresh n8n without a key (placeholder credential → keyword fallback), then adding the key and running `import.sh` again (Gemini answers).
- Known limits: the Gemini node has no request timeout setting, and its SDK retries a 429 twice (one rate-limited message can cost 3 calls). A message already in flight when the 429 arrives may still call Gemini.
- Not tested here: the real Gemini API (no key in the sandbox) and the Docker `apt-get` layers (the Debian mirror is blocked in the sandbox).

## Check it locally with a real key

1. Get a key in Google AI Studio, put `GEMINI_API_KEY=...` in `.env`.
2. `docker compose up -d --build`, then `./n8n/scripts/import.sh` (as your own user, no `sudo`).
3. In n8n, open **15 Decide**: the *Google Gemini Chat Model* node uses the credential "Google Gemini (from .env)".
4. Dashboard → **AI assistant** → Test a message: "9adeh l terrain?" should show "AI (Gemini)" and Gemini's own reply based on your price FAQ.
5. Send a few real messages; **Automation status** shows them under "Read by the AI". If they all show "Keywords instead", the last error on that card says why.
6. In n8n, delete the old unpublished workflows 10, 20, 30, 40, 50, 70 if they are still there.
