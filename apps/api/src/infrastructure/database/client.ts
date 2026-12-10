import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema/index.js';

export type Db = NodePgDatabase<typeof schema>;
export type DbTransaction = Parameters<Parameters<Db['transaction']>[0]>[0];
/** Either the pool-backed instance or an open transaction: repositories accept both. */
export type DbExecutor = Db | DbTransaction;

export type Database = {
  db: Db;
  pool: pg.Pool;
  /** Cheap connectivity check used by readiness. */
  ping: (signal: AbortSignal) => Promise<void>;
  close: () => Promise<void>;
};

export type DatabaseOptions = {
  connectionString: string;
  poolMax: number;
  onPoolError?: (error: Error) => void;
};

export function createDatabase(options: DatabaseOptions): Database {
  const pool = new pg.Pool({
    connectionString: options.connectionString,
    max: options.poolMax,
    idleTimeoutMillis: 30_000,
    // Fail fast instead of queueing forever when the pool is exhausted or the DB is down.
    connectionTimeoutMillis: 2_000,
    // Server-side guards (also set on the role; see docker/postgres/init). STACK.md §9.
    statement_timeout: 5_000,
    lock_timeout: 3_000,
    idle_in_transaction_session_timeout: 10_000,
    application_name: 'forgestack-api',
  });

  // An idle client error must not crash the process; the pool discards the client.
  pool.on('error', (error) => options.onPoolError?.(error));

  const db = drizzle(pool, { schema, casing: 'snake_case' });

  return {
    db,
    pool,
    async ping(signal) {
      signal.throwIfAborted();
      const client = await pool.connect();
      try {
        await client.query('SELECT 1');
      } finally {
        client.release();
      }
    },
    async close() {
      await pool.end();
    },
  };
}
