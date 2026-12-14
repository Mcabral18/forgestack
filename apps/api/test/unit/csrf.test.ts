import cookie from '@fastify/cookie';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { authenticatePlugin, CSRF_HEADER } from '../../src/plugins/authenticate.js';
import { checkRequestOrigin } from '../../src/plugins/csrf.js';
import { errorHandlerPlugin } from '../../src/plugins/error-handler.js';
import { sha256 } from '../../src/shared/crypto.js';
import { testConfig } from '../helpers/config.js';
import { fakeDependencies } from '../helpers/fake-dependencies.js';

const APP_ORIGIN = 'http://localhost:5173';

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

describe('checkRequestOrigin', () => {
  it.each([
    ['no headers (non-browser client)', {}, null],
    ['same-origin fetch', { 'sec-fetch-site': 'same-origin', origin: APP_ORIGIN }, null],
    ['Origin only, matching', { origin: APP_ORIGIN }, null],
    ['cross-site fetch', { 'sec-fetch-site': 'cross-site', origin: APP_ORIGIN }, 'fetch-site'],
    ['same-site (sibling subdomain)', { 'sec-fetch-site': 'same-site' }, 'fetch-site'],
    ['user-initiated navigation', { 'sec-fetch-site': 'none' }, 'fetch-site'],
    ['foreign Origin', { origin: 'https://evil.example' }, 'origin'],
    ['opaque Origin', { origin: 'null' }, 'origin'],
    ['Origin with a different port', { origin: 'http://localhost:5174' }, 'origin'],
    ['Origin with a trailing slash', { origin: `${APP_ORIGIN}/` }, 'origin'],
  ])('%s', (_label, headers, expected) => {
    expect(checkRequestOrigin(headers, APP_ORIGIN)).toBe(expected);
  });
});

describe('CSRF layer 2 in the app (every state-changing request)', () => {
  function withEchoRoute() {
    app = buildApp({ config: testConfig(), dependencies: fakeDependencies() });
    app.post('/echo', (request) => ({ body: request.body }));
    app.get('/read', () => ({ ok: true }));
    return app;
  }

  it('accepts a same-origin JSON write', async () => {
    const res = await withEchoRoute().inject({
      method: 'POST',
      url: '/echo',
      headers: { origin: APP_ORIGIN, 'sec-fetch-site': 'same-origin' },
      payload: { a: 1 },
    });
    expect(res.statusCode).toBe(200);
  });

  it.each([
    ['foreign Origin', { origin: 'https://evil.example' }],
    ['cross-site Fetch Metadata', { 'sec-fetch-site': 'cross-site' }],
  ])('rejects %s with 403 CSRF_INVALID', async (_label, headers) => {
    const res = await withEchoRoute().inject({
      method: 'POST',
      url: '/echo',
      headers,
      payload: { a: 1 },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ error: { code: 'CSRF_INVALID' } });
  });

  it('rejects a cross-site HTML form post before reading its body', async () => {
    const res = await withEchoRoute().inject({
      method: 'POST',
      url: '/echo',
      headers: {
        origin: 'https://evil.example',
        'sec-fetch-site': 'cross-site',
        'content-type': 'application/x-www-form-urlencoded',
      },
      payload: 'a=1',
    });
    expect(res.statusCode).toBe(403);
  });

  it.each(['application/x-www-form-urlencoded', 'multipart/form-data; boundary=x', 'text/plain'])(
    'refuses a same-origin %s body with 415 (JSON only)',
    async (contentType) => {
      const res = await withEchoRoute().inject({
        method: 'POST',
        url: '/echo',
        headers: { origin: APP_ORIGIN, 'content-type': contentType },
        payload: 'a=1',
      });
      expect(res.statusCode).toBe(415);
      expect(res.json()).toMatchObject({ error: { code: 'UNSUPPORTED_MEDIA_TYPE' } });
    },
  );

  it('does not check reads', async () => {
    const res = await withEchoRoute().inject({
      method: 'GET',
      url: '/read',
      headers: { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' },
    });
    expect(res.statusCode).toBe(200);
  });
});

describe('CSRF layer 3 in authenticate (synchronizer token)', () => {
  const SESSION_TOKEN = 'session-token';
  const CSRF_TOKEN = 'the-csrf-token';

  async function protectedApp() {
    app = Fastify();
    await app.register(errorHandlerPlugin);
    await app.register(cookie);
    await app.register(authenticatePlugin, {
      cookieName: 'fs_sid',
      clearCookieOptions: { path: '/' },
      clock: () => new Date(),
      stepUpWindowMs: 600_000,
      resolveSession: (token) =>
        Promise.resolve(
          token === SESSION_TOKEN
            ? {
                status: 'active' as const,
                session: {
                  id: 's1',
                  userId: 'u1',
                  role: 'user' as const,
                  csrfHash: sha256(CSRF_TOKEN),
                  reauthenticatedAt: new Date(),
                },
              }
            : { status: 'invalid' as const },
        ),
    });
    app.post('/write', { preHandler: app.authenticate }, () => ({ ok: true }));
    app.get('/read', { preHandler: app.authenticate }, () => ({ ok: true }));
    return app;
  }

  const write = async (headers: Record<string, string>) =>
    (await protectedApp()).inject({
      method: 'POST',
      url: '/write',
      cookies: { fs_sid: SESSION_TOKEN },
      headers,
      payload: {},
    });

  it('accepts the session token', async () => {
    expect((await write({ [CSRF_HEADER]: CSRF_TOKEN })).statusCode).toBe(200);
  });

  it.each([
    ['missing', {}],
    ['wrong', { [CSRF_HEADER]: 'not-the-token' }],
    ['empty', { [CSRF_HEADER]: '' }],
    ['the session cookie value instead', { [CSRF_HEADER]: SESSION_TOKEN }],
  ])('rejects a %s token with 403 CSRF_INVALID', async (_label, headers) => {
    const res = await write(headers);
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ error: { code: 'CSRF_INVALID' } });
  });

  it('checks the session before the token (no session → 401)', async () => {
    const res = await (
      await protectedApp()
    ).inject({
      method: 'POST',
      url: '/write',
      headers: { [CSRF_HEADER]: CSRF_TOKEN },
      payload: {},
    });
    expect(res.statusCode).toBe(401);
  });

  it('does not require the token on reads', async () => {
    const res = await (
      await protectedApp()
    ).inject({ method: 'GET', url: '/read', cookies: { fs_sid: SESSION_TOKEN } });
    expect(res.statusCode).toBe(200);
  });
});
