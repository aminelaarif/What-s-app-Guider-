// Prisma CLI configuration (prisma generate / migrate / db pull).
// The database URL comes from the environment, like the rest of the backend.
import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: process.env.DATABASE_URL },
});
