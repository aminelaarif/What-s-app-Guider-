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
| `GEMINI_API_KEY` | Google Gemini key (from Google AI Studio). Empty = the AI is off and the keywords answer. |
| `GEMINI_MODEL` | Gemini model, default `gemini-3.5-flash-lite` |
| `GEMINI_BASE_URL` | Only for tests (a fake Gemini). Leave empty. |

The free Gemini plan is for development only: Google may use what is sent to
improve its products. Customer names and phone numbers are never sent; the
message text and the business's FAQ/rule texts are. Use a paid plan before real
customers use the bot. Free limits are per Google project (shared by every
business on this server) and reset at midnight Pacific time; AI Studio shows them.

Quick check from inside n8n: an **HTTP Request** node with `GET {{ $env.BACKEND_INTERNAL_URL }}/internal/v1/health` should return `{"status":"ok"}`.

## The workflows

The logic inside the Code nodes lives in `n8n/src/*.js` and is unit-tested
(`cd n8n && npm test`). `scripts/build.mjs` pastes it into the workflow JSON.
**Don't edit the Code nodes of 00, 15, 16 or 80 in the editor**: edit `n8n/src/`,
then `node n8n/scripts/build.mjs && ./n8n/scripts/import.sh`.

| File | What it does |
|---|---|
| `workflows/00-incoming-message-handler.json` | Webhook `POST /webhook/wa-incoming`. Checks the signature and timestamp (401 if wrong, so the backend retries), answers 200, then runs **15 Decide** → **80 Act**, reports what it understood (`POST /internal/v1/ai/analysis`) and acks the event with what was sent, joined with `_`: `welcome_faq`, `keyword_away`, `handoff`, `language`, `test`, `ignored`... |
| `workflows/15-decide.json` | **1. Fixed checks** (no AI): automation paused, blocked customer, a person handles the chat → stop. `#ping` → "pong ✅". The welcome step and the numbered language list, a language choice ("2", "français"), closed numbers that don't answer while closed. **2. Gemini**: one call per text message, with the number's FAQs, keyword rules, languages and AI settings; the answer must follow a JSON schema whose languages and ids are only this number's. Gemini only **picks** a rule or FAQ (with how sure it is); it never writes the reply. Timeout 8 s, one retry on a 5xx; on 429 (free limit) it pauses Gemini for a minute, or until the daily reset. Any failure → **the keyword fallback** (the same keyword matching and language guess as before the AI). **3. The plan**: welcome, then the rule/FAQ reply (if sure enough) or a handoff, then the away message. |
| `workflows/16-test-a-message.json` | Webhook `POST /webhook/ai-test`, for the dashboard's **Test a message**. Runs 15 in dry run and answers what it understood and what it would send. Nothing is sent or saved. |
| `workflows/80-act.json` | Runs the plan through the backend, in order: `POST /internal/v1/messages/send` (with `automation_source`, the rule/FAQ id as `automation_ref`, `Idempotency-Key: <event_id>:<step>`), `/conversation/handoff`, `/language-menu`. Retries on 5xx/429, stops quietly on 409 (a person took over, welcome or away already sent), reports other failures to `/automation/errors`. |
| `workflows/90-automation-error-handler.json` | n8n's error workflow for the others: reports the failed workflow and node to the backend logs. |

The backend still checks what n8n asks for, on the data: one welcome per
customer, one away message per interval, 409 while a person handles the chat,
and a rule or FAQ id must belong to the number (422 otherwise).

They contain no secrets: they read the variables above from n8n's environment.

## Import and export

```bash
node n8n/scripts/build.mjs   # after changing n8n/src/: rebuilds the workflow JSON
./n8n/scripts/import.sh      # imports the 5 workflows and publishes them (safe to run again)
./n8n/scripts/export.sh      # only for 90 or new workflows edited in n8n: writes them back to n8n/workflows/
```

n8n 3 calls activating a workflow **publishing** it. After changing a workflow in the editor, press *Publish* so the webhook uses the new version, then export and commit.

**Never export or commit credentials.** These workflows don't need any.

## Quick test

With the stack running and the workflows imported, send `#ping` to the business number from another phone (or use "Simulate an incoming message" with `WA_PROVIDER=fake`). "pong ✅" comes back within a few seconds, and **Automation status** shows it as handed over.

To try the AI without a phone: **AI assistant → Test a message** in the dashboard.
