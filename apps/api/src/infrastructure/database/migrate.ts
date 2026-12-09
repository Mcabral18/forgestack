/**
 * Applies pending migrations using the MIGRATOR role (DDL rights).
 * Run as a one-off job before starting a new API version, never on app startup (STACK.md §9).
 */
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const connectionString = process.env['MIGRATOR_DATABASE_URL'];
if (!connectionString) {
  console.error('MIGRATOR_DATABASE_URL is required to run migrations.');
  process.exit(1);
}

const pool = new pg.Pool({
  connectionString,
  max: 1,
  application_name: 'forgestack-migrate',
  // Never wait indefinitely for locks held by live traffic.
  lock_timeout: 5_000,
});

try {
  await migrate(drizzle(pool), {
    migrationsFolder: fileURLToPath(new URL('./migrations', import.meta.url)),
    migrationsSchema: 'drizzle',
    migrationsTable: '__drizzle_migrations',
  });
  console.log('Migrations applied.');
} catch (error) {
  // Drizzle wraps driver errors: print the underlying PostgreSQL message too (no credentials).
  const cause = error instanceof Error && error.cause instanceof Error ? error.cause.message : '';
  console.error('Migration failed:', error instanceof Error ? error.message : error, cause);
  process.exitCode = 1;
} finally {
  await pool.end();
}
