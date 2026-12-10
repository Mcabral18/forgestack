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
import { createAuthEmailHandlers } from './modules/auth/index.js';
import { systemClock, type Clock } from './shared/clock.js';

/**
 * Composition root for outbox job handlers: the one place that maps job types to code.
 * Feature modules contribute their handlers here.
 */
export function buildOutboxHandlers(deps: {
  db: Db;
  transport: EmailTransport;
  config: Pick<Config, 'appOrigin'>;
  clock?: Clock;
}): OutboxHandlers {
  return {
    ...createAuthEmailHandlers({
      db: deps.db,
      transport: deps.transport,
      appOrigin: deps.config.appOrigin,
      clock: deps.clock ?? systemClock,
    }),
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
  clock?: Clock;
}): RunningOutbox {
  const transport = createEmailTransport(deps.email);
  const worker = createOutboxWorker({
    db: deps.db,
    handlers: buildOutboxHandlers({
      db: deps.db,
      transport,
      config: deps.config,
      ...(deps.clock ? { clock: deps.clock } : {}),
    }),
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
