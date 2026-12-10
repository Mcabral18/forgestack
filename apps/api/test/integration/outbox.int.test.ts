import { sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../../src/config/env.js';
import { createDatabase } from '../../src/infrastructure/database/client.js';
import { outbox } from '../../src/infrastructure/database/schema/index.js';
import {
  createOutboxWorker,
  enqueueOutboxJob,
  PermanentJobError,
  type OutboxHandler,
} from '../../src/infrastructure/outbox/index.js';

const config = loadConfig();
const database = createDatabase({ connectionString: config.databaseUrl, poolMax: 4 });
const { db } = database;
const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

afterAll(() => database.close());

beforeEach(async () => {
  // The app role may delete outbox rows (it is not append-only like audit_logs).
  await db.delete(outbox);
});

async function rows() {
  return db.select().from(outbox).orderBy(outbox.id);
}

function worker(handlers: Record<string, OutboxHandler>, extra: { maxAttempts?: number } = {}) {
  return createOutboxWorker({
    db,
    handlers,
    logger,
    leaseMs: 2_000,
    handlerTimeoutMs: 1_000,
    ...extra,
  });
}

describe('outbox writer', () => {
  it('persists the job only when the business transaction commits', async () => {
    await db.transaction(async (tx) => {
      await enqueueOutboxJob(tx, { type: 'test.committed', payload: { n: 1 } });
    });
    await expect(
      db.transaction(async (tx) => {
        await enqueueOutboxJob(tx, { type: 'test.rolled-back', payload: { n: 2 } });
        throw new Error('business failure');
      }),
    ).rejects.toThrow('business failure');

    const all = await rows();
    expect(all.map((r) => r.type)).toEqual(['test.committed']);
    expect(all[0]).toMatchObject({ status: 'pending', attempts: 0, payload: { n: 1 } });
  });

  it('rejects oversized payloads before touching the database', async () => {
    await expect(
      enqueueOutboxJob(db, { type: 'test.big', payload: { blob: 'x'.repeat(5000) } }),
    ).rejects.toThrow(/too large/);
  });
});

describe('outbox worker', () => {
  it('executes due jobs in order and marks them done', async () => {
    const seen: unknown[] = [];
    await enqueueOutboxJob(db, { type: 'test.ok', payload: { n: 1 } });
    await enqueueOutboxJob(db, { type: 'test.ok', payload: { n: 2 } });
    await enqueueOutboxJob(db, {
      type: 'test.ok',
      payload: { n: 3 },
      availableAt: new Date(Date.now() + 60_000), // not due yet
    });

    const claimed = await worker({
      'test.ok': (payload) => {
        seen.push(payload['n']);
        return Promise.resolve();
      },
    }).runOnce();

    expect(claimed).toBe(2);
    expect(seen).toEqual([1, 2]);
    expect((await rows()).map((r) => r.status)).toEqual(['done', 'done', 'pending']);
  });

  it('retries a failing job later with backoff, then marks it dead', async () => {
    await enqueueOutboxJob(db, { type: 'test.fail', payload: {} });
    const w = worker(
      { 'test.fail': () => Promise.reject(new Error('SMTP down')) },
      { maxAttempts: 2 },
    );

    await w.runOnce();
    let [row] = await rows();
    expect(row).toMatchObject({ status: 'pending', attempts: 1, lastError: 'Error: SMTP down' });
    expect(row?.availableAt.getTime()).toBeGreaterThan(Date.now());

    // Make it due again and fail a second (final) time.
    await db.update(outbox).set({ availableAt: sql`now()` });
    await w.runOnce();
    [row] = await rows();
    expect(row).toMatchObject({ status: 'dead', attempts: 2 });
  });

  it('marks jobs dead immediately for permanent errors and unknown types', async () => {
    await enqueueOutboxJob(db, { type: 'test.permanent', payload: {} });
    await enqueueOutboxJob(db, { type: 'test.unknown', payload: {} });
    await worker({
      'test.permanent': () => Promise.reject(new PermanentJobError('bad payload')),
    }).runOnce();
    expect((await rows()).map((r) => [r.status, r.attempts])).toEqual([
      ['dead', 1],
      ['dead', 1],
    ]);
  });

  it('times out a stuck handler and frees the job for a retry', async () => {
    await enqueueOutboxJob(db, { type: 'test.hang', payload: {} });
    let aborted = false;
    await worker({
      'test.hang': (_payload, { signal }) =>
        new Promise(() => {
          signal.addEventListener('abort', () => {
            aborted = true;
          });
        }),
    }).runOnce();
    const [row] = await rows();
    expect(aborted).toBe(true);
    expect(row).toMatchObject({ status: 'pending', attempts: 1 });
    expect(row?.lastError).toMatch(/timed out/);
  });

  it('never gives the same job to two concurrent workers (SKIP LOCKED)', async () => {
    for (let n = 0; n < 30; n++) await enqueueOutboxJob(db, { type: 'test.count', payload: { n } });
    const executions: number[] = [];
    const handlers = {
      'test.count': async (payload: Record<string, unknown>) => {
        executions.push(payload['n'] as number);
        await new Promise((r) => setTimeout(r, 2));
      },
    };
    await Promise.all([
      worker(handlers).runOnce(),
      worker(handlers).runOnce(),
      worker(handlers).runOnce(),
    ]);
    await Promise.all([worker(handlers).runOnce(), worker(handlers).runOnce()]);

    expect(executions).toHaveLength(30);
    expect(new Set(executions).size).toBe(30);
    expect((await rows()).every((r) => r.status === 'done')).toBe(true);
  });

  it('returns jobs with an expired lease to the queue', async () => {
    await enqueueOutboxJob(db, { type: 'test.crashed', payload: {} });
    // Simulate a worker that claimed the job and crashed.
    await db.update(outbox).set({
      status: 'processing',
      attempts: 1,
      lockedUntil: sql`now() - interval '1 second'`,
    });
    expect(await worker({}).reapExpiredLeases()).toBe(1);
    expect((await rows())[0]).toMatchObject({ status: 'pending', lastError: 'Lease expired' });
  });

  it('prunes old finished jobs only', async () => {
    await enqueueOutboxJob(db, { type: 'test.old', payload: {} });
    await enqueueOutboxJob(db, { type: 'test.recent', payload: {} });
    await db.update(outbox).set({ status: 'done' });
    await db
      .update(outbox)
      .set({ updatedAt: sql`now() - interval '8 days'` })
      .where(sql`type = 'test.old'`);
    expect(await worker({}).pruneDone()).toBe(1);
    expect((await rows()).map((r) => r.type)).toEqual(['test.recent']);
  });

  it('stops gracefully: the polling loop ends and in-flight work settles', async () => {
    await enqueueOutboxJob(db, { type: 'test.ok', payload: {} });
    const w = worker({ 'test.ok': () => Promise.resolve() });
    w.start();
    await vi.waitFor(async () => {
      expect((await rows())[0]?.status).toBe('done');
    });
    await w.stop();
  });
});
