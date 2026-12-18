// M6: inbox search on message text.
// A trigram index makes "contains this text" searches (ILIKE '%...%') fast,
// whatever the language: Arabic, French and Arabizi don't fit one stemmer.
export async function up(knex) {
  await knex.raw('CREATE INDEX messages_body_trgm_idx ON messages USING gin (body gin_trgm_ops) WHERE body IS NOT NULL');
}

export async function down(knex) {
  await knex.raw('DROP INDEX IF EXISTS messages_body_trgm_idx');
}
