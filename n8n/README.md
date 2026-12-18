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

## Version control for workflows

n8n stores workflows in its own database (the `n8n_data` volume). To keep them in git, export them into `workflows/` after changing them:

```bash
# Export every workflow, one file each, into n8n/workflows/
docker compose exec n8n n8n export:workflow --all --separate --output=/home/node/.n8n/export/
docker compose cp n8n:/home/node/.n8n/export/. n8n/workflows/

# Import them into a fresh n8n
docker compose cp n8n/workflows/. n8n:/home/node/.n8n/import/
docker compose exec n8n n8n import:workflow --separate --input=/home/node/.n8n/import/
```

**Never export or commit credentials.** Create credentials once in the n8n UI.

The workflow files arrive from milestone M7 (Incoming Message Handler, Send Message, Automation Error Handler).
