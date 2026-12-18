// audit_logs: append-only record of security-relevant actions
// (logins, settings changes, later WhatsApp connect/logout, handoffs...).

export async function up(knex) {
  await knex.schema.createTable('audit_logs', (t) => {
    t.bigIncrements('id').primary();
    // No foreign keys on purpose: the audit trail must outlive deleted users and
    // businesses, and keep their original IDs.
    t.uuid('business_id');
    t.text('actor_type').notNullable(); // user | n8n | system
    t.uuid('actor_user_id');
    t.text('action').notNullable(); // e.g. auth.login, business.update
    t.text('target_type');
    t.text('target_id');
    t.specificType('ip', 'inet');
    t.text('user_agent');
    t.jsonb('changes'); // before/after values, secrets removed
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.index(['business_id', 'created_at']);
    t.index(['actor_user_id', 'created_at']);
  });
  await knex.raw(`ALTER TABLE audit_logs ADD CONSTRAINT audit_logs_actor_type_check
    CHECK (actor_type IN ('user', 'n8n', 'system'))`);

  // Append-only: block UPDATE and DELETE at the database level, so even a bug
  // in the application can't rewrite history.
  await knex.raw(`
    CREATE OR REPLACE FUNCTION audit_logs_block_changes() RETURNS trigger AS $$
    BEGIN
      RAISE EXCEPTION 'audit_logs is append-only';
    END;
    $$ LANGUAGE plpgsql;
  `);
  await knex.raw(`CREATE TRIGGER audit_logs_append_only BEFORE UPDATE OR DELETE ON audit_logs
    FOR EACH ROW EXECUTE FUNCTION audit_logs_block_changes()`);
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('audit_logs');
  await knex.raw('DROP FUNCTION IF EXISTS audit_logs_block_changes()');
}
