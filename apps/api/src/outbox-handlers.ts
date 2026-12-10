import type { Config, EmailConfig } from './config/env.js';
import type { Db } from './infrastructure/database/client.js';
import {
  createEmailTransport,
  createSendEmailHandler,
  SEND_EMAIL_JOB,
  type EmailTransport,
} from './infrastructure/email/index.js';
import {
  createOutboxWorker,
  type OutboxHandlers,
  type OutboxWorker,
  type OutboxWorkerOptions,
} from './infrastructure/outbox/index.js';

/**
 * Composition root for outbox job handlers: the one place that maps job types to code.
 * Feature modules contribute their handlers here (e.g. auth's verification email in Phase 2b).
 */
export function buildOutboxHandlers(deps: {
  transport: EmailTransport;
  config: Pick<Config, 'appOrigin'>;
}): OutboxHandlers {
  return {
    [SEND_EMAIL_JOB]: createSendEmailHandler({
      transport: deps.transport,
      appOrigin: deps.config.appOrigin,
    }),
  };
}

export type RunningOutbox = {
  worker: OutboxWorker;
  transport: EmailTransport;
  /** Stops the worker (waiting for its batch), then closes the SMTP transport. */
  stop: () => Promise<void>;
};

/** Creates the SMTP transport and the worker with every registered handler. */
export function createOutbox(deps: {
  db: Db;
  config: Pick<Config, 'appOrigin'>;
  email: EmailConfig;
  logger: OutboxWorkerOptions['logger'];
}): RunningOutbox {
  const transport = createEmailTransport(deps.email);
  const worker = createOutboxWorker({
    db: deps.db,
    handlers: buildOutboxHandlers({ transport, config: deps.config }),
    logger: deps.logger,
  });
  return {
    worker,
    transport,
    async stop() {
      await worker.stop();
      transport.close();
    },
  };
}
