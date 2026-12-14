import { defineConfig } from 'drizzle-kit';

/**
 * Migrations são geradas localmente (`drizzle-kit generate`) e aplicadas
 * com a connection string direta (sem pooling) fora do repositório.
 */
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema.ts',
  out: './drizzle',
  dbCredentials: {
    url: process.env.DATABASE_URL ?? '',
  },
});
