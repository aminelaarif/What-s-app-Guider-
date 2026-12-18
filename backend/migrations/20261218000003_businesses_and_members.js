// businesses: the tenants. Almost every future table carries business_id.
// business_members: which users belong to which business, and with what role.

const LANGUAGES = "('ar', 'ar-TN', 'fr', 'en')";

export async function up(knex) {
  await knex.schema.createTable('businesses', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.text('name').notNullable();
    t.text('slug').notNullable().unique();
    t.text('industry');
    t.text('timezone').notNullable().defaultTo('Africa/Tunis');
    t.text('default_language').notNullable().defaultTo('ar-TN');
    t.specificType('enabled_languages', 'text[]').notNullable().defaultTo(knex.raw("'{ar-TN}'"));
    t.text('phone');
    t.text('email');
    t.text('address');
    t.text('location_url');
    // Global switch: when false, no automated replies are sent for this business.
    t.boolean('automation_enabled').notNullable().defaultTo(true);
    t.text('plan').notNullable().defaultTo('trial');
    t.timestamp('deleted_at', { useTz: true });
    t.timestamps(true, true);
  });
  await knex.raw(`ALTER TABLE businesses ADD CONSTRAINT businesses_default_language_check
    CHECK (default_language IN ${LANGUAGES})`);
  await knex.raw(`ALTER TABLE businesses ADD CONSTRAINT businesses_enabled_languages_check
    CHECK (enabled_languages <@ ARRAY['ar', 'ar-TN', 'fr', 'en'] AND default_language = ANY(enabled_languages))`);
  await knex.raw('CREATE TRIGGER businesses_updated_at BEFORE UPDATE ON businesses FOR EACH ROW EXECUTE FUNCTION set_updated_at()');

  await knex.schema.createTable('business_members', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('business_id').notNullable().references('id').inTable('businesses').onDelete('CASCADE');
    t.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE');
    t.text('role').notNullable();
    t.text('display_name');
    t.boolean('is_active').notNullable().defaultTo(true);
    t.uuid('invited_by').references('id').inTable('users').onDelete('SET NULL');
    t.timestamps(true, true);

    t.unique(['business_id', 'user_id']); // a user is a member of a business at most once
    // Lets future tables use composite foreign keys (business_id, member_id),
    // so a row can never point at a member of a different business.
    t.unique(['business_id', 'id']);
    t.index(['user_id']);
  });
  await knex.raw(`ALTER TABLE business_members ADD CONSTRAINT business_members_role_check
    CHECK (role IN ('owner', 'admin', 'agent'))`);
  await knex.raw('CREATE TRIGGER business_members_updated_at BEFORE UPDATE ON business_members FOR EACH ROW EXECUTE FUNCTION set_updated_at()');
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('business_members');
  await knex.schema.dropTableIfExists('businesses');
}
