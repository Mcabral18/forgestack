import closeWithGrace from 'close-with-grace';
import { buildApp } from './app.js';
import { ConfigError, loadConfig, type Config } from './config/env.js';

function readConfig(): Config {
  try {
    return loadConfig();
  } catch (error) {
    if (error instanceof ConfigError) {
      // Names only, no values, no stack trace.
      console.error(error.message);
      process.exit(1);
    }
    throw error;
  }
}

const config = readConfig();
const app = buildApp({ config });

// Graceful shutdown (STACK.md §7.5): readiness fails, in-flight requests drain, clients close.
closeWithGrace({ delay: 10_000, logger: false }, async ({ signal, err }) => {
  if (err) {
    app.log.error({ err }, 'Fatal error, shutting down');
  } else {
    app.log.info({ signal }, 'Shutdown signal received, draining');
  }
  await app.close();
  app.log.info('Shutdown complete');
});

try {
  await app.listen({ host: config.host, port: config.port });
} catch (error) {
  app.log.error({ err: error }, 'Failed to start server');
  process.exit(1);
}
