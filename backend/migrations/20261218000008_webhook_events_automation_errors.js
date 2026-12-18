// M7: the n8n bridge.
//
// webhook_events    → every event for n8n (an "outbox"): written in the same
//                     transaction as the message, then delivered and retried
// automation_errors → failures reported by n8n or by the delivery worker,
//                     shown on the Automation status page

export async function up(knex) {
  await knex.schema.createTable('webhook_events', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()')); // sent to n8n as event_id
    t.uuid('business_id').notNullable().references('id').inTable('businesses').onDelete('CASCADE');
    t.text('event_type').notNullable(); // message.received (more types later)
    t.text('idempotency_key').notNullable(); // e.g. msg:<messageId>: one event per message
    t.uuid('conversation_id');
    t.uuid('message_id');
    t.jsonb('payload').notNullable(); // the exact body sent (without the short-lived token)
    t.text('target').notNullable().defaultTo('n8n.incoming'); // logical name, resolved to a URL when sending
    t.text('status').notNullable().defaultTo('pending');
    t.integer('attempts').notNullable().defaultTo(0);
    t.timestamp('next_attempt_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.integer('last_response_code');
    t.text('last_error');
    t.timestamp('delivered_at', { useTz: true });
    t.timestamp('processed_at', { useTz: true }); // n8n's ack
    t.text('result'); // which branch handled it, from the ack (test, welcome, faq...)
    t.text('skip_reason'); // why it wasn't sent (automation_off, customer_blocked...)
    t.timestamps(true, true);
    t.unique(['business_id', 'id']);
    t.unique(['business_id', 'idempotency_key']);
    t.foreign(['business_id', 'conversation_id']).references(['business_id', 'id']).inTable('conversations').onDelete('CASCADE');
    t.foreign(['business_id', 'message_id']).references(['business_id', 'id']).inTable('messages').onDelete('CASCADE');
  });
  await knex.raw(`ALTER TABLE webhook_events ADD CONSTRAINT webhook_events_status_check
    CHECK (status IN ('pending', 'delivered', 'failed', 'dead', 'skipped'))`);
  await knex.raw(`CREATE INDEX webhook_events_due_idx ON webhook_events (next_attempt_at) WHERE status IN ('pending', 'failed')`);
  await knex.raw('CREATE INDEX webhook_events_business_idx ON webhook_events (business_id, created_at DESC)');
  await knex.raw('CREATE TRIGGER webhook_events_updated_at BEFORE UPDATE ON webhook_events FOR EACH ROW EXECUTE FUNCTION set_updated_at()');

  // Automatic replies point back at the event that caused them.
  await knex.raw(`ALTER TABLE messages ADD CONSTRAINT messages_webhook_event_fk
    FOREIGN KEY (business_id, webhook_event_id) REFERENCES webhook_events (business_id, id) ON DELETE SET NULL (webhook_event_id)`);

  await knex.schema.createTable('automation_errors', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('business_id').notNullable().references('id').inTable('businesses').onDelete('CASCADE');
    t.uuid('webhook_event_id');
    t.uuid('conversation_id');
    t.text('source').notNullable(); // n8n | api | gateway
    t.text('workflow_name');
    t.text('workflow_execution_id');
    t.text('node_name');
    t.text('error_code').notNullable();
    t.text('message').notNullable();
    t.jsonb('details');
    t.text('severity').notNullable().defaultTo('error');
    t.boolean('fallback_sent').notNullable().defaultTo(false);
    t.timestamp('resolved_at', { useTz: true });
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });
  // "SET NULL (column)" clears only the reference, never business_id (PostgreSQL 15+).
  await knex.raw(`ALTER TABLE automation_errors ADD CONSTRAINT automation_errors_event_fk
    FOREIGN KEY (business_id, webhook_event_id) REFERENCES webhook_events (business_id, id) ON DELETE SET NULL (webhook_event_id)`);
  await knex.raw(`ALTER TABLE automation_errors ADD CONSTRAINT automation_errors_conversation_fk
    FOREIGN KEY (business_id, conversation_id) REFERENCES conversations (business_id, id) ON DELETE SET NULL (conversation_id)`);
  await knex.raw(`ALTER TABLE automation_errors ADD CONSTRAINT automation_errors_source_check CHECK (source IN ('n8n', 'api', 'gateway'))`);
  await knex.raw(`ALTER TABLE automation_errors ADD CONSTRAINT automation_errors_severity_check CHECK (severity IN ('warning', 'error'))`);
  await knex.raw('CREATE INDEX automation_errors_business_idx ON automation_errors (business_id, resolved_at, created_at DESC)');
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('automation_errors');
  await knex.raw('ALTER TABLE messages DROP CONSTRAINT IF EXISTS messages_webhook_event_fk');
  await knex.schema.dropTableIfExists('webhook_events');
}
