// WhatsApp tables (see docs/02-database-schema.md).
//
// whatsapp_accounts          → a WhatsApp number connected to a business (what the user configured)
// whatsapp_sessions          → live state of that number's connection (what is actually happening)
// whatsapp_connection_events → append-only history of connection changes
//
// The session FILES (the actual WhatsApp login) are not in the database. They
// live on the gateway's private wa_auth volume; whatsapp_sessions only records
// where they are and what state they're in.

const STATUSES = [
  'DISCONNECTED', 'INITIALIZING', 'QR_PENDING', 'QR_EXPIRED', 'AUTHENTICATING',
  'CONNECTED', 'RECONNECTING', 'AUTH_FAILED', 'LOGGED_OUT', 'FAILED',
];

export async function up(knex) {
  await knex.schema.createTable('whatsapp_accounts', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('business_id').notNullable().references('id').inTable('businesses').onDelete('CASCADE');
    t.text('label').notNullable().defaultTo('Main number');
    t.text('provider').notNullable().defaultTo('wwebjs'); // wwebjs | cloud_api (later)
    t.text('wa_id'); // e.g. 21612345678@c.us, known after the first successful connection
    t.text('phone_number'); // E.164, e.g. +21612345678
    t.text('display_name'); // WhatsApp profile name of the business phone
    t.text('desired_state').notNullable().defaultTo('disconnected'); // what the user asked for
    t.jsonb('provider_config').notNullable().defaultTo('{}');
    t.timestamp('deleted_at', { useTz: true });
    t.timestamps(true, true);
    t.unique(['business_id', 'id']);
    t.index(['business_id']);
  });
  await knex.raw(`ALTER TABLE whatsapp_accounts ADD CONSTRAINT whatsapp_accounts_provider_check CHECK (provider IN ('wwebjs', 'cloud_api'))`);
  await knex.raw(`ALTER TABLE whatsapp_accounts ADD CONSTRAINT whatsapp_accounts_desired_state_check CHECK (desired_state IN ('connected', 'disconnected'))`);
  // One phone number can be connected to only one business at a time.
  await knex.raw(`CREATE UNIQUE INDEX whatsapp_accounts_wa_id_unique ON whatsapp_accounts (wa_id)
    WHERE deleted_at IS NULL AND wa_id IS NOT NULL`);
  await knex.raw('CREATE TRIGGER whatsapp_accounts_updated_at BEFORE UPDATE ON whatsapp_accounts FOR EACH ROW EXECUTE FUNCTION set_updated_at()');

  await knex.schema.createTable('whatsapp_sessions', (t) => {
    t.uuid('whatsapp_account_id').primary();
    t.uuid('business_id').notNullable();
    t.text('status').notNullable().defaultTo('DISCONNECTED');
    t.text('worker_id');
    t.text('auth_strategy').notNullable().defaultTo('local');
    t.text('auth_storage_ref'); // e.g. local:session-<uuid> (a reference, never the files)
    t.timestamp('last_qr_at', { useTz: true });
    t.timestamp('last_authenticated_at', { useTz: true });
    t.timestamp('last_connected_at', { useTz: true });
    t.timestamp('last_disconnected_at', { useTz: true });
    t.timestamp('last_seen_at', { useTz: true });
    t.text('last_error_code');
    t.text('last_error_message');
    t.integer('reconnect_attempts').notNullable().defaultTo(0);
    t.text('wwebjs_version');
    t.text('wa_web_version');
    t.timestamps(true, true);
    // Composite key keeps the session inside the same business as its account.
    t.foreign(['business_id', 'whatsapp_account_id']).references(['business_id', 'id']).inTable('whatsapp_accounts').onDelete('CASCADE');
    t.index(['business_id']);
    t.index(['status']);
  });
  await knex.raw(`ALTER TABLE whatsapp_sessions ADD CONSTRAINT whatsapp_sessions_status_check
    CHECK (status IN (${STATUSES.map((s) => `'${s}'`).join(', ')}))`);
  await knex.raw('CREATE TRIGGER whatsapp_sessions_updated_at BEFORE UPDATE ON whatsapp_sessions FOR EACH ROW EXECUTE FUNCTION set_updated_at()');

  await knex.schema.createTable('whatsapp_connection_events', (t) => {
    t.bigIncrements('id').primary();
    t.uuid('business_id').notNullable();
    t.uuid('whatsapp_account_id').notNullable();
    t.text('event').notNullable(); // status_change, qr, logout, ...
    t.text('from_status');
    t.text('to_status');
    t.text('reason');
    t.jsonb('meta');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.foreign(['business_id', 'whatsapp_account_id']).references(['business_id', 'id']).inTable('whatsapp_accounts').onDelete('CASCADE');
    t.index(['business_id', 'whatsapp_account_id', 'created_at']);
  });
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('whatsapp_connection_events');
  await knex.schema.dropTableIfExists('whatsapp_sessions');
  await knex.schema.dropTableIfExists('whatsapp_accounts');
}
