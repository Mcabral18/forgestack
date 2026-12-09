import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';

describe('with real PostgreSQL and Redis', () => {
  const app = buildApp({ config: { ...loadConfig(), logLevel: 'silent' } });

  beforeAll(async () => {
    await app.ready();
  });
  afterAll(async () => {
    await app.close();
  });

  it('GET /health/ready → 200 with both dependencies up', async () => {
    const res = await app.inject('/health/ready');
    expect(res.json()).toEqual({ status: 'ok', checks: { database: 'up', redis: 'up' } });
    expect(res.statusCode).toBe(200);
  });
});

describe('with unreachable PostgreSQL and Redis', () => {
  const config = {
    ...loadConfig(),
    logLevel: 'silent' as const,
    databaseUrl: 'postgres://app:pw@127.0.0.1:1/forgestack',
    redisUrl: 'redis://app:pw@127.0.0.1:1/0',
  };
  const app = buildApp({ config });

  afterAll(async () => {
    await app.close();
  });

  it('GET /health/ready → 503 within 1 s', async () => {
    const started = performance.now();
    const res = await app.inject('/health/ready');
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({
      status: 'unavailable',
      checks: { database: 'down', redis: 'down' },
    });
    expect(performance.now() - started).toBeLessThan(1_000);
  });
});
