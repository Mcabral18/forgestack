import type { FastifyInstance } from 'fastify';
import { randomInt, randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { loadConfig, type Config } from '../../src/config/env.js';

/**
 * The real rate-limit policy (docs/SECURITY.md → Rate limiting policy) on real Redis. Every test
 * uses its own random client IP and email, so counters from earlier runs never interfere.
 */
const base = loadConfig();
const config: Config = {
  ...base,
  logLevel: 'silent',
  argon2: { memoryCost: 1024, timeCost: 1, parallelism: 1, maxConcurrency: 4 },
};
const app: FastifyInstance = buildApp({ config });
const redis = new Redis(base.redisUrl, { maxRetriesPerRequest: 1 });

beforeAll(async () => {
  await app.ready();
});
afterAll(async () => {
  await app.close();
  redis.disconnect();
});

const randomIp = () => `10.${randomInt(256)}.${randomInt(256)}.${randomInt(1, 255)}`;
const uniqueEmail = () => `rl-${randomUUID()}@example.com`;

function login(email: string, ip: string) {
  return app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    remoteAddress: ip,
    payload: { email, password: 'not the right password at all' },
  });
}

describe('auth rate limits (real policy)', () => {
  it('login: 10 per minute per IP, then 429 with Retry-After', async () => {
    const ip = randomIp();
    for (let i = 0; i < 10; i++) {
      expect((await login(uniqueEmail(), ip)).statusCode).toBe(401);
    }
    const blocked = await login(uniqueEmail(), ip);
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json()).toMatchObject({ error: { code: 'RATE_LIMITED' } });
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    expect(Number(blocked.headers['retry-after'])).toBeLessThanOrEqual(60);
  });

  it('login: 5 per 15 minutes per account, whatever the IP', async () => {
    const email = uniqueEmail();
    for (let i = 0; i < 5; i++) {
      expect((await login(email, randomIp())).statusCode).toBe(401);
    }
    const blocked = await login(email, randomIp());
    expect(blocked.statusCode).toBe(429);
    // Same body for an existing or unknown account: the limit reveals nothing.
    expect(blocked.json()).toMatchObject({ error: { code: 'RATE_LIMITED' } });
  });

  it('register: 5 per hour per IP', async () => {
    const ip = randomIp();
    const register = () =>
      app.inject({
        method: 'POST',
        url: '/api/v1/auth/register',
        remoteAddress: ip,
        payload: {
          email: uniqueEmail(),
          password: 'correct horse battery staple',
          displayName: 'R',
        },
      });
    for (let i = 0; i < 5; i++) expect((await register()).statusCode).toBe(202);
    expect((await register()).statusCode).toBe(429);
  });

  it('password reset request: 3 per hour per email', async () => {
    const email = uniqueEmail();
    const request = () =>
      app.inject({
        method: 'POST',
        url: '/api/v1/auth/password-reset/request',
        remoteAddress: randomIp(),
        payload: { email },
      });
    for (let i = 0; i < 3; i++) expect((await request()).statusCode).toBe(202);
    expect((await request()).statusCode).toBe(429);
  });

  it('stores only hashed emails, and every counter expires', async () => {
    const email = uniqueEmail();
    await login(email, randomIp());
    const keys: string[] = [];
    let cursor = '0';
    do {
      const [next, batch] = await redis.scan(cursor, 'MATCH', 'rl:*', 'COUNT', 1000);
      cursor = next;
      keys.push(...batch);
    } while (cursor !== '0');

    expect(keys.length).toBeGreaterThan(0);
    expect(keys.some((key) => key.includes(email))).toBe(false);
    for (const key of keys.slice(0, 50)) {
      expect(await redis.pttl(key)).toBeGreaterThan(0); // never -1 (no expiry): STACK.md R4
    }
  });
});
