# Switch from Knex to Prisma (after M7)

**Status:** built. All 149 tests pass unchanged in what they check; the M6 and M7 browser checks pass; an existing database was upgraded in place.

## What changed

- **Prisma 7.10.1** (the current stable release; 8 is still a release candidate) with the `@prisma/adapter-pg` driver adapter.
- **`backend/prisma/schema.prisma`:** every table as a Prisma model. Model and field names are the table and column names (snake_case), so rows from models and from raw SQL look the same, and the serializers didn't change. Generated from the real database (`prisma db pull`); `prisma migrate diff` confirms it matches the migrations exactly.
- **`backend/prisma/migrations/`:**
  - `20261218000000_init`: the whole schema as it was after M7 (the 8 Knex migrations, combined). It keeps what the schema file can't describe: check constraints, partial and trigram indexes, the `updated_at` and append-only triggers, and the `ON DELETE SET NULL (column)` foreign keys.
  - `20261218000001_remove_knex_tables`: drops Knex's bookkeeping tables.
- **`src/lib/db.js`:** exports `prisma`, `transaction(fn)` and `isUniqueViolation(err)`. Repositories keep the same functions and the same `{ trx }` option, so services barely changed.
- **Raw SQL** (through `prisma.$queryRaw` tagged templates, values always sent as parameters) where Prisma's model API can't express the query: ON CONFLICT inserts, `FOR UPDATE` row locks, forward-only status updates, the inbox search, and the outbox worker's claim/retry updates.
- **`src/lib/migrate.js`:** runs `prisma migrate deploy`. A database created by the old Knex migrations already has the schema: the baseline is marked as applied instead of being run. Used at dev start-up, by `npm run migrate`, and by the tests.
- **Docker:** the image installs `openssl` (Prisma's migration engine needs it) and generates the Prisma Client during `npm ci`. `./backend/prisma` is mounted into the API container instead of `./backend/migrations`.
- **Removed:** `knex`, `knexfile.js`, `backend/migrations/`, `npm run migrate:rollback` (Prisma Migrate has no rollback; write a new migration instead).

## Upgrading your machine

```bash
git pull
docker compose up -d --build
```

Your data stays. The API marks the baseline as applied, drops the two Knex tables, and starts. If you run the backend outside Docker, run `npm install` in `backend/` (it generates the Prisma Client).

## Changing the database from now on

1. Edit `backend/prisma/schema.prisma`.
2. Create the migration: `docker compose exec api npx prisma migrate dev --create-only --name what_changed`. **Read the SQL before applying it.** Prisma doesn't know about the check constraints, partial indexes and triggers from the baseline, so remove anything in the generated SQL that would drop or change them.
3. Rebuild so the Prisma Client is regenerated: `docker compose up -d --build api wa-gateway`.
