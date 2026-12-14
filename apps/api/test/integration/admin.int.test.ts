import type { FastifyInstance, HTTPMethods } from 'fastify';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { loadConfig, type Config } from '../../src/config/env.js';
import { createDatabase } from '../../src/infrastructure/database/client.js';
import { relaxedRateLimits } from '../helpers/rate-limits.js';
import { createSessionClient, errorCode, type TestUser } from '../helpers/session-client.js';

/**
 * Phase 4d: the admin area. Only global admins (and super admins) get in; they see accounts and
 * the audit trail but no project content; every admin read is itself audited.
 */
const base = loadConfig();
const config: Config = {
  ...base,
  argon2: { memoryCost: 1024, timeCost: 1, parallelism: 1, maxConcurrency: 4 },
};
// Real time: audit entries are timestamped by the database.
const app: FastifyInstance = buildApp({ config, rateLimitPolicy: relaxedRateLimits() });
const database = createDatabase({ connectionString: base.databaseUrl, poolMax: 2 });
const pool = new pg.Pool({ connectionString: base.databaseUrl, max: 1 });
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

/** Promotes before signing in, so the session carries the role. */
async function signUpAs(role: 'admin' | 'super_admin', displayName: string): Promise<TestUser> {
  const user = await client.signUp(displayName);
  await pool.query('UPDATE app.users SET role = $1 WHERE id = $2', [role, user.id]);
  return { ...user, cookie: await client.login(user.email) };
}

type Page<T> = { data: T[]; meta: { pagination: { nextCursor: string | null } } };

async function pageAll<T extends { id: string }>(user: TestUser, url: string): Promise<T[]> {
  const items: T[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < 50; i += 1) {
    const sep = url.includes('?') ? '&' : '?';
    const res = await call(user, 'GET', `${url}${cursor ? `${sep}cursor=${cursor}` : ''}`);
    expect(res.statusCode).toBe(200);
    const body = res.json<Page<T>>();
    items.push(...body.data);
    cursor = body.meta.pagination.nextCursor;
    if (!cursor) break;
  }
  return items;
}

describe('admin', () => {
  let admin: TestUser;
  let superAdmin: TestUser;
  let user: TestUser;

  beforeAll(async () => {
    [admin, superAdmin, user] = await Promise.all([
      signUpAs('admin', 'Admin'),
      signUpAs('super_admin', 'Root'),
      client.signUp('Regular'),
    ]);
  });

  it('refuses every admin route to a regular user (403), and lets admins in', async () => {
    const routes = [...app.routeAuth.keys()].filter((key) => key.includes(' /api/v1/admin/'));
    expect(routes.length).toBeGreaterThanOrEqual(4); // GET and HEAD of each
    for (const key of routes) {
      const [method, url] = key.split(' ') as [HTTPMethods, string];
      const res = await call(user, method, url.replace('/api/v1', ''));
      expect({ key, status: res.statusCode }).toEqual({ key, status: 403 });
      if (method === 'GET') expect(errorCode(res)).toBe('FORBIDDEN');
      for (const allowed of [admin, superAdmin]) {
        const ok = await call(allowed, method, url.replace('/api/v1', ''));
        expect({ key, status: ok.statusCode }).toEqual({ key, status: 200 });
      }
    }
  });

  it('does not open project content to admins (least privilege)', async () => {
    const created = await call(user, 'POST', '/projects', { name: 'Private' });
    const projectId = created.json<{ data: { id: string } }>().data.id;
    expect((await call(admin, 'GET', `/projects/${projectId}`)).statusCode).toBe(404);
    expect((await call(superAdmin, 'GET', `/projects/${projectId}/tasks`)).statusCode).toBe(404);
  });

  describe('users', () => {
    it('searches email and name (wildcards literal), filters, and pages every match once', async () => {
      const tag = randomUUID().slice(0, 8);
      const created = [];
      for (let i = 0; i < 5; i += 1) created.push(await client.signUp(`Tag${tag} ${i}`));
      const percent = await client.signUp(`100% ${tag}`);

      const listed = await pageAll<{ id: string; email: string }>(
        admin,
        `/admin/users?limit=2&q=TAG${tag}`,
      );
      expect(listed.map((u) => u.id)).toEqual(created.map((u) => u.id).reverse());

      const literal = await pageAll<{ id: string }>(
        admin,
        `/admin/users?q=${encodeURIComponent(`% ${tag}`)}`,
      );
      expect(literal.map((u) => u.id)).toEqual([percent.id]);

      const byEmail = await pageAll<{ id: string }>(
        admin,
        `/admin/users?q=${created[0]?.email ?? ''}`,
      );
      expect(byEmail.map((u) => u.id)).toEqual([created[0]?.id]);

      const supers = await pageAll<{ id: string; role: string }>(
        admin,
        '/admin/users?role=super_admin&limit=100',
      );
      expect(supers.map((u) => u.id)).toContain(superAdmin.id);
      expect(new Set(supers.map((u) => u.role))).toEqual(new Set(['super_admin']));
    });

    it('never returns password hashes or session data', async () => {
      const res = await call(admin, 'GET', `/admin/users?q=${encodeURIComponent(user.email)}`);
      const raw = res.body;
      expect(raw).toContain(user.email);
      expect(raw).not.toMatch(/argon2|password|csrf|token/i);
      expect(res.json<{ data: object[] }>().data[0]).toEqual({
        id: user.id,
        email: user.email,
        displayName: 'Regular',
        role: 'user',
        status: 'active',
        emailVerifiedAt: expect.any(String) as string,
        createdAt: expect.any(String) as string,
      });
    });
  });

  describe('audit log', () => {
    it('filters by actor, action (exact or prefix), resource and time, and pages exactly', async () => {
      const start = new Date().toISOString();
      const actor = await client.signUp('Audited');
      const projectIds: string[] = [];
      for (const name of ['A', 'B', 'C', 'D', 'E']) {
        const res = await call(actor, 'POST', '/projects', { name });
        projectIds.push(res.json<{ data: { id: string } }>().data.id);
      }
      await call(actor, 'PATCH', `/projects/${projectIds[0] ?? ''}`, { name: 'A2', version: 1 });

      type Entry = {
        id: string;
        action: string;
        actor: { id: string; email: string } | null;
        resourceId: string | null;
        createdAt: string;
      };
      const mine = await pageAll<Entry>(admin, `/admin/audit-logs?actorId=${actor.id}&limit=100`);
      expect(mine.map((e) => e.action)).toEqual([
        'project.update',
        'project.create',
        'project.create',
        'project.create',
        'project.create',
        'project.create',
        'auth.login.success',
      ]);
      expect(mine[0]?.actor).toEqual({ id: actor.id, email: actor.email, displayName: 'Audited' });
      expect(mine[0]?.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/);

      // Page size 1: same rows, same order (microsecond timestamps survive the cursor).
      const oneByOne = await pageAll<Entry>(admin, `/admin/audit-logs?actorId=${actor.id}&limit=1`);
      expect(oneByOne.map((e) => e.id)).toEqual(mine.map((e) => e.id));

      const creates = await pageAll<Entry>(
        admin,
        `/admin/audit-logs?actorId=${actor.id}&action=project.create&limit=100`,
      );
      expect(creates).toHaveLength(5);
      const projectActions = await pageAll<Entry>(
        admin,
        `/admin/audit-logs?actorId=${actor.id}&action=project.&limit=100`,
      );
      expect(projectActions).toHaveLength(6);

      const resource = await pageAll<Entry>(
        admin,
        `/admin/audit-logs?resourceType=project&resourceId=${projectIds[0] ?? ''}`,
      );
      expect(resource.map((e) => e.action)).toEqual(['project.update', 'project.create']);

      const window = await pageAll<Entry>(
        admin,
        `/admin/audit-logs?actorId=${actor.id}&from=${start}&to=${mine[1]?.createdAt ?? ''}`,
      );
      expect(window.map((e) => e.id)).toEqual(mine.slice(2).map((e) => e.id));
    });

    it('records each admin read, with the filters used but not their values', async () => {
      const secretTerm = `needle-${randomUUID()}@example.com`;
      await call(superAdmin, 'GET', `/admin/users?q=${secretTerm}&role=user`);
      const res = await call(
        superAdmin,
        'GET',
        `/admin/audit-logs?actorId=${superAdmin.id}&action=admin.&limit=5`,
      );
      const entries = res.json<{ data: { action: string; metadata: unknown }[] }>().data;
      // The viewer's own read is recorded before the query, so it is the newest entry.
      expect(entries[0]).toMatchObject({
        action: 'admin.audit.list',
        metadata: { filters: ['action', 'actorId'], page: 'first' },
      });
      expect(entries[1]).toMatchObject({
        action: 'admin.user.list',
        metadata: { filters: ['q', 'role'], page: 'first' },
      });
      expect(JSON.stringify(entries)).not.toContain(secretTerm);
    });

    it('rejects a forged cursor', async () => {
      const forged = Buffer.from(
        JSON.stringify({ createdAt: '2026-01-01', id: randomUUID() }),
      ).toString('base64url');
      const res = await call(admin, 'GET', `/admin/audit-logs?cursor=${forged}`);
      expect(res.statusCode).toBe(400);
      expect(errorCode(res)).toBe('INVALID_CURSOR');
    });
  });
});
