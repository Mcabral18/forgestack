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
