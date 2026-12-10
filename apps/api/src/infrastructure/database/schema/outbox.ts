import { sql } from 'drizzle-orm';
import { bigint, check, index, integer, jsonb, text, timestamp } from 'drizzle-orm/pg-core';
import { appSchema } from './users.js';

export const OUTBOX_STATUSES = ['pending', 'processing', 'done', 'dead'] as const;
export type OutboxStatus = (typeof OUTBOX_STATUSES)[number];

/**
 * Transactional outbox (docs/ARCHITECTURE.md → Asynchronous work). Rows are written in the same
 * transaction as the business change and executed by the worker (at-least-once).
 *
 * Payloads must never contain secrets (tokens, passwords): see docs/adr/0002.
 */
export const outbox = appSchema.table(
  'outbox',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    type: text('type').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    status: text('status', { enum: OUTBOX_STATUSES }).notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    availableAt: timestamp('available_at', { withTimezone: true }).notNull().defaultNow(),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // The worker's claim query: pending rows that are due, oldest first.
    index('outbox_pending_idx')
      .on(t.availableAt, t.id)
      .where(sql`status = 'pending'`),
    // The reaper: rows whose lease expired.
    index('outbox_processing_idx')
      .on(t.lockedUntil)
      .where(sql`status = 'processing'`),
    // Pruning of finished rows.
    index('outbox_done_idx')
      .on(t.updatedAt)
      .where(sql`status = 'done'`),
    check('outbox_status_check', sql`status in ('pending', 'processing', 'done', 'dead')`),
    check('outbox_type_length_check', sql`char_length(type) between 1 and 100`),
    check('outbox_payload_size_check', sql`pg_column_size(payload) <= 8192`),
    check('outbox_attempts_check', sql`attempts >= 0`),
    check('outbox_last_error_length_check', sql`char_length(last_error) <= 1000`),
  ],
);
