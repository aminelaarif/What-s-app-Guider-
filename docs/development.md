# Development

## Project layout

```
backend/
  src/api.js, gateway.js     the two entry points
  src/modules/<feature>/     routes, service, repository of each feature
  src/providers/             WhatsApp: baileys, wwebjs, fake, SessionManager
  src/lib, middleware, jobs  shared code, checks on requests, scheduled work
  prisma/                    schema.prisma and the migrations
  tests/unit, integration
frontend/
  src/pages/<page>/          one folder per page
  src/features/<feature>/    data hooks (TanStack Query)
  src/components/            shared parts and layout
  src/i18n/locales/          en, fr, ar, ar-TN
n8n/
  workflows/                 the five workflows: the source of truth
  tests/                     tests of the code inside the workflows
  scripts/                   import.sh, export.sh
docs/
```

Inside a backend module, **routes** check the request with zod, the **service** holds the rules, and the **repository** holds the queries. Repository functions take `businessId` first, so no query forgets it.

## Day to day

Start with `docker compose up -d --build`. Set `WA_PROVIDER=fake` in `.env` to work [without a phone](getting-started.md#test-mode-without-a-phone).

| You changed | Then |
|---|---|
| `frontend/src` | Nothing, the page reloads by itself |
| `backend/src`, used by the API | Nothing, the API restarts by itself |
| `backend/src`, used by the gateway | `docker compose restart wa-gateway` |
| `package.json`, a `Dockerfile` | `docker compose up -d --build` |
| `prisma/schema.prisma` | Add a migration, see below |
| A workflow file | `./n8n/scripts/import.sh` |
| `.env` | `docker compose up -d` |

## Tests

```bash
docker compose exec api npm test         # backend: 281 tests, a few minutes
docker compose exec api npm run test:unit
cd n8n && npm test                       # workflows: 70 tests, needs Node 22
docker compose exec frontend npm run build -- --outDir /tmp/dist   # does the dashboard build?
```

Backend tests use their own database (`wa_platform_test`) and a separate Redis database, so your data is safe. They need the random secrets from [Getting started](getting-started.md#2-install), not the `change-me` values.

One file: `docker compose exec api node --import ./tests/helpers/env.js --test tests/integration/orders.test.js`

Before a pull request, also try the whole path on fresh images: in test mode, simulate a customer message on **two** numbers and check the answers in Conversations.

## Change the database

1. Edit `backend/prisma/schema.prisma`.
2. Add a folder `backend/prisma/migrations/<YYYYMMDDHHMMSS>_<name>/` with a `migration.sql`. Follow the existing ones: several rules (checks, partial indexes) are written in SQL by hand.
3. Run `docker compose restart api wa-gateway`. The API applies the migration, and both rebuild their Prisma client.

Never edit a migration that was already released. Add a new one.

## Change a workflow

1. Edit it in n8n at http://localhost:5678 and press **Publish**.
2. `./n8n/scripts/export.sh`
3. `cd n8n && npm test`, then look at `git diff n8n/workflows` and commit.

Some functions exist in more than one Code node, for example in *Prepare* and *Decide*. Change every copy. Credentials are never exported.

## Add a language text

Add the key to all four files in `frontend/src/i18n/locales/`. Use Tailwind's logical classes (`ms-`, `pe-`, `start-`) instead of left and right, so Arabic mirrors correctly. The bot's built-in messages are in `backend/src/modules/automation/botTexts.js`.

## Rules to keep

- **Every feature works per WhatsApp number**, with shared settings for all numbers.
- **Message analysis stays in n8n.** The API stores, checks and sends.
- **Nothing personal goes to Gemini**: hide known names and phone numbers in any text you add to the prompt.
- **The dashboard is also opened by network address**, not only `localhost`. Some browser features, such as `crypto.randomUUID`, don't exist there. Use `src/lib/newId.js`.

## Release a version

1. Set the version in `backend`, `frontend` and `n8n`: `npm version 1.1.0 --no-git-tag-version` in each folder.
2. Add the version to [`CHANGELOG.md`](../CHANGELOG.md), and update the number in `README.md` and `docs/`.
3. Merge into `main`, then create a GitHub release with the tag `v1.1.0` on `main`.
