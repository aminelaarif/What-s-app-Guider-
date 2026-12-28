# Getting started

By the end of this page, Guider runs on your computer, a WhatsApp number is connected, and the bot answers a message.

## 1. What you need

- **Docker** with Compose v2: Docker Desktop on Windows and macOS, or Docker Engine on Linux. Check with `docker compose version`.
- **Git**.
- **A terminal** that understands Linux commands. On Windows, use Git Bash or WSL.
- **A phone with WhatsApp** for the business number, and a second phone to write to it. No phone at hand? Use [test mode](#test-mode-without-a-phone).

On Linux, if Docker only works with `sudo`, add yourself to its group with `sudo usermod -aG docker $USER`, then log out and in again. Run the project's scripts as your own user, not with `sudo`.

## 2. Install

```bash
git clone https://github.com/aminelaarif/what-s-app-guider-.git
cd what-s-app-guider-
cp .env.example .env
```

`.env` holds your settings and secrets. Fill the secrets with random values. Do this **once, before the first start**: changing the database password later has no effect on an existing database.

```bash
for k in N8N_WEBHOOK_SECRET N8N_INTERNAL_API_KEY CONTEXT_TOKEN_SECRET N8N_ENCRYPTION_KEY; do
  sed -i.bak "s|^$k=.*|$k=$(openssl rand -hex 32)|" .env; done
for k in POSTGRES_PASSWORD REDIS_PASSWORD; do
  sed -i.bak "s|^$k=.*|$k=$(openssl rand -hex 16)|" .env; done
rm -f .env.bak
```

Never share `.env` or commit it to Git.

## 3. Start

```bash
docker compose up -d --build
docker compose ps
```

The first start downloads and builds everything, so it takes a while. When it's ready, `docker compose ps` lists six services: `postgres`, `redis`, `n8n`, `api`, `wa-gateway` and `frontend`. All except `frontend`, which has no health check, should say *healthy*. The database tables are created automatically.

## 4. Load the bot's workflows

```bash
./n8n/scripts/import.sh
```

This puts the five workflows into n8n and publishes them. **Without this step, messages arrive but the bot never answers.** You can run it again at any time.

| Address | What it is |
|---|---|
| http://localhost:5173 | The dashboard |
| http://localhost:5173/status | System status |
| http://localhost:5678 | The n8n editor. It asks you to create an owner account the first time |
| http://localhost:3000/health | The API's health check |

## 5. Create your account

Open http://localhost:5173 and choose **Create an account**. You become the *owner* of your business. In **Settings**, check the timezone and the languages you reply in.

## 6. Connect WhatsApp

![The QR code on the WhatsApp connections page](images/connections-qr.png)

1. Open **WhatsApp connections** and add a number. Give it a name your team will recognise, such as *Shop*.
2. On the business phone, open WhatsApp → **Linked devices** → **Link a device**.
3. Scan the QR code. The number becomes **Connected**.

Now send `#ping` to that number from another phone. The bot answers **pong ✅**, which proves the whole chain works.

> Use a number dedicated to the business. The connection works like WhatsApp Web and is not the official WhatsApp Business API, so WhatsApp can restrict a number that sends unwanted messages.

## 7. Turn on the AI

1. Create a key in [Google AI Studio](https://aistudio.google.com/apikey).
2. Put it in `.env`: `GEMINI_API_KEY=your-key`.
3. Give it to n8n:

```bash
docker compose up -d n8n
./n8n/scripts/import.sh
```

Without a key everything still works, but only your keywords choose the answers. The free Gemini plan is for testing: Google may use what is sent. Switch to a paid plan before real customers write.

## 8. Teach the bot

1. **AI assistant**: describe your business in a few true sentences.
2. **FAQs**: add the questions you answer every day, such as prices, address and opening hours.
3. **Welcome messages**: write the first message a new customer gets.
4. On **Automated replies**, use **Test a message** to see what the bot would answer. Nothing is sent.

Then write to your number from another phone. The [user guide](user-guide.md) explains every page.

## Test mode, without a phone

Set `WA_PROVIDER=fake` in `.env` and run `docker compose up -d`. On **WhatsApp connections**, *Simulate a scan* connects a pretend number, and *Simulate an incoming message* writes to it as a customer. Set it back to `baileys` for real WhatsApp. Never use test mode with real customers.

## Stop and start

```bash
docker compose stop      # stop, keep everything
docker compose up -d     # start again: numbers reconnect by themselves
```

`docker compose down` also keeps your data. **`docker compose down -v` deletes it all**: the database, the WhatsApp logins and the n8n account.

Something doesn't work? See [Troubleshooting](operations.md#troubleshooting).
