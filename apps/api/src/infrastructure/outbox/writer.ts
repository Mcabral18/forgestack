import type { DbExecutor } from '../database/client.js';
import { outbox } from '../database/schema/index.js';

/** Payload size limit, also enforced by a CHECK constraint (pg_column_size <= 8192). */
export const MAX_OUTBOX_PAYLOAD_BYTES = 4096;

export type OutboxJob = {
  /** Handler name, e.g. "email.send" or "auth.send-verification-email". */
  type: string;
  /** JSON-serializable. Must never contain secrets: see docs/adr/0002. */
  payload: Record<string, unknown>;
  /** Defer execution (defaults to now). */
  availableAt?: Date;
};

/**
 * Writes an outbox job. Pass the business transaction so the job exists if and only if the
 * business change commits (docs/ARCHITECTURE.md → Asynchronous work).
 */
export async function enqueueOutboxJob(executor: DbExecutor, job: OutboxJob): Promise<void> {
  const size = Buffer.byteLength(JSON.stringify(job.payload), 'utf8');
  if (size > MAX_OUTBOX_PAYLOAD_BYTES) {
    throw new Error(`Outbox payload for "${job.type}" is too large (${size} bytes)`);
  }
  await executor.insert(outbox).values({
    type: job.type,
    payload: job.payload,
    ...(job.availableAt ? { availableAt: job.availableAt } : {}),
  });
}
