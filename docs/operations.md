# Operations

Run every command from the project folder.

## Update to a new version

[Back up](#back-up) first, then:

```bash
git pull
docker compose up -d --build
./n8n/scripts/import.sh
```

New database changes are applied when the API starts. Your data and WhatsApp logins stay. `import.sh` **replaces the five workflows in n8n with the ones from the project**. If you edited them in n8n, first save your changes with `./n8n/scripts/export.sh`.

To install one exact version, use its tag: `git checkout v1.0.0`. To return to the latest code: `git checkout main`. Don't go back to an older version with a newer database: restore a backup from that time.

## Daily commands

| I want to | Command |
|---|---|
| See what runs | `docker compose ps` |
| Follow the logs | `docker compose logs -f api wa-gateway n8n` |
| Restart WhatsApp connections | `docker compose restart wa-gateway` |
| Stop, keep all data | `docker compose stop` |
| Start again | `docker compose up -d` |
| Open the database | `docker compose exec postgres sh -c 'psql -U "$POSTGRES_USER" "$POSTGRES_DB"'` |
| Free space from old images | `docker image prune` |

## Where the data is

| Docker volume | Holds | If you lose it |
|---|---|---|
| `wa-platform_pg_data` | Accounts, customers, messages, settings, orders | Everything is gone |
| `wa-platform_wa_auth` | The WhatsApp logins | Each number scans a new QR code |
| `wa-platform_wa_media` | Photos, voice notes and documents | Those files can't be opened |
| `wa-platform_n8n_data` | The n8n account, workflows and credentials | Create the n8n account again and run `import.sh` |
| `wa-platform_redis_data` | Queues and short-lived data | Messages that were waiting to be sent may be lost |

The `.env` file is not in a volume. Back it up too.

## Back up

```bash
mkdir -p backup
cp .env backup/env.txt
docker compose exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB"' > backup/db.dump

docker compose stop wa-gateway n8n
for v in wa_auth wa_media n8n_data; do
  docker run --rm -v wa-platform_$v:/data:ro -v "$PWD/backup":/backup postgres:16-alpine \
    tar czf /backup/$v.tgz -C /data .
done
docker compose up -d
```

WhatsApp and the bot pause for a moment; messages arrive when the gateway is back. Then move the `backup` folder somewhere safe, off this machine and **never into Git**. It contains customer messages, your secrets, and logins that give access to your WhatsApp numbers.

If you use your own `DATABASE_URL`, back that database up with its provider's tools instead.

## Restore

> This replaces the current data with the backup.

Put `backup/env.txt` back as `.env`, then:

```bash
docker compose down -v
docker compose up -d --wait postgres
docker compose exec -T postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists' < backup/db.dump

docker compose create --build
for v in wa_auth wa_media n8n_data; do
  docker run --rm -v wa-platform_$v:/data -v "$PWD/backup":/backup postgres:16-alpine \
    tar xzf /backup/$v.tgz -C /data
done
docker compose up -d
```

An old WhatsApp login may be refused. In that case, scan a new QR code. Never run the same login on two machines at once.

## Use the dashboard from another device at home

Find this computer's address (`hostname -I` on Linux, `ipconfig` on Windows). On another device in the same network, open `http://THAT-ADDRESS:5173`. A firewall may need to allow port 5173.

Add the other person on the **Team** page instead of sharing your password. Traffic isn't encrypted, so do this only on a network you trust, and **don't open these ports to the internet**. The n8n editor and the database can only be reached from the computer itself.

## Putting it on the internet

Version 1 has no ready-made setup for this. It would need at least HTTPS in front, a built dashboard instead of the development server, `NODE_ENV=production`, migrations run with `npm run migrate`, only the web server exposed, automatic backups, and a paid Gemini plan. The plan is milestone M14 in the [roadmap](04-roadmap-risks-migration.md).

## Change the secrets

| Secret | How |
|---|---|
| `N8N_INTERNAL_API_KEY` | Put the old key in `N8N_INTERNAL_API_KEY_PREVIOUS` and the new one in `N8N_INTERNAL_API_KEY`. Run `docker compose up -d`, then empty the previous key and run it again |
| `N8N_WEBHOOK_SECRET`, `CONTEXT_TOKEN_SECRET` | Change it, then `docker compose up -d` |
| `GEMINI_API_KEY` | Change it, then `docker compose up -d n8n` and `./n8n/scripts/import.sh` |
| `N8N_ENCRYPTION_KEY` | Don't change it: n8n could no longer read what it stored |
| `POSTGRES_PASSWORD` | Changing `.env` alone locks the API out: the password must change inside PostgreSQL too |

## What is cleaned up by itself

| Data | Kept for |
|---|---|
| Downloaded media | 90 days (`MEDIA_RETENTION_DAYS`) |
| Connection history | 90 days |
| Delivered events for n8n | 30 days |
| n8n's executions | 7 days |

Messages, customers and orders are kept until you delete them from the database.

## Troubleshooting

Start with **Automation status** in the dashboard and `docker compose logs --tail 100 api wa-gateway`.

### The bot doesn't answer

Check in this order:

1. **Does the message appear in Conversations?** If not, the problem is the WhatsApp connection: see below.
2. **What does the chat say?** *A person is handling this chat*: press *Hand back to the bot*. *Bot paused*: the customer sent too many messages.
3. **Settings → Automatic replies** must be on, and the customer not *Blocked*.
4. **Automation status** must say *Automation engine is running*. If it isn't reachable, run `docker compose up -d n8n`.
5. **Send `#ping`.** If "pong ✅" comes back, the chain works and the bot simply has no answer: open *What the bot understood* in the chat, then add an FAQ. If not, run `./n8n/scripts/import.sh`.

### `HTTP 404` from n8n in the API logs

The workflows aren't published. Run `./n8n/scripts/import.sh`. Importing in n8n's own editor always leaves them switched off.

### "There is a conflict with one of the webhooks"

Another workflow in n8n uses the same address, usually a copy imported by hand. Delete the copy in the editor, then run `import.sh` again.

### Every message is read by "Keywords instead" of the AI

**Automation status** shows the last AI error. Usually the key is missing or wrong, or the free limit is reached. After changing the key, run `docker compose up -d n8n` and `./n8n/scripts/import.sh`.

### A number doesn't connect

| It shows | Do this |
|---|---|
| QR expired | Press *Generate new QR* and scan within a minute or two |
| Unlinked from phone | It was removed from *Linked devices*. Connect and scan again |
| Reconnecting… | Wait. Check this computer's internet connection |
| Error | Press *Connect again*, then read `docker compose logs wa-gateway` |
| Already connected on the platform | The number is in use on this page or in another business. Remove it there first |

### `Invalid environment configuration` in the logs

The lines below it name the setting to fix in `.env`. Then run `docker compose up -d`.

### The API can't log in to the database

`POSTGRES_PASSWORD` was changed after the first start. Put the old password back. If there is nothing to keep, `docker compose down -v` starts again from zero.

### A port is already in use

Another program uses 5173, 3000, 5678 or 5432. A PostgreSQL installed on your computer often holds 5432. Stop that program and start again.

### `docker: permission denied`, or a script can't find `node`

On Linux, add your user to the `docker` group (see [Getting started](getting-started.md#1-what-you-need)) and run the scripts without `sudo`.

### Someone forgot their password

There is no reset by email in this version. While they are still logged in somewhere, they can change it in **Settings** if they know the current one. Otherwise a developer has to replace the password hash in the database.
