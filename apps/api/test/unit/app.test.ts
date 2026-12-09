import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { buildApp } from '../../src/app.js';
import { AppError } from '../../src/shared/app-error.js';
import { testConfig } from '../helpers/config.js';
import { fakeDependencies } from '../helpers/fake-dependencies.js';

let app: FastifyInstance | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

function build(deps = fakeDependencies(), config = testConfig()) {
  app = buildApp({ config, dependencies: deps });
  return app;
}

describe('health', () => {
  it('GET /health/live → 200 without touching dependencies', async () => {
    const res = await build(fakeDependencies({ database: 'down', redis: 'down' })).inject(
      '/health/live',
    );
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
  });

  it('GET /health/ready → 200 when all dependencies are up', async () => {
    const res = await build().inject('/health/ready');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok', checks: { database: 'up', redis: 'up' } });
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it.each([
    ['database', { database: 'down' as const }],
    ['redis', { redis: 'down' as const }],
  ])('GET /health/ready → 503 when %s is down', async (name, behaviour) => {
    const res = await build(fakeDependencies(behaviour)).inject('/health/ready');
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ status: 'unavailable', checks: { [name]: 'down' } });
  });

  it('GET /health/ready → 503 within 1 s when a dependency hangs', async () => {
    const started = performance.now();
    const res = await build(fakeDependencies({ database: 'hang' })).inject('/health/ready');
    expect(res.statusCode).toBe(503);
    expect(performance.now() - started).toBeLessThan(1_000);
  });
});

describe('error envelope', () => {
  it('unknown route → 404 RESOURCE_NOT_FOUND with requestId matching the header', async () => {
    const res = await build().inject('/api/v1/does-not-exist');
    expect(res.statusCode).toBe(404);
    const body = res.json<{ success: boolean; error: { code: string; requestId: string } }>();
    expect(body.success).toBe(false);
    expect(body.error.code).toBe('RESOURCE_NOT_FOUND');
    expect(body.error.requestId).toBe(res.headers['x-request-id']);
  });

  it('unexpected error → generic 500 that leaks nothing', async () => {
    const instance = build();
    instance.get('/boom', () => {
      throw new Error('connect ECONNREFUSED postgres://app:hunter2@db/forgestack');
    });
    const res = await instance.inject('/boom');
    expect(res.statusCode).toBe(500);
    expect(res.json()).toMatchObject({
      success: false,
      error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' },
    });
    expect(res.body).not.toContain('hunter2');
    expect(res.body).not.toContain('ECONNREFUSED');
    expect(res.body).not.toContain('at ');
  });

  it('AppError → its status, code and safe message', async () => {
    const instance = build();
    instance.get('/conflict', () => {
      throw new AppError('CONFLICT', 409, 'Already exists');
    });
    const res = await instance.inject('/conflict');
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: { code: 'CONFLICT', message: 'Already exists' } });
  });

  describe('request validation', () => {
    function withEchoRoute() {
      const instance = build();
      instance
        .withTypeProvider<ZodTypeProvider>()
        .post(
          '/echo',
          { schema: { body: z.object({ title: z.string().min(1).max(10) }).strict() } },
          (request) => ({ title: request.body.title }),
        );
      return instance;
    }

    it('invalid body → 400 VALIDATION_FAILED with field paths, without echoing input', async () => {
      const res = await withEchoRoute().inject({
        method: 'POST',
        url: '/echo',
        payload: { title: 'x'.repeat(50) },
      });
      expect(res.statusCode).toBe(400);
      const body = res.json<{ error: { code: string; details: { path: string }[] } }>();
      expect(body.error.code).toBe('VALIDATION_FAILED');
      expect(body.error.details[0]?.path).toBe('body.title');
      expect(res.body).not.toContain('x'.repeat(50));
    });

    it('unknown fields are rejected (mass assignment)', async () => {
      const res = await withEchoRoute().inject({
        method: 'POST',
        url: '/echo',
        payload: { title: 'ok', role: 'admin' },
      });
      expect(res.statusCode).toBe(400);
    });

    it('malformed JSON → 400 BAD_REQUEST', async () => {
      const res = await withEchoRoute().inject({
        method: 'POST',
        url: '/echo',
        headers: { 'content-type': 'application/json' },
        payload: '{"title":',
      });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ error: { code: 'BAD_REQUEST' } });
    });

    it('text/plain body → 415 UNSUPPORTED_MEDIA_TYPE', async () => {
      const res = await withEchoRoute().inject({
        method: 'POST',
        url: '/echo',
        headers: { 'content-type': 'text/plain' },
        payload: 'title=x',
      });
      expect(res.statusCode).toBe(415);
      expect(res.json()).toMatchObject({ error: { code: 'UNSUPPORTED_MEDIA_TYPE' } });
    });

    it('body over 100 KiB → 413 PAYLOAD_TOO_LARGE', async () => {
      const res = await withEchoRoute().inject({
        method: 'POST',
        url: '/echo',
        payload: { title: 'a'.repeat(200 * 1024) },
      });
      expect(res.statusCode).toBe(413);
      expect(res.json()).toMatchObject({ error: { code: 'PAYLOAD_TOO_LARGE' } });
    });
  });
});

describe('request id', () => {
  it('ignores client-supplied x-request-id when no trusted proxy is configured', async () => {
    const res = await build().inject({
      url: '/health/live',
      headers: { 'x-request-id': 'attacker-controlled-id' },
    });
    expect(res.headers['x-request-id']).not.toBe('attacker-controlled-id');
  });

  it('accepts x-request-id from a trusted proxy', async () => {
    const res = await build(fakeDependencies(), testConfig({ trustProxy: ['127.0.0.1'] })).inject({
      url: '/health/live',
      headers: { 'x-request-id': 'proxy-generated-id-1234' },
    });
    expect(res.headers['x-request-id']).toBe('proxy-generated-id-1234');
  });
});

describe('GET /api/v1/meta', () => {
  it('returns the success envelope', async () => {
    const res = await build().inject('/api/v1/meta');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      success: true,
      data: { name: 'forgestack-api', apiVersion: 'v1' },
    });
  });
});

describe('lifecycle', () => {
  it('closes its dependencies on close', async () => {
    const deps = fakeDependencies();
    const instance = build(deps);
    await instance.ready();
    await instance.close();
    app = undefined;
    expect(deps.database.closed).toBe(true);
    expect(deps.redis.closed).toBe(true);
  });

  it('lets in-flight requests finish during graceful close', async () => {
    const instance = build();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    instance.get('/slow', async () => {
      await gate;
      return { done: true };
    });
    await instance.listen({ host: '127.0.0.1', port: 0 });
    const address = instance.server.address();
    if (address === null || typeof address === 'string') throw new Error('no address');

    const inFlight = fetch(`http://127.0.0.1:${String(address.port)}/slow`);
    await new Promise((resolve) => setTimeout(resolve, 100));
    const closing = instance.close();
    release();

    const res = await inFlight;
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ done: true });
    await closing;
    app = undefined;
  });
});
