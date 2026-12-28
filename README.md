# Guider: WhatsApp automation for service businesses

**Version 1.0.0** · [What's in it](CHANGELOG.md) · [Full documentation](docs/README.md)

Guider answers a business's WhatsApp customers, in their own language, and passes the chat to a person when one is needed. The business connects its WhatsApp numbers by QR code and manages everything from a web dashboard. It is made for padel clubs, restaurants, gyms, salons, hotels, agencies and similar businesses.

![The Conversations page: a customer walks through the chat menu](docs/images/conversations-menu.png)

## What it does

| | |
|---|---|
| **Several WhatsApp numbers** | Each number has its own customers and chats, and can have its own settings or share them with the others |
| **AI answers** | Google Gemini reads each message and answers from your FAQs, rules, description and opening hours. Without AI, keywords answer |
| **Four languages** | English, French, Arabic and Tunisian (also in Latin letters: "9adeh soum?"), for customers and in the dashboard |
| **Welcome, FAQs, keyword rules, chat menus** | Written once per language, with a "Test a message" box to try them |
| **Orders** | The bot collects the order, your team confirms or rejects it, the customer is told |
| **Opening hours and away messages** | Lunch breaks, holidays, evenings past midnight, and an "I'm away" switch |
| **Team inbox** | Live conversations, takeover from the bot, assignments, and owner, admin and agent roles |
| **Spam protection** | A customer who floods the bot is paused, and no message is lost |

## Quick start

You need [Docker](https://docs.docker.com/get-docker/) with Compose v2, and Git.

```bash
git clone https://github.com/aminelaarif/what-s-app-guider-.git
cd what-s-app-guider-
cp .env.example .env

# Fill the secrets with random values (once, before the first start)
for k in N8N_WEBHOOK_SECRET N8N_INTERNAL_API_KEY CONTEXT_TOKEN_SECRET N8N_ENCRYPTION_KEY; do
  sed -i.bak "s|^$k=.*|$k=$(openssl rand -hex 32)|" .env; done
for k in POSTGRES_PASSWORD REDIS_PASSWORD; do
  sed -i.bak "s|^$k=.*|$k=$(openssl rand -hex 16)|" .env; done
rm -f .env.bak

docker compose up -d --build     # start everything
./n8n/scripts/import.sh          # load the bot's workflows into n8n
```

Open **http://localhost:5173**, create your account, then connect a number on **WhatsApp connections**. For AI answers, put a `GEMINI_API_KEY` in `.env`. Every step is explained in [Getting started](docs/getting-started.md).

## Documentation

| Read this | To |
|---|---|
| [Getting started](docs/getting-started.md) | Install it, connect a number and get a first automatic answer |
| [User guide](docs/user-guide.md) | Use every page of the dashboard, with screenshots |
| [Configuration](docs/configuration.md) | Look up a setting of the `.env` file |
| [Operations](docs/operations.md) | Update, back up, restore, read logs and fix problems |
| [How it works](docs/how-it-works.md) | Understand the parts and the path of a message |
| [Development](docs/development.md) | Change the code, the database or the n8n workflows, and run the tests |
| [API reference](docs/api-reference.md) | Look up an endpoint |

The design documents and the notes of each milestone are listed in the [documentation index](docs/README.md).

## How it fits together

```
Customer ◀─▶ WhatsApp ◀─▶ wa-gateway ◀─▶ Redis ◀─▶ API ◀─▶ n8n ◀─▶ Google Gemini
                                                    │
                                    PostgreSQL ◀────┤
                                    Dashboard  ◀────┘
```

React, Vite and Tailwind CSS · Node.js and Express · PostgreSQL with Prisma · Redis with BullMQ · Baileys · n8n · Docker Compose.

## Before real customers use it

- **The WhatsApp connection is unofficial.** Guider connects as a linked device, like WhatsApp Web, not through the WhatsApp Business Platform. WhatsApp can restrict or ban a number. Use a dedicated number, and only answer people who wrote first.
- **The free Gemini plan is for testing.** Google may use what is sent to improve its products. Use a paid plan for real customers.
- **Version 1 is set up for one machine you control.** It has no ready-made internet deployment (HTTPS, production images) yet. See [Known limits](CHANGELOG.md#known-limits).
