import { Redis } from 'ioredis';
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config/env.js';

const config = loadConfig();

describe('PostgreSQL application role', () => {
  const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 1 });
  afterAll(() => pool.end());

  it('connects as forgestack_app with search_path = app', async () => {
    const { rows } = await pool.query<{ user: string; path: string }>(
      'SELECT current_user AS user, current_setting($1) AS path',
      ['search_path'],
    );
    expect(rows[0]).toEqual({ user: 'forgestack_app', path: 'app' });
  });

  it('can read application tables (migrations applied)', async () => {
    const { rowCount } = await pool.query('SELECT id FROM app.users LIMIT 0');
    expect(rowCount).toBe(0);
  });

  it.each([
    ['in schema app', 'CREATE TABLE app.should_not_exist (id int)'],
    ['in schema public', 'CREATE TABLE public.should_not_exist (id int)'],
    ['a new schema', 'CREATE SCHEMA should_not_exist'],
  ])('cannot run DDL: %s', async (_label, sql) => {
    await expect(pool.query(sql)).rejects.toMatchObject({ code: '42501' }); // insufficient_privilege
  });

  it('cannot alter existing tables', async () => {
    await expect(
      pool.query('ALTER TABLE app.users ADD COLUMN should_not_exist int'),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('can append to and read audit_logs, but never change or delete entries', async () => {
    const { rows } = await pool.query<{ id: string }>(
      "INSERT INTO app.audit_logs (action, metadata) VALUES ('auth.logout', '{}') RETURNING id",
    );
    const id = rows[0]?.id;
    const { rowCount } = await pool.query('SELECT 1 FROM app.audit_logs WHERE id = $1', [id]);
    expect(rowCount).toBe(1);
    await expect(
      pool.query("UPDATE app.audit_logs SET action = 'tampered' WHERE id = $1", [id]),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(
      pool.query('DELETE FROM app.audit_logs WHERE id = $1', [id]),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(pool.query('TRUNCATE app.audit_logs')).rejects.toMatchObject({ code: '42501' });
  });

  it('stores only 32-byte hashes in token columns (CHECK constraints)', async () => {
    const { rows } = await pool.query<{ id: string }>(
      "INSERT INTO app.users (email, password_hash, display_name) VALUES ('lp-check@example.com', 'x', 'LP') ON CONFLICT (email) DO UPDATE SET display_name = 'LP' RETURNING id",
    );
    const userId = rows[0]?.id;
    try {
      await expect(
        pool.query(
          "INSERT INTO app.password_reset_tokens (user_id, token_hash, expires_at) VALUES ($1, convert_to('raw-token', 'UTF8'), now())",
          [userId],
        ),
      ).rejects.toMatchObject({ code: '23514' }); // check_violation
    } finally {
      await pool.query('DELETE FROM app.users WHERE id = $1', [userId]);
    }
  });

  it('has a statement timeout configured', async () => {
    const { rows } = await pool.query<{ timeout: string }>(
      "SELECT current_setting('statement_timeout') AS timeout",
    );
    expect(rows[0]?.timeout).toBe('5s');
  });
});

describe('Redis application user', () => {
  const redis = new Redis(config.redisUrl, { maxRetriesPerRequest: 1, lazyConnect: true });
  afterAll(() => redis.quit());

  it('can use regular commands', async () => {
    await redis.connect();
    await redis.set('test:least-privilege', '1', 'EX', 10);
    expect(await redis.get('test:least-privilege')).toBe('1');
  });

  it.each([['FLUSHALL'], ['CONFIG', 'GET', 'requirepass'], ['KEYS', '*']])(
    'cannot run dangerous command %s',
    async (...command) => {
      const [name, ...args] = command;
      await expect(redis.call(name, ...args)).rejects.toThrow(/NOPERM/);
    },
  );
});
