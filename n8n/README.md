# n8n workflows

n8n is the automation engine. It decides how to answer incoming WhatsApp
messages, and it asks the backend to send the replies. It never talks to
WhatsApp, the session files or PostgreSQL directly.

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
| `N8N_WEBHOOK_SECRET` | Verifying the HMAC signature on every event the backend sends (M7) |
| `N8N_INTERNAL_API_KEY` | `Authorization: Bearer ...` header when calling the backend (M7) |

Quick check from inside n8n: an **HTTP Request** node with `GET {{ $env.BACKEND_INTERNAL_URL }}/internal/v1/health` should return `{"status":"ok"}`.

## The workflows (M7, M8)

| File | What it does |
|---|---|
| `workflows/00-incoming-message-handler.json` | Webhook `POST /webhook/wa-incoming`. Checks the signature and timestamp (answers 401 if wrong, so the backend retries), answers 200, then: guard checks → 10 (language) → 20 (welcome) → a language confirmation, or `#ping` → "pong ✅". Every event is acked with its result (`language_menu`, `welcome`, `language`, `test` or `ignored`). |
| `workflows/10-customer-identification.json` | **(M8)** Picks the reply language: a language the customer asks for ("français") → the one already saved → a guess from the message → the business default. Saves it through `POST /internal/v1/customer/language` (a guess never overwrites a choice). |
| `workflows/20-welcome-message.json` | **(M8)** Follows `flags.welcome_step`: `ask_language` → sends the numbered language list (`POST /internal/v1/language-menu`); `welcome` → gets the welcome text (`GET /internal/v1/welcome?language=`) and sends it through 80 with `automation_source: "welcome"`. The backend lets only one welcome per customer through. |
| `workflows/80-send-message.json` | The only place that sends replies: `POST /internal/v1/messages/send` with the context token and `Idempotency-Key: <event_id>:<step>`. Retries 3 times on 5xx/503/429, stops quietly on 409 (a person took over), reports other failures to `/automation/errors`. |
| `workflows/90-automation-error-handler.json` | n8n's error workflow for 00, 10, 20 and 80: reports the failed workflow and node to the backend logs. |

They contain no secrets: they read `BACKEND_INTERNAL_URL`, `N8N_WEBHOOK_SECRET` and `N8N_INTERNAL_API_KEY` from n8n's environment.

## Import and export

```bash
./n8n/scripts/import.sh   # imports the 5 workflows and publishes them (safe to run again)
./n8n/scripts/export.sh   # after editing in n8n: writes them back to n8n/workflows/
```

n8n 3 calls activating a workflow **publishing** it. After changing a workflow in the editor, press *Publish* so the webhook uses the new version, then export and commit.

**Never export or commit credentials.** These workflows don't need any.

## Quick test

With the stack running and the workflows imported, send `#ping` to the business number from another phone (or use "Simulate an incoming message" with `WA_PROVIDER=fake`). "pong ✅" comes back within a few seconds, and **Automation status** shows it as handed over.
