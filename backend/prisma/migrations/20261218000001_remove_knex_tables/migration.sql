-- Knex's bookkeeping tables are no longer used: Prisma tracks migrations in _prisma_migrations.
DROP TABLE IF EXISTS knex_migrations;
DROP TABLE IF EXISTS knex_migrations_lock;
