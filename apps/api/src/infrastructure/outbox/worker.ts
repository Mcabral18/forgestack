import { sql } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import type { Db } from '../database/client.js';
import { outbox } from '../database/schema/index.js';

export type OutboxHandlerContext = {
  jobId: number;
  /** 1 on the first try. */
  attempt: number;
  /** Aborted when the handler exceeds its time budget or the worker stops. */
  signal: AbortSignal;
};

/** Must be idempotent: delivery is at-least-once. */
export type OutboxHandler = (
  payload: Record<string, unknown>,
  context: OutboxHandlerContext,
) => Promise<void>;

export type OutboxHandlers = Readonly<Record<string, OutboxHandler>>;

/** Thrown by a handler when retrying cannot help (e.g. an invalid payload): the job goes `dead`. */
export class PermanentJobError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PermanentJobError';
  }
}

export type OutboxWorkerOptions = {
  db: Db;
  handlers: OutboxHandlers;
  logger: Pick<FastifyBaseLogger, 'info' | 'warn' | 'error'>;
  batchSize?: number;
  pollIntervalMs?: number;
  /** How long a claimed job stays reserved before the reaper returns it to the queue. */
  leaseMs?: number;
  handlerTimeoutMs?: number;
  /** After this many attempts a failing job becomes `dead`. */
  maxAttempts?: number;
  /** Finished jobs older than this are deleted. */
  retainDoneMs?: number;
  pruneIntervalMs?: number;
};

export type OutboxWorker = {
  /** Starts the polling loop. */
  start: () => void;
  /** Stops polling and waits for the batch in progress (graceful shutdown, STACK.md §7.5). */
  stop: () => Promise<void>;
  /** Claims and executes one batch. Returns how many jobs were claimed. Used by tests. */
  runOnce: () => Promise<number>;
  /** Returns expired leases to the queue (or to `dead`). Returns how many rows changed. */
  reapExpiredLeases: () => Promise<number>;
  /** Deletes old finished jobs. Returns how many rows were deleted. */
  pruneDone: () => Promise<number>;
};

type ClaimedJob = {
  id: string | number;
  type: string;
  payload: Record<string, unknown>;
  attempts: number;
};

const MAX_ERROR_LENGTH = 1000;
const BACKOFF_BASE_MS = 5_000;
const BACKOFF_MAX_MS = 60 * 60 * 1000;

/** Exponential backoff with ±20 % jitter: 5 s, 10 s, 20 s… capped at 1 h. */
export function backoffMs(attempt: number, random: () => number = Math.random): number {
  const exponential = Math.min(BACKOFF_BASE_MS * 2 ** Math.max(0, attempt - 1), BACKOFF_MAX_MS);
  const jitter = 1 + (random() * 0.4 - 0.2);
  return Math.round(exponential * jitter);
}

function errorMessage(error: unknown): string {
  const message = error instanceof Error ? `${error.name}: ${error.message}` : 'Unknown error';
  return message.slice(0, MAX_ERROR_LENGTH);
}

function withTimeout(
  run: (signal: AbortSignal) => Promise<void>,
  timeoutMs: number,
  parent: AbortSignal,
): Promise<void> {
  const controller = new AbortController();
  let onParentAbort: () => void = () => undefined;
  let timer: NodeJS.Timeout | undefined;
  // Settles when the time budget runs out or the worker stops, whichever comes first.
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error(`Handler timed out after ${timeoutMs} ms`);
      controller.abort(error);
      reject(error);
    }, timeoutMs);
    onParentAbort = () => {
      const error = new Error('Outbox worker stopped');
      controller.abort(error);
      reject(error);
    };
    if (parent.aborted) onParentAbort();
    else parent.addEventListener('abort', onParentAbort, { once: true });
  });
  return Promise.race([run(controller.signal), timeout]).finally(() => {
    clearTimeout(timer);
    parent.removeEventListener('abort', onParentAbort);
  });
}

/**
 * Postgres outbox worker (docs/ARCHITECTURE.md → Asynchronous work). Safe to run in several
 * processes at once: jobs are claimed with `FOR UPDATE SKIP LOCKED`.
 */
export function createOutboxWorker(options: OutboxWorkerOptions): OutboxWorker {
  const {
    db,
    handlers,
    logger,
    batchSize = 20,
    pollIntervalMs = 1_000,
    leaseMs = 60_000,
    handlerTimeoutMs = 30_000,
    maxAttempts = 8,
    retainDoneMs = 7 * 24 * 60 * 60 * 1000,
    pruneIntervalMs = 60 * 60 * 1000,
  } = options;

  if (handlerTimeoutMs >= leaseMs) {
    throw new Error('handlerTimeoutMs must be shorter than leaseMs');
  }

  const stopController = new AbortController();
  let running = false;
  let timer: NodeJS.Timeout | undefined;
  let inFlight: Promise<void> = Promise.resolve();
  let lastPruneAt = 0;

  async function claim(): Promise<ClaimedJob[]> {
    const result = await db.execute<ClaimedJob>(sql`
      WITH due AS (
        SELECT id FROM ${outbox}
         WHERE status = 'pending' AND available_at <= now()
         ORDER BY available_at, id
         LIMIT ${batchSize}
           FOR UPDATE SKIP LOCKED
      )
      UPDATE ${outbox} AS o
         SET status = 'processing',
             attempts = o.attempts + 1,
             locked_until = now() + make_interval(secs => ${leaseMs / 1000}),
             updated_at = now()
        FROM due
       WHERE o.id = due.id
      RETURNING o.id, o.type, o.payload, o.attempts`);
    return [...result.rows].sort((a, b) => Number(a.id) - Number(b.id));
  }

  async function markDone(id: number): Promise<void> {
    await db.execute(sql`
      UPDATE ${outbox}
         SET status = 'done', locked_until = NULL, last_error = NULL, updated_at = now()
       WHERE id = ${id} AND status = 'processing'`);
  }

  async function markFailed(id: number, attempts: number, error: unknown, permanent: boolean) {
    const dead = permanent || attempts >= maxAttempts;
    const delaySeconds = backoffMs(attempts) / 1000;
    await db.execute(sql`
      UPDATE ${outbox}
         SET status = ${dead ? 'dead' : 'pending'},
             available_at = now() + make_interval(secs => ${delaySeconds}),
             locked_until = NULL,
             last_error = ${errorMessage(error)},
             updated_at = now()
       WHERE id = ${id} AND status = 'processing'`);
    return dead;
  }

  async function execute(job: ClaimedJob): Promise<void> {
    const id = Number(job.id);
    const handler = handlers[job.type];
    if (!handler) {
      await markFailed(id, job.attempts, new Error(`No handler for type "${job.type}"`), true);
      logger.error({ jobId: id, type: job.type }, 'Outbox job has no handler; marked dead');
      return;
    }
    try {
      await withTimeout(
        (signal) => handler(job.payload, { jobId: id, attempt: job.attempts, signal }),
        handlerTimeoutMs,
        stopController.signal,
      );
      await markDone(id);
    } catch (error) {
      // Never log the payload: it may contain personal data (email addresses).
      const permanent = error instanceof PermanentJobError;
      const dead = await markFailed(id, job.attempts, error, permanent);
      const log = dead ? logger.error.bind(logger) : logger.warn.bind(logger);
      log(
        { jobId: id, type: job.type, attempts: job.attempts, err: errorMessage(error) },
        dead ? 'Outbox job failed permanently (dead)' : 'Outbox job failed; will retry',
      );
    }
  }

  /** Returns claimed-but-unstarted jobs to the queue without counting an attempt. */
  async function release(id: number): Promise<void> {
    await db.execute(sql`
      UPDATE ${outbox}
         SET status = 'pending', attempts = attempts - 1, locked_until = NULL, updated_at = now()
       WHERE id = ${id} AND status = 'processing'`);
  }

  async function runOnce(): Promise<number> {
    const jobs = await claim();
    for (const job of jobs) {
      if (stopController.signal.aborted) {
        await release(Number(job.id));
        continue;
      }
      // Sequential on purpose: bounded concurrency per worker keeps SMTP and DB load predictable.
      await execute(job);
    }
    return jobs.length;
  }

  async function reapExpiredLeases(): Promise<number> {
    const result = await db.execute(sql`
      UPDATE ${outbox}
         SET status = CASE WHEN attempts >= ${maxAttempts} THEN 'dead' ELSE 'pending' END,
             locked_until = NULL,
             last_error = COALESCE(last_error, 'Lease expired'),
             updated_at = now()
       WHERE status = 'processing' AND locked_until < now()`);
    return result.rowCount ?? 0;
  }

  async function pruneDone(): Promise<number> {
    const result = await db.execute(sql`
      DELETE FROM ${outbox}
       WHERE id IN (
         SELECT id FROM ${outbox}
          WHERE status = 'done' AND updated_at < now() - make_interval(secs => ${retainDoneMs / 1000})
          LIMIT 1000
       )`);
    return result.rowCount ?? 0;
  }

  async function tick(): Promise<void> {
    let claimed = 0;
    try {
      const reaped = await reapExpiredLeases();
      if (reaped > 0) logger.warn({ reaped }, 'Outbox leases expired; jobs returned to the queue');
      claimed = await runOnce();
      if (Date.now() - lastPruneAt >= pruneIntervalMs) {
        lastPruneAt = Date.now();
        const pruned = await pruneDone();
        if (pruned > 0) logger.info({ pruned }, 'Pruned finished outbox jobs');
      }
    } catch (error) {
      logger.error({ err: errorMessage(error) }, 'Outbox worker iteration failed');
    }
    if (running) {
      // A full batch suggests more work is waiting: continue immediately.
      timer = setTimeout(schedule, claimed >= batchSize ? 0 : pollIntervalMs);
    }
  }

  function schedule(): void {
    inFlight = tick();
  }

  return {
    start() {
      if (running) return;
      running = true;
      logger.info({ batchSize, pollIntervalMs }, 'Outbox worker started');
      schedule();
    },
    async stop() {
      if (!running) return;
      running = false;
      clearTimeout(timer);
      // Abort a handler in progress (its job returns to the queue with backoff), then wait for the
      // batch to record its outcome.
      stopController.abort(new Error('Outbox worker stopped'));
      await inFlight;
      logger.info('Outbox worker stopped');
    },
    runOnce,
    reapExpiredLeases,
    pruneDone,
  };
}
