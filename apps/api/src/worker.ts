/**
 * Outbox worker entrypoint (docs/ARCHITECTURE.md → Asynchronous work). Runs as its own process in
 * development and production. In staging it runs inside the API instead (docs/adr/0001).
 */
import closeWithGrace from 'close-with-grace';
import { pino, type LoggerOptions } from 'pino';
import { ConfigError, loadConfig, type Config } from './config/env.js';
import { createDatabase } from './infrastructure/database/client.js';
import { buildLoggerOptions } from './infrastructure/logging/logger.js';
import { createOutbox } from './outbox-handlers.js';

function readConfig(): Config {
  try {
    return loadConfig();
  } catch (error) {
    if (error instanceof ConfigError) {
      console.error(error.message);
      process.exit(1);
    }
    throw error;
  }
}

const config = readConfig();
const logger = pino({
  ...(buildLoggerOptions(config) as LoggerOptions),
  base: { process: 'outbox-worker' },
});

if (!config.email) {
  logger.error(
    'SMTP is not configured (SMTP_HOST, EMAIL_FROM): the outbox worker cannot send email',
  );
  process.exit(1);
}

const database = createDatabase({
  connectionString: config.databaseUrl,
  // The worker processes jobs sequentially: a small pool is enough.
  poolMax: 2,
  onPoolError: (err) => {
    logger.warn({ err }, 'PostgreSQL idle client error');
  },
});
const outbox = createOutbox({ db: database.db, config, email: config.email, logger });

// An unreachable SMTP server is not fatal: jobs stay queued and are retried with backoff.
outbox.transport.verify().catch((err: unknown) => {
  logger.warn({ err }, 'SMTP verification failed; jobs will be retried');
});

closeWithGrace({ delay: 10_000, logger: false }, async ({ signal, err }) => {
  if (err) logger.error({ err }, 'Fatal error, shutting down');
  else logger.info({ signal }, 'Shutdown signal received, finishing the current batch');
  await outbox.stop();
  await database.close();
  logger.info('Shutdown complete');
});

outbox.worker.start();
