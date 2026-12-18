// PostgreSQL extensions used by the schema.
//   pgcrypto → gen_random_uuid() for UUID primary keys
//   citext   → case-insensitive text, so "Amine@x.com" and "amine@x.com" are the same email

export async function up(knex) {
  await knex.raw('CREATE EXTENSION IF NOT EXISTS pgcrypto');
  await knex.raw('CREATE EXTENSION IF NOT EXISTS citext');

  // Shared trigger function: keeps updated_at current on every UPDATE.
  await knex.raw(`
    CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger AS $$
    BEGIN
      NEW.updated_at = now();
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql;
  `);
}

export async function down(knex) {
  await knex.raw('DROP FUNCTION IF EXISTS set_updated_at()');
  // Extensions are left in place: other databases objects may depend on them.
}
