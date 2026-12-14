import cookie from '@fastify/cookie';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { authenticatePlugin } from '../../src/plugins/authenticate.js';
import { errorHandlerPlugin } from '../../src/plugins/error-handler.js';
import { sha256 } from '../../src/shared/crypto.js';

const SESSION_TOKEN = 'session-token';
const WINDOW = 10 * 60 * 1000;

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

let now = new Date('2026-01-01T12:00:00Z');
const reauthenticatedAt = new Date('2026-01-01T12:00:00Z');

async function buildTestApp(register: (app: FastifyInstance) => void) {
  app = Fastify();
  await app.register(errorHandlerPlugin);
  await app.register(cookie);
  await app.register(authenticatePlugin, {
    cookieName: 'fs_sid',
    clearCookieOptions: { path: '/' },
    clock: () => now,
    stepUpWindowMs: WINDOW,
    resolveSession: (token) =>
      Promise.resolve(
        token === SESSION_TOKEN
          ? {
              status: 'active' as const,
              session: {
                id: 's1',
                userId: 'u1',
                role: 'user' as const,
                csrfHash: sha256('csrf'),
                reauthenticatedAt,
              },
            }
          : { status: 'invalid' as const },
      ),
  });
  register(app);
  await app.ready();
  return app;
}

describe('deny-by-default route authentication', () => {
  const routes = (instance: FastifyInstance) => {
    instance.get('/api/v1/things', () => ({ ok: true }));
    instance.get('/api/v1/public', { config: { auth: 'none' } }, () => ({ ok: true }));
    instance.get('/api/v1/maybe', { config: { auth: 'optional' } }, (request) => ({
      signedIn: request.session !== null,
    }));
    instance.get('/health/live', () => ({ ok: true }));
  };

  it('requires a session on an /api/v1 route that declares nothing', async () => {
    const server = await buildTestApp(routes);
    const res = await server.inject({ method: 'GET', url: '/api/v1/things' });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ error: { code: 'UNAUTHENTICATED' } });

    const ok = await server.inject({
      method: 'GET',
      url: '/api/v1/things',
      cookies: { fs_sid: SESSION_TOKEN },
    });
    expect(ok.statusCode).toBe(200);
  });

  it('answers 401 before validating the body', async () => {
    const server = await buildTestApp((instance) => {
      instance.post(
        '/api/v1/things',
        { schema: { body: { type: 'object', required: ['name'] } } },
        () => ({ ok: true }),
      );
    });
    const res = await server.inject({ method: 'POST', url: '/api/v1/things', payload: {} });
    expect(res.statusCode).toBe(401);
  });

  it('also protects the automatic HEAD route', async () => {
    const server = await buildTestApp(routes);
    const res = await server.inject({ method: 'HEAD', url: '/api/v1/things' });
    expect(res.statusCode).toBe(401);
  });

  it("lets 'none' and 'optional' routes through without a session", async () => {
    const server = await buildTestApp(routes);
    expect((await server.inject({ method: 'GET', url: '/api/v1/public' })).statusCode).toBe(200);
    const maybe = await server.inject({ method: 'GET', url: '/api/v1/maybe' });
    expect(maybe.json()).toEqual({ signedIn: false });
  });

  it('leaves routes outside /api/v1 alone', async () => {
    const server = await buildTestApp(routes);
    expect((await server.inject({ method: 'GET', url: '/health/live' })).statusCode).toBe(200);
  });

  it('records the requirement of every /api/v1 route', async () => {
    const server = await buildTestApp(routes);
    expect(server.routeAuth.get('GET /api/v1/things')).toBe('required');
    expect(server.routeAuth.get('HEAD /api/v1/things')).toBe('required');
    expect(server.routeAuth.get('GET /api/v1/public')).toBe('none');
    expect(server.routeAuth.get('GET /api/v1/maybe')).toBe('optional');
    expect([...server.routeAuth.keys()].some((key) => key.includes('/health'))).toBe(false);
  });

  it('does not add authenticate twice when a route already lists it', async () => {
    let calls = 0;
    const server = await buildTestApp((instance) => {
      instance.get(
        '/api/v1/explicit',
        {
          onRequest: [
            instance.authenticate,
            (_request, _reply, done) => {
              calls += 1;
              done();
            },
          ],
        },
        () => ({ ok: true }),
      );
    });
    const res = await server.inject({
      method: 'GET',
      url: '/api/v1/explicit',
      cookies: { fs_sid: SESSION_TOKEN },
    });
    expect(res.statusCode).toBe(200);
    expect(calls).toBe(1);
  });
});

describe('requireStepUp', () => {
  const routes = (instance: FastifyInstance) => {
    instance.get('/api/v1/sensitive', { preHandler: instance.requireStepUp }, () => ({
      ok: true,
    }));
  };
  const call = (server: FastifyInstance) =>
    server.inject({ method: 'GET', url: '/api/v1/sensitive', cookies: { fs_sid: SESSION_TOKEN } });

  it('passes within the step-up window', async () => {
    now = new Date(reauthenticatedAt.getTime() + WINDOW);
    expect((await call(await buildTestApp(routes))).statusCode).toBe(200);
  });

  it('asks for the password again after the window', async () => {
    now = new Date(reauthenticatedAt.getTime() + WINDOW + 1);
    const res = await call(await buildTestApp(routes));
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ error: { code: 'REAUTH_REQUIRED' } });
  });
});
