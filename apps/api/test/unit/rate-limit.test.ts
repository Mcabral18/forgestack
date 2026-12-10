import Fastify, { type FastifyInstance } from 'fastify';
import type { Redis } from 'ioredis';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { errorHandlerPlugin } from '../../src/plugins/error-handler.js';
import {
  RATE_LIMIT_POLICY,
  rateLimitPlugin,
  type LimitRule,
} from '../../src/plugins/rate-limit.js';
import { testConfig } from '../helpers/config.js';
import { fakeDependencies } from '../helpers/fake-dependencies.js';

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

/** A Redis double whose rate-limit script always fails, like an unreachable server. */
function brokenRedis(): Redis {
  return {
    defineCommand: () => undefined,
    rateLimit: (...args: unknown[]) => {
      const callback = args.at(-1) as (error: Error) => void;
      callback(new Error('Connection is closed.'));
    },
  } as unknown as Redis;
}

async function appWith(rules: readonly LimitRule[], redis?: Redis) {
  app = Fastify();
  await app.register(errorHandlerPlugin);
  await app.register(rateLimitPlugin, {
    ...(redis ? { redis } : {}),
    global: { max: 1000, windowMs: 60_000 },
  });
  app.post('/limited', { preHandler: app.limit(rules) }, () => ({ ok: true }));
  return app;
}

const post = (instance: FastifyInstance, body: object, remoteAddress = '203.0.113.7') =>
  instance.inject({ method: 'POST', url: '/limited', payload: body, remoteAddress });

describe('app.limit', () => {
  it('answers 429 RATE_LIMITED with Retry-After once a rule is exceeded', async () => {
    const instance = await appWith([
      { name: 't-ip', key: 'ip', max: 2, windowMs: 60_000, failClosed: true },
    ]);
    expect((await post(instance, {})).statusCode).toBe(200);
    expect((await post(instance, {})).statusCode).toBe(200);
    const blocked = await post(instance, {});
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json()).toMatchObject({ error: { code: 'RATE_LIMITED' } });
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('counts each client IP separately', async () => {
    const instance = await appWith([
      { name: 't-ip', key: 'ip', max: 1, windowMs: 60_000, failClosed: true },
    ]);
    expect((await post(instance, {}, '203.0.113.1')).statusCode).toBe(200);
    expect((await post(instance, {}, '203.0.113.2')).statusCode).toBe(200);
    expect((await post(instance, {}, '203.0.113.1')).statusCode).toBe(429);
  });

  it('keys email rules by the address, across IPs', async () => {
    const instance = await appWith([
      { name: 't-email', key: 'email', max: 1, windowMs: 60_000, failClosed: true },
    ]);
    expect((await post(instance, { email: 'a@example.com' }, '203.0.113.1')).statusCode).toBe(200);
    expect((await post(instance, { email: 'a@example.com' }, '203.0.113.2')).statusCode).toBe(429);
    expect((await post(instance, { email: 'b@example.com' }, '203.0.113.2')).statusCode).toBe(200);
  });

  it('fails closed: Redis down → 503 on a failClosed rule', async () => {
    const instance = await appWith(
      [{ name: 't-closed', key: 'ip', max: 5, windowMs: 60_000, failClosed: true }],
      brokenRedis(),
    );
    const res = await post(instance, {});
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ error: { code: 'SERVICE_UNAVAILABLE' } });
  });

  it('fails open: Redis down → request allowed on other rules', async () => {
    const instance = await appWith(
      [{ name: 't-open', key: 'ip', max: 5, windowMs: 60_000, failClosed: false }],
      brokenRedis(),
    );
    expect((await post(instance, {})).statusCode).toBe(200);
  });
});

describe('global limit in the app', () => {
  it('limits every route per IP but never health checks', async () => {
    app = buildApp({
      config: testConfig(),
      dependencies: fakeDependencies(),
      rateLimitPolicy: { ...RATE_LIMIT_POLICY, global: { max: 2, windowMs: 60_000 } },
    });
    const meta = () => app!.inject({ url: '/api/v1/meta', remoteAddress: '198.51.100.9' });
    expect((await meta()).statusCode).toBe(200);
    expect((await meta()).statusCode).toBe(200);
    const blocked = await meta();
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json()).toMatchObject({ error: { code: 'RATE_LIMITED' } });
    expect(blocked.headers['retry-after']).toBeDefined();

    for (let i = 0; i < 5; i++) {
      const res = await app.inject({ url: '/health/live', remoteAddress: '198.51.100.9' });
      expect(res.statusCode).toBe(200);
    }
  });
});

describe('client IP behind proxies', () => {
  it('with TRUST_PROXY=2 reads the visitor from X-Forwarded-For set by Vercel', async () => {
    app = buildApp({
      config: testConfig({ trustProxy: 2 }),
      dependencies: fakeDependencies(),
    });
    app.get('/ip', (request) => ({ ip: request.ip }));
    // Visitor → Vercel (writes the visitor IP) → Render proxy (appends Vercel's IP) → API.
    const res = await app.inject({
      url: '/ip',
      remoteAddress: '10.0.0.5',
      headers: { 'x-forwarded-for': '198.51.100.20, 76.76.21.9' },
    });
    expect(res.json()).toEqual({ ip: '198.51.100.20' });
  });

  it('ignores X-Forwarded-For without TRUST_PROXY', async () => {
    app = buildApp({ config: testConfig(), dependencies: fakeDependencies() });
    app.get('/ip', (request) => ({ ip: request.ip }));
    const res = await app.inject({
      url: '/ip',
      remoteAddress: '203.0.113.50',
      headers: { 'x-forwarded-for': '1.2.3.4' },
    });
    expect(res.json()).toEqual({ ip: '203.0.113.50' });
  });
});
