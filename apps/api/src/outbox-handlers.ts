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
import {
  AUTH_CLEANUP_INTERVAL_MS,
  cleanupExpiredAuthData,
  createAuthEmailHandlers,
} from './modules/auth/index.js';
import { createNotificationHandlers } from './modules/notifications/index.js';
import { systemClock, type Clock } from './shared/clock.js';
import { createPeriodicTask, type PeriodicTask } from './shared/periodic-task.js';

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
    ...createNotificationHandlers({ db: deps.db, clock: deps.clock ?? systemClock }),
    [SEND_EMAIL_JOB]: createSendEmailHandler({
      transport: deps.transport,
      appOrigin: deps.config.appOrigin,
    }),
  };
}

export type RunningOutbox = {
  worker: OutboxWorker;
  transport: EmailTransport;
  /** Background maintenance that runs in the same process as the worker (daily cleanup). */
  maintenance: PeriodicTask[];
  /** Starts the worker and the maintenance tasks. */
  start: () => void;
  /** Stops the worker (waiting for its batch) and maintenance, then closes the transport. */
  stop: () => Promise<void>;
};

/** Creates the SMTP transport, the worker with every registered handler, and maintenance. */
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
  const clock = deps.clock ?? systemClock;
  const maintenance = [
    createPeriodicTask({
      name: 'auth-cleanup',
      intervalMs: AUTH_CLEANUP_INTERVAL_MS,
      initialDelayMs: 60 * 1000,
      run: () => cleanupExpiredAuthData(deps.db, clock),
      logger: deps.logger,
    }),
  ];
  return {
    worker,
    transport,
    maintenance,
    start() {
      worker.start();
      for (const task of maintenance) task.start();
    },
    async stop() {
      await Promise.all([worker.stop(), ...maintenance.map((task) => task.stop())]);
      transport.close();
    },
  };
}
