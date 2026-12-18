// Knex CLI configuration (used by `npm run migrate`).
// Tables are created by migration files in ./migrations, starting in M1.
export default {
  client: 'pg',
  connection: process.env.DATABASE_URL,
  migrations: {
    directory: './migrations',
    tableName: 'knex_migrations',
  },
};
