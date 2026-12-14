import type { FastifyInstance, HTTPMethods } from 'fastify';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { relaxedRateLimits } from '../helpers/rate-limits.js';

/**
 * Deny by default, checked against the real route table: the only /api/v1 routes that work
 * without a session are the ones listed here, and every other route answers 401 to an anonymous
 * request. A new public route has to be added to this list on purpose.
 */
const PUBLIC_ROUTES: Record<string, 'none' | 'optional'> = {
  'POST /api/v1/auth/register': 'none',
  'POST /api/v1/auth/verify-email': 'none',
  'POST /api/v1/auth/verify-email/resend': 'none',
  'POST /api/v1/auth/password-reset/request': 'none',
  'POST /api/v1/auth/password-reset/confirm': 'none',
  'POST /api/v1/auth/login': 'none',
  'POST /api/v1/auth/email-change/confirm': 'none',
  'POST /api/v1/auth/logout': 'optional',
};

const app: FastifyInstance = buildApp({
  config: loadConfig(),
  rateLimitPolicy: relaxedRateLimits(),
});

beforeAll(async () => {
  await app.ready();
});
afterAll(async () => {
  await app.close();
});

describe('route authentication table', () => {
  it('opts out of authentication only on the reviewed public routes', () => {
    const optedOut = Object.fromEntries(
      [...app.routeAuth].filter(([, auth]) => auth !== 'required'),
    );
    expect(optedOut).toEqual(PUBLIC_ROUTES);
  });

  it('covers the project routes', () => {
    expect(app.routeAuth.get('GET /api/v1/projects')).toBe('required');
    expect(app.routeAuth.get('DELETE /api/v1/projects/:projectId')).toBe('required');
  });

  it('answers 401 to an anonymous request on every other route, HEAD included', async () => {
    const required = [...app.routeAuth].filter(([, auth]) => auth === 'required');
    expect(required.length).toBeGreaterThan(10);
    for (const [key] of required) {
      const [method, url] = key.split(' ') as [HTTPMethods, string];
      const res = await app.inject({
        method,
        url: url.replace(/:[A-Za-z]+/g, randomUUID()),
        ...(method === 'GET' || method === 'HEAD'
          ? {}
          : { headers: { 'content-type': 'application/json' }, payload: '{}' }),
      });
      expect({ key, status: res.statusCode }).toEqual({ key, status: 401 });
    }
  });
});
