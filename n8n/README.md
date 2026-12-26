# n8n workflows

n8n is the automation engine. It reads every incoming WhatsApp message (with
Google Gemini, or plain keywords when the AI isn't available), decides how to
answer, and asks the backend to send the replies. The backend does no message
analysis: it sends n8n the message together with **all the settings of the
number** the customer wrote to, then stores what n8n understood and shows it in
the dashboard. n8n never talks to WhatsApp, the session files or PostgreSQL directly.

## Opening the editor (development)

1. Start the stack: `docker compose up -d`
2. Open http://localhost:5678. The port is bound to `127.0.0.1`, so only your own machine can reach it.
3. The first time, n8n asks you to create an **owner account**. Use a strong password. This account controls every automation.

In production the editor is **not** exposed to the internet. Reach it through an SSH tunnel:
`ssh -L 5678:localhost:5678 you@your-server`, then open http://localhost:5678.

## Values available to workflows

docker-compose passes these to n8n. Workflows read them with `{{ $env.NAME }}`:

| Variable | Used for |
|---|---|
| `BACKEND_INTERNAL_URL` | Base URL of the backend internal API (`http://api:3001`) |
| `N8N_WEBHOOK_SECRET` | Verifying the HMAC signature on every event the backend sends |
| `N8N_INTERNAL_API_KEY` | `Authorization: Bearer ...` header when calling the backend |
| `GEMINI_API_KEY` | Google Gemini key (from Google AI Studio). `import.sh` copies it into the n8n credential **Google Gemini (from .env)**, which the Gemini node uses. Empty = Gemini calls fail and the keywords answer. |
| `GEMINI_MODEL` | Gemini model, default `gemini-3.5-flash-lite` |
| `GEMINI_BASE_URL` | Only for tests (a fake Gemini): becomes the credential's host. Leave empty. |

The free Gemini plan is for development only: Google may use what is sent to
improve its products. Customer names and phone numbers are never sent; the
message text, the recent messages and the business's FAQs, rules, description and hours are. Use a paid plan before real
customers use the bot. Free limits are per Google project (shared by every
business on this server) and reset at midnight Pacific time; AI Studio shows them.

Quick check from inside n8n: an **HTTP Request** node with `GET {{ $env.BACKEND_INTERNAL_URL }}/internal/v1/health` should return `{"status":"ok"}`.

## The workflows

Everything happens in n8n and is visible in the editor. **15 Decide** sends the
message and the number's settings to n8n's own AI nodes: a **Basic LLM Chain**
with the **Google Gemini Chat Model** and a **Structured Output Parser**. Gemini
works out what the customer wants and **writes the reply itself**, using only the
FAQs, keyword rules, business description and hours it was given. The Code nodes
around it (Prepare, Decide, Run actions) hold the fixed checks and the plan; you
can edit them in the editor, then export (see below). `cd n8n && npm test` runs
the unit tests straight against the code inside the workflow JSON.

| File | What it does |
|---|---|
| `workflows/00-incoming-message-handler.json` | Webhook `POST /webhook/wa-incoming`. Checks the signature and timestamp (401 if wrong, so the backend retries), answers 200, then runs **15 Decide** → **80 Act**, reports what it understood (`POST /internal/v1/ai/analysis`) and acks the event with what was sent, joined with `_`: `welcome_faq`, `keyword_away`, `handoff`, `language`, `test`, `ignored`... |
| `workflows/15-decide.json` | **1. Prepare** (Code, no AI): automation paused, blocked customer, a person handles the chat → stop. `#ping` → "pong ✅". The welcome step and the numbered language list, a language choice ("2", "français"), closed numbers that don't answer while closed. Otherwise it builds the prompt: the number's FAQs (all languages), keyword rules, business description and instructions, opening hours/away state, languages and the last messages. No customer name or phone. **2. Gemini: understand and reply** (Basic LLM Chain + Google Gemini Chat Model + Structured Output Parser): language, intent, the reply text, the rule/FAQ it is based on, how sure it is, wants a person, mood, urgent, details. **3. Decide** (Code): a keyword rule's own text is sent word for word, a "hand over" rule or a customer asking for a person → handoff; otherwise Gemini's reply when it is sure enough, else a handoff (if *hand over when unsure* is on) or nothing. Welcome before, away message after. If Gemini fails (error output: no key, 5xx, invalid answer, 429), the **keyword fallback** answers; a 429 pauses Gemini for a minute, or until the daily reset. |
| `workflows/16-test-a-message.json` | Webhook `POST /webhook/ai-test`, for the dashboard's **Test a message**. Runs 15 in dry run and answers what it understood and what it would send. Nothing is sent or saved. |
| `workflows/80-act.json` | Runs the plan through the backend, in order: `POST /internal/v1/messages/send` (with `automation_source` `ai`/`keyword`/`faq`/..., the rule/FAQ id as `automation_ref`, `Idempotency-Key: <event_id>:<step>`), `/conversation/handoff`, `/language-menu`, `/orders/*`, `/menu/show`. Retries on 5xx/429, stops quietly on 409 (a person took over, welcome or away already sent), reports other failures to `/automation/errors`. |
| `workflows/90-automation-error-handler.json` | n8n's error workflow for the others: reports the failed workflow and node to the backend logs. |

The backend still checks what n8n asks for, on the data: one welcome per
customer, one away message per interval, 409 while a person handles the chat,
and a rule or FAQ id must belong to the number (422 otherwise).

They contain no secrets: they read the variables above from n8n's environment.

## Import and export

```bash
./n8n/scripts/import.sh   # makes the Gemini credential from .env, imports the 5 workflows and publishes them (safe to run again)
./n8n/scripts/export.sh   # after editing a workflow in n8n: writes the 5 workflows back to n8n/workflows/
```

Importing switches the workflows off and publishes them again, so the bot pauses
for about a minute; messages that arrive meanwhile are retried. The script ends
with "Done" only when n8n really answers on both webhooks. If it ends with
"FAILED", read the lines with `!!`.

**The api logs say `HTTP 404 ... not published`?** Workflow 00 is off in n8n:
run `./n8n/scripts/import.sh`. "There is a conflict with one of the webhooks"
means another copy of a workflow (for example one imported by hand in the
editor) uses the same webhook: unpublish or delete that copy, then run it again.

There is no build step: the JSON in `n8n/workflows/` is the source of truth.
After changing a workflow in the editor, press *Publish* (n8n 3's word for
activating) so the webhook uses the new version, then run `export.sh`, `npm test`
and commit.

After changing `GEMINI_API_KEY` in `.env`: `docker compose up -d n8n`, then
`./n8n/scripts/import.sh` again (it updates the credential). Run it as your own
user, not with `sudo`.

**Never commit credentials.** `export.sh` exports workflows only; the key lives in n8n's encrypted credential store and in `.env`.

## Quick test

With the stack running and the workflows imported, send `#ping` to the business number from another phone (or use "Simulate an incoming message" with `WA_PROVIDER=fake`). "pong ✅" comes back within a few seconds, and **Automation status** shows it as handed over.

To try the AI without a phone: **AI assistant → Test a message** in the dashboard.
