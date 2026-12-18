// Customers, conversations and messages (see docs/02-database-schema.md §6.3).
//
// customers      → people who write to a business, one row per WhatsApp id per business
// conversations  → one open thread between a customer and a business number
// messages       → every message in and out, stored once
//
// Every table carries business_id, and children point at their parent through
// (business_id, parent_id): a message can never belong to another business's
// conversation, even if application code has a bug.

const MESSAGE_TYPES = ['text', 'image', 'audio', 'video', 'document', 'sticker', 'location', 'contact', 'poll', 'unsupported'];
const MESSAGE_STATUSES = ['queued', 'sending', 'sent', 'delivered', 'read', 'played', 'failed', 'received'];
const SENDER_TYPES = ['customer', 'automation', 'agent', 'phone', 'system'];
const list = (values) => values.map((v) => `'${v}'`).join(', ');

export async function up(knex) {
  // Fuzzy search on names and phone numbers (used by the inbox search in M6).
  await knex.raw('CREATE EXTENSION IF NOT EXISTS pg_trgm');

  await knex.schema.createTable('customers', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('business_id').notNullable().references('id').inTable('businesses').onDelete('CASCADE');
    t.text('wa_id').notNullable(); // 21698765432@c.us (or a private @lid id when WhatsApp hides the number)
    t.text('phone_number'); // E.164, null when WhatsApp didn't reveal it
    t.text('profile_name'); // the customer's own WhatsApp name (can change)
    t.text('display_name'); // name set by staff, wins over profile_name
    t.text('language');
    t.specificType('tags', 'text[]').notNullable().defaultTo('{}');
    t.text('notes').notNullable().defaultTo('');
    t.timestamp('first_contact_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('last_contact_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('welcomed_at', { useTz: true });
    t.boolean('is_blocked').notNullable().defaultTo(false);
    t.timestamps(true, true);
    t.unique(['business_id', 'wa_id']);
    t.unique(['business_id', 'id']);
  });
  await knex.raw('CREATE INDEX customers_last_contact_idx ON customers (business_id, last_contact_at DESC)');
  await knex.raw(`CREATE INDEX customers_search_trgm_idx ON customers USING gin (
    (coalesce(display_name, '') || ' ' || coalesce(profile_name, '') || ' ' || coalesce(phone_number, '')) gin_trgm_ops)`);
  await knex.raw('CREATE TRIGGER customers_updated_at BEFORE UPDATE ON customers FOR EACH ROW EXECUTE FUNCTION set_updated_at()');

  await knex.schema.createTable('conversations', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('business_id').notNullable().references('id').inTable('businesses').onDelete('CASCADE');
    t.uuid('customer_id').notNullable();
    t.uuid('whatsapp_account_id').notNullable();
    t.text('status').notNullable().defaultTo('open'); // open | pending | resolved
    t.text('handling_mode').notNullable().defaultTo('bot'); // bot | human (the handoff switch, M11)
    t.uuid('assigned_member_id');
    t.timestamp('handoff_at', { useTz: true });
    t.text('handoff_reason');
    t.timestamp('bot_resume_at', { useTz: true });
    t.jsonb('automation_state').notNullable().defaultTo('{}');
    t.timestamp('last_message_at', { useTz: true });
    t.text('last_message_preview');
    t.timestamp('last_inbound_at', { useTz: true });
    t.integer('unread_count').notNullable().defaultTo(0);
    t.timestamp('last_away_sent_at', { useTz: true });
    t.timestamp('resolved_at', { useTz: true });
    t.timestamps(true, true);
    t.unique(['business_id', 'id']);
    t.foreign(['business_id', 'customer_id']).references(['business_id', 'id']).inTable('customers').onDelete('CASCADE');
    t.foreign(['business_id', 'whatsapp_account_id']).references(['business_id', 'id']).inTable('whatsapp_accounts').onDelete('CASCADE');
    t.foreign(['business_id', 'assigned_member_id']).references(['business_id', 'id']).inTable('business_members');
  });
  await knex.raw(`ALTER TABLE conversations ADD CONSTRAINT conversations_status_check CHECK (status IN ('open', 'pending', 'resolved'))`);
  await knex.raw(`ALTER TABLE conversations ADD CONSTRAINT conversations_handling_mode_check CHECK (handling_mode IN ('bot', 'human'))`);
  await knex.raw('ALTER TABLE conversations ADD CONSTRAINT conversations_unread_check CHECK (unread_count >= 0)');
  // At most one active conversation per customer per WhatsApp number. A message
  // after "resolved" opens a new one, which keeps a clean history per issue.
  await knex.raw(`CREATE UNIQUE INDEX conversations_one_active_idx ON conversations (whatsapp_account_id, customer_id)
    WHERE status <> 'resolved'`);
  await knex.raw('CREATE INDEX conversations_inbox_idx ON conversations (business_id, status, last_message_at DESC)');
  await knex.raw('CREATE INDEX conversations_assignee_idx ON conversations (business_id, assigned_member_id, status)');
  await knex.raw('CREATE INDEX conversations_unread_idx ON conversations (business_id, unread_count) WHERE unread_count > 0');
  await knex.raw('CREATE TRIGGER conversations_updated_at BEFORE UPDATE ON conversations FOR EACH ROW EXECUTE FUNCTION set_updated_at()');

  await knex.schema.createTable('messages', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('business_id').notNullable().references('id').inTable('businesses').onDelete('CASCADE');
    t.uuid('conversation_id').notNullable();
    t.uuid('whatsapp_account_id').notNullable();
    t.text('direction').notNullable(); // inbound | outbound
    t.text('sender_type').notNullable();
    t.uuid('sender_member_id');
    t.text('automation_source'); // welcome, faq, keyword, menu, away... (from M8)
    t.text('type').notNullable();
    t.text('body');
    t.jsonb('media'); // { mimetype, filename, size } (files are never stored in the database)
    t.text('provider_message_id');
    t.text('quoted_provider_message_id');
    t.text('status').notNullable();
    t.text('error_code');
    t.text('error_message');
    t.text('idempotency_key');
    t.timestamp('provider_timestamp', { useTz: true }).notNullable();
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.uuid('webhook_event_id'); // which n8n event produced this reply (M7)
    t.unique(['business_id', 'id']);
    t.foreign(['business_id', 'conversation_id']).references(['business_id', 'id']).inTable('conversations').onDelete('CASCADE');
    t.foreign(['business_id', 'whatsapp_account_id']).references(['business_id', 'id']).inTable('whatsapp_accounts').onDelete('CASCADE');
    t.foreign(['business_id', 'sender_member_id']).references(['business_id', 'id']).inTable('business_members');
  });
  await knex.raw(`ALTER TABLE messages ADD CONSTRAINT messages_direction_check CHECK (direction IN ('inbound', 'outbound'))`);
  await knex.raw(`ALTER TABLE messages ADD CONSTRAINT messages_sender_type_check CHECK (sender_type IN (${list(SENDER_TYPES)}))`);
  await knex.raw(`ALTER TABLE messages ADD CONSTRAINT messages_type_check CHECK (type IN (${list(MESSAGE_TYPES)}))`);
  await knex.raw(`ALTER TABLE messages ADD CONSTRAINT messages_status_check CHECK (status IN (${list(MESSAGE_STATUSES)}))`);
  // Duplicate protection: WhatsApp (or our own retries) may deliver the same
  // message twice. The second insert does nothing.
  await knex.raw(`CREATE UNIQUE INDEX messages_provider_id_unique ON messages (whatsapp_account_id, provider_message_id)
    WHERE provider_message_id IS NOT NULL`);
  // A retried send request returns the original message instead of sending twice (M6/M7).
  await knex.raw(`CREATE UNIQUE INDEX messages_idempotency_unique ON messages (business_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL`);
  await knex.raw('CREATE INDEX messages_thread_idx ON messages (business_id, conversation_id, provider_timestamp DESC)');
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('messages');
  await knex.schema.dropTableIfExists('conversations');
  await knex.schema.dropTableIfExists('customers');
}
