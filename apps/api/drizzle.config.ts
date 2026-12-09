import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/infrastructure/database/schema/index.ts',
  out: './src/infrastructure/database/migrations',
  casing: 'snake_case',
  schemaFilter: ['app'],
  migrations: { schema: 'drizzle', table: '__drizzle_migrations' },
  // Only needed by commands that talk to the database (not by `generate`).
  dbCredentials: { url: process.env['MIGRATOR_DATABASE_URL'] ?? '' },
  strict: true,
  verbose: true,
});
