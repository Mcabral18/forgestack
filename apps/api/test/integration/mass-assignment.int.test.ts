import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { createDatabase } from '../../src/infrastructure/database/client.js';
import { relaxedRateLimits } from '../helpers/rate-limits.js';
import { createSessionClient, errorCode, TEST_PASSWORD } from '../helpers/session-client.js';

/**
 * Phase 4 acceptance criterion: mass assignment attempts are rejected by strict schemas, end to
 * end. Every body schema is strict (packages/shared/src/request-bodies.test.ts and the OpenAPI
 * test check them all); these are the attacks that matter most, through the real routes, with
 * proof that nothing changed.
 */
const config = loadConfig();
const app: FastifyInstance = buildApp({ config, rateLimitPolicy: relaxedRateLimits() });
const database = createDatabase({ connectionString: config.databaseUrl, poolMax: 2 });
const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 1 });
const client = createSessionClient({ app, db: database.db, now: () => new Date() });
const { call } = client;

beforeAll(async () => {
  await app.ready();
});
afterAll(async () => {
  await app.close();
  await database.close();
  await pool.end();
});

/** 400 because of an undeclared field (`unrecognized_keys` on the body), not another rule. */
function expectRejected(res: LightMyRequestResponse) {
  expect(res.statusCode).toBe(400);
  const body = res.json<{ error: { code: string; details?: { issue: string; path: string }[] } }>();
  expect(body.error.code).toBe('VALIDATION_FAILED');
  expect(body.error.details).toContainEqual({ path: 'body', issue: 'unrecognized_keys' });
}

describe('mass assignment (strict request bodies)', () => {
  it('register cannot choose a global role or pre-verify the email', async () => {
    const email = `m-${randomUUID()}@example.com`;
    for (const extra of [{ role: 'super_admin' }, { emailVerifiedAt: new Date().toISOString() }]) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/register',
        payload: { email, password: TEST_PASSWORD, displayName: 'Mallory', ...extra },
      });
      expectRejected(res);
    }
    const { rows } = await pool.query('SELECT 1 FROM app.users WHERE email = $1', [email]);
    expect(rows).toHaveLength(0);
  });

  it('login rejects unknown fields', async () => {
    const user = await client.signUp('Mallory');
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: user.email, password: TEST_PASSWORD, role: 'admin' },
    });
    expectRejected(res);
  });

  it('a profile update cannot change the role, email or id', async () => {
    const user = await client.signUp('Mallory');
    for (const extra of [
      { role: 'super_admin' },
      { email: 'x@example.com' },
      { id: randomUUID() },
    ]) {
      const res = await call(user, 'PATCH', '/me/profile', { displayName: 'M', ...extra });
      expectRejected(res);
    }
    const session = await call(user, 'GET', '/auth/session');
    expect(session.json<{ data: { user: unknown } }>().data.user).toMatchObject({
      id: user.id,
      email: user.email,
      displayName: 'Mallory',
      role: 'user',
    });
  });

  it('project bodies cannot set the owner, status or version', async () => {
    const owner = await client.signUp('Olga');
    const other = await client.signUp('Bruno');
    expectRejected(await call(owner, 'POST', '/projects', { name: 'P', ownerId: other.id }));
    expectRejected(await call(owner, 'POST', '/projects', { name: 'P', status: 'archived' }));

    const created = await call(owner, 'POST', '/projects', { name: 'P' });
    expect(created.statusCode).toBe(201);
    const project = created.json<{ data: { id: string; version: number } }>().data;
    expectRejected(
      await call(owner, 'PATCH', `/projects/${project.id}`, {
        name: 'Q',
        version: project.version,
        status: 'archived',
      }),
    );
    expectRejected(
      await call(owner, 'POST', `/projects/${project.id}/archive`, {
        version: project.version,
        name: 'Q',
      }),
    );

    const after = await call(owner, 'GET', `/projects/${project.id}`);
    expect(after.json<{ data: unknown }>().data).toMatchObject({
      name: 'P',
      status: 'active',
      version: project.version,
      role: 'owner',
    });
  });

  it('member bodies cannot grant owner or smuggle a user id', async () => {
    const owner = await client.signUp('Olga');
    const other = await client.signUp('Bruno');
    const project = (await call(owner, 'POST', '/projects', { name: 'P' })).json<{
      data: { id: string };
    }>().data;
    const members = `/projects/${project.id}/members`;

    const asOwner = await call(owner, 'POST', members, { email: other.email, role: 'owner' });
    expect(asOwner.statusCode).toBe(400);
    expectRejected(
      await call(owner, 'POST', members, { email: other.email, role: 'member', userId: owner.id }),
    );

    expect(
      (await call(owner, 'POST', members, { email: other.email, role: 'viewer' })).statusCode,
    ).toBe(201);
    expectRejected(
      await call(owner, 'PATCH', `${members}/${other.id}`, {
        role: 'member',
        projectId: randomUUID(),
      }),
    );
    expectRejected(
      await call(owner, 'POST', `/projects/${project.id}/transfer-ownership`, {
        userId: other.id,
        role: 'admin',
      }),
    );

    const list = await call(owner, 'GET', members);
    const roles = Object.fromEntries(
      list.json<{ data: { userId: string; role: string }[] }>().data.map((m) => [m.userId, m.role]),
    );
    expect(roles).toEqual({ [owner.id]: 'owner', [other.id]: 'viewer' });
    expect(errorCode(list)).toBeUndefined();
  });
});
