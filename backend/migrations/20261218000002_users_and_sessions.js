// users: people who log into the dashboard (global, not tied to one business).
// user_sessions: one row per logged-in browser. The cookie holds a random token;
// we store only its SHA-256 hash, so a leaked database can't be used to log in.

export async function up(knex) {
  await knex.schema.createTable('users', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.specificType('email', 'citext').notNullable().unique();
    t.text('password_hash').notNullable();
    t.text('full_name').notNullable();
    t.text('preferred_language').notNullable().defaultTo('en');
    t.timestamp('email_verified_at', { useTz: true });
    t.timestamp('last_login_at', { useTz: true });
    t.timestamp('disabled_at', { useTz: true });
    t.timestamps(true, true); // created_at, updated_at (timestamptz, default now())
  });
  await knex.raw(`ALTER TABLE users ADD CONSTRAINT users_language_check
    CHECK (preferred_language IN ('ar', 'ar-TN', 'fr', 'en'))`);
  await knex.raw('CREATE TRIGGER users_updated_at BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION set_updated_at()');

  await knex.schema.createTable('user_sessions', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE');
    t.text('token_hash').notNullable().unique();
    // Sent back by the browser in the X-CSRF-Token header on every change request.
    t.text('csrf_token').notNullable();
    t.specificType('ip', 'inet');
    t.text('user_agent');
    t.timestamp('expires_at', { useTz: true }).notNullable();
    t.timestamp('last_used_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('revoked_at', { useTz: true });
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.index(['user_id']);
  });
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('user_sessions');
  await knex.schema.dropTableIfExists('users');
}
