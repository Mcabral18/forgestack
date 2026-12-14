import type { FastifyInstance, HTTPMethods, LightMyRequestResponse } from 'fastify';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { loadConfig, type Config } from '../../src/config/env.js';
import { createDatabase } from '../../src/infrastructure/database/client.js';
import { deriveCsrfToken, STEP_UP_WINDOW_MS } from '../../src/modules/auth/index.js';
import { createPasswordHasher } from '../../src/modules/auth/password.js';
import { createUser, markEmailVerified } from '../../src/modules/users/index.js';
import { relaxedRateLimits } from '../helpers/rate-limits.js';

/**
 * Phase 4a: projects and members end to end on PostgreSQL and Redis. The core property is
 * object-level authorization: a non-member learns nothing (404), and each role can do exactly
 * what docs/ARCHITECTURE.md → Authorization model allows.
 */
const PASSWORD = 'correct horse battery staple';

let now = new Date();
const clock = () => now;
/** Moves the clock on, so rows created one after another get distinct timestamps. */
const tick = () => {
  now = new Date(now.getTime() + 1000);
};

const base = loadConfig();
const config: Config = {
  ...base,
  argon2: { memoryCost: 1024, timeCost: 1, parallelism: 1, maxConcurrency: 4 },
};
const app: FastifyInstance = buildApp({ config, clock, rateLimitPolicy: relaxedRateLimits() });
const database = createDatabase({ connectionString: base.databaseUrl, poolMax: 2 });
const pool = new pg.Pool({ connectionString: base.databaseUrl, max: 1 });
const hasher = createPasswordHasher({ ...config.argon2, maxConcurrency: 2 });

beforeAll(async () => {
  await app.ready();
});
afterAll(async () => {
  await app.close();
  await database.close();
  await pool.end();
});

// --- helpers ----------------------------------------------------------------------------------

type User = { id: string; email: string; cookie: string };

async function signUp(displayName: string): Promise<User> {
  const email = `p-${randomUUID()}@example.com`;
  const id = await createUser(database.db, {
    email,
    passwordHash: await hasher.hash(PASSWORD),
    displayName,
    now,
  });
  if (!id) throw new Error('user not created');
  await markEmailVerified(database.db, id, now);
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email, password: PASSWORD },
  });
  expect(res.statusCode).toBe(200);
  const cookie = res.cookies.find((c) => c.name === 'fs_sid')?.value;
  if (!cookie) throw new Error('no session cookie');
  return { id, email, cookie };
}

function call(
  user: User | null,
  method: HTTPMethods,
  url: string,
  payload?: object,
): Promise<LightMyRequestResponse> {
  return app.inject({
    method,
    url: `/api/v1${url}`,
    ...(payload ? { payload } : {}),
    ...(user
      ? {
          cookies: { fs_sid: user.cookie },
          headers: { 'x-csrf-token': deriveCsrfToken(user.cookie) },
        }
      : {}),
  });
}

type ProjectBody = { id: string; version: number; status: string; role: string; name: string };

async function createProject(owner: User, name = 'Apollo'): Promise<ProjectBody> {
  tick();
  const res = await call(owner, 'POST', '/projects', { name, description: 'Moon' });
  expect(res.statusCode).toBe(201);
  return res.json<{ data: ProjectBody }>().data;
}

async function addMember(actor: User, projectId: string, user: User, role: string) {
  tick();
  const res = await call(actor, 'POST', `/projects/${projectId}/members`, {
    email: user.email,
    role,
  });
  expect(res.statusCode).toBe(201);
}

const errorCode = (res: LightMyRequestResponse) =>
  res.json<{ error?: { code: string } }>().error?.code;

/** A comparable error body: the request id differs on every response. */
function bodyWithoutRequestId(res: LightMyRequestResponse) {
  const body = res.json<{ error?: { requestId?: string } }>();
  if (body.error) delete body.error.requestId;
  return body;
}

async function auditActions(projectId: string): Promise<string[]> {
  const { rows } = await pool.query<{ action: string }>(
    'SELECT action FROM app.audit_logs WHERE resource_id = $1 ORDER BY created_at, id',
    [projectId],
  );
  return rows.map((r) => r.action);
}

// --- tests ------------------------------------------------------------------------------------

describe('projects', () => {
  let owner: User;
  let admin: User;
  let member: User;
  let viewer: User;
  let stranger: User;

  beforeAll(async () => {
    [owner, admin, member, viewer, stranger] = await Promise.all([
      signUp('Owner'),
      signUp('Admin'),
      signUp('Member'),
      signUp('Viewer'),
      signUp('Stranger'),
    ]);
  });

  async function teamProject(): Promise<ProjectBody> {
    const project = await createProject(owner);
    await addMember(owner, project.id, admin, 'admin');
    await addMember(owner, project.id, member, 'member');
    await addMember(owner, project.id, viewer, 'viewer');
    return project;
  }

  it('needs a session', async () => {
    expect((await call(null, 'GET', '/projects')).statusCode).toBe(401);
    expect((await call(null, 'POST', '/projects', { name: 'x' })).statusCode).toBe(401);
  });

  it('creates a project owned by its creator, and audits it', async () => {
    const project = await createProject(owner);
    expect(project).toMatchObject({ name: 'Apollo', status: 'active', version: 1, role: 'owner' });

    const got = await call(owner, 'GET', `/projects/${project.id}`);
    expect(got.statusCode).toBe(200);
    expect(got.headers['cache-control']).toBe('no-store');
    expect(await auditActions(project.id)).toEqual(['project.create']);
  });

  it('rejects unknown fields and invalid input with 400', async () => {
    const extra = await call(owner, 'POST', '/projects', { name: 'x', ownerId: stranger.id });
    expect(extra.statusCode).toBe(400);
    const blank = await call(owner, 'POST', '/projects', { name: '   ' });
    expect(blank.statusCode).toBe(400);
    const badId = await call(owner, 'GET', '/projects/not-a-uuid');
    expect(badId.statusCode).toBe(400);
  });

  describe('non-members (IDOR)', () => {
    it('get 404 on every project endpoint, identical to a project that does not exist', async () => {
      const project = await teamProject();
      const missing = randomUUID();
      const endpoints: [HTTPMethods, string, object?][] = [
        ['GET', ''],
        ['PATCH', '', { name: 'Hijacked', version: 1 }],
        ['POST', '/archive', { version: 1 }],
        ['POST', '/restore', { version: 1 }],
        ['DELETE', ''],
        ['POST', '/transfer-ownership', { userId: stranger.id }],
        ['GET', '/members'],
        ['POST', '/members', { email: stranger.email, role: 'admin' }],
        ['PATCH', `/members/${member.id}`, { role: 'admin' }],
        ['DELETE', `/members/${member.id}`],
        ['DELETE', `/members/${stranger.id}`],
      ];
      for (const [method, path, payload] of endpoints) {
        const real = await call(stranger, method, `/projects/${project.id}${path}`, payload);
        const fake = await call(stranger, method, `/projects/${missing}${path}`, payload);
        expect({ method, path, status: real.statusCode }).toEqual({ method, path, status: 404 });
        expect(bodyWithoutRequestId(real)).toEqual(bodyWithoutRequestId(fake));
      }

      // Nothing changed, and the stranger's list does not show it.
      const got = await call(owner, 'GET', `/projects/${project.id}`);
      expect(got.json()).toMatchObject({ data: { name: 'Apollo', version: 1 } });
      const list = await call(stranger, 'GET', '/projects?limit=100');
      expect(list.json<{ data: { id: string }[] }>().data.map((p) => p.id)).not.toContain(
        project.id,
      );
    });
  });

  describe('roles', () => {
    it('lets owners and admins edit, and refuses members and viewers with 403', async () => {
      const project = await teamProject();
      for (const user of [member, viewer]) {
        const res = await call(user, 'PATCH', `/projects/${project.id}`, {
          name: 'Nope',
          version: 1,
        });
        expect(res.statusCode).toBe(403);
        expect(errorCode(res)).toBe('FORBIDDEN');
      }
      const ok = await call(admin, 'PATCH', `/projects/${project.id}`, {
        name: 'Artemis',
        version: 1,
      });
      expect(ok.statusCode).toBe(200);
      expect(ok.json()).toMatchObject({ data: { name: 'Artemis', version: 2, role: 'admin' } });
    });

    it('keeps archive, delete and transfer for the owner', async () => {
      const project = await teamProject();
      const archive = await call(admin, 'POST', `/projects/${project.id}/archive`, { version: 1 });
      expect(archive.statusCode).toBe(403);
      const del = await call(admin, 'DELETE', `/projects/${project.id}`);
      expect(del.statusCode).toBe(403);
      const transfer = await call(admin, 'POST', `/projects/${project.id}/transfer-ownership`, {
        userId: admin.id,
      });
      expect(transfer.statusCode).toBe(403);
    });

    it('lets admins manage members up to their own role, never the owner', async () => {
      const project = await teamProject();
      const extra = await signUp('Extra');

      expect(
        (
          await call(member, 'POST', `/projects/${project.id}/members`, {
            email: extra.email,
            role: 'viewer',
          })
        ).statusCode,
      ).toBe(403);
      await addMember(admin, project.id, extra, 'admin');

      const promote = await call(admin, 'PATCH', `/projects/${project.id}/members/${viewer.id}`, {
        role: 'member',
      });
      expect(promote.statusCode).toBe(200);
      expect(promote.json()).toMatchObject({ data: { userId: viewer.id, role: 'member' } });

      const touchOwner = await call(admin, 'PATCH', `/projects/${project.id}/members/${owner.id}`, {
        role: 'viewer',
      });
      expect(touchOwner.statusCode).toBe(422);
      const removeOwner = await call(
        admin,
        'DELETE',
        `/projects/${project.id}/members/${owner.id}`,
      );
      expect(removeOwner.statusCode).toBe(422);

      const makeOwner = await call(owner, 'PATCH', `/projects/${project.id}/members/${admin.id}`, {
        role: 'owner',
      });
      expect(makeOwner.statusCode).toBe(400); // only by transfer

      const removed = await call(admin, 'DELETE', `/projects/${project.id}/members/${extra.id}`);
      expect(removed.statusCode).toBe(204);
      expect((await call(extra, 'GET', `/projects/${project.id}`)).statusCode).toBe(404);
    });

    it('shows member emails only to owners and admins', async () => {
      const project = await teamProject();
      const emailsSeenBy = async (user: User) =>
        (await call(user, 'GET', `/projects/${project.id}/members`))
          .json<{ data: { email: string | null }[] }>()
          .data.map((m) => m.email);

      expect(await emailsSeenBy(admin)).toContain(member.email);
      for (const user of [member, viewer]) {
        expect(new Set(await emailsSeenBy(user))).toEqual(new Set([null]));
      }
    });
  });

  describe('members', () => {
    it('adds only active, verified users, once', async () => {
      const project = await createProject(owner);
      const unknown = await call(owner, 'POST', `/projects/${project.id}/members`, {
        email: `nobody-${randomUUID()}@example.com`,
        role: 'member',
      });
      expect(unknown.statusCode).toBe(404);

      const unverifiedEmail = `u-${randomUUID()}@example.com`;
      await createUser(database.db, {
        email: unverifiedEmail,
        passwordHash: await hasher.hash(PASSWORD),
        displayName: 'Unverified',
        now,
      });
      const unverified = await call(owner, 'POST', `/projects/${project.id}/members`, {
        email: unverifiedEmail,
        role: 'member',
      });
      expect(unverified.statusCode).toBe(404);

      await addMember(owner, project.id, member, 'member');
      const again = await call(owner, 'POST', `/projects/${project.id}/members`, {
        email: member.email,
        role: 'viewer',
      });
      expect(again.statusCode).toBe(409);
      expect(errorCode(again)).toBe('CONFLICT');
    });

    it('lets a member leave, but not the owner', async () => {
      const project = await teamProject();
      const ownerLeaves = await call(
        owner,
        'DELETE',
        `/projects/${project.id}/members/${owner.id}`,
      );
      expect(ownerLeaves.statusCode).toBe(422);
      expect(errorCode(ownerLeaves)).toBe('BUSINESS_RULE_VIOLATION');

      const leaves = await call(viewer, 'DELETE', `/projects/${project.id}/members/${viewer.id}`);
      expect(leaves.statusCode).toBe(204);
      expect((await call(viewer, 'GET', `/projects/${project.id}`)).statusCode).toBe(404);
    });

    it('pages through members in join order', async () => {
      const project = await teamProject();
      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const query: string = cursor ? `&cursor=${cursor}` : '';
        const res = await call(owner, 'GET', `/projects/${project.id}/members?limit=3${query}`);
        expect(res.statusCode).toBe(200);
        const body = res.json<{
          data: { userId: string }[];
          meta: { pagination: { nextCursor: string | null } };
        }>();
        seen.push(...body.data.map((m) => m.userId));
        cursor = body.meta.pagination.nextCursor;
      } while (cursor);
      expect(seen).toEqual([owner.id, admin.id, member.id, viewer.id]);
    });
  });

  describe('optimistic concurrency', () => {
    it('answers 409 VERSION_CONFLICT to a write based on a stale version', async () => {
      const project = await teamProject();
      const first = await call(owner, 'PATCH', `/projects/${project.id}`, {
        description: 'v2',
        version: 1,
      });
      expect(first.statusCode).toBe(200);
      const stale = await call(admin, 'PATCH', `/projects/${project.id}`, {
        name: 'Lost update',
        version: 1,
      });
      expect(stale.statusCode).toBe(409);
      expect(errorCode(stale)).toBe('VERSION_CONFLICT');

      const got = await call(owner, 'GET', `/projects/${project.id}`);
      expect(got.json()).toMatchObject({ data: { name: 'Apollo', description: 'v2', version: 2 } });
    });

    it('keeps exactly one owner when two transfers race', async () => {
      const project = await teamProject();
      const results = await Promise.all([
        call(owner, 'POST', `/projects/${project.id}/transfer-ownership`, { userId: admin.id }),
        call(owner, 'POST', `/projects/${project.id}/transfer-ownership`, { userId: member.id }),
      ]);
      expect(results.map((r) => r.statusCode).sort()).toEqual([200, 403]);

      const { rows } = await pool.query<{ user_id: string }>(
        "SELECT user_id FROM app.project_members WHERE project_id = $1 AND role = 'owner'",
        [project.id],
      );
      expect(rows).toHaveLength(1);
    });
  });

  describe('archive', () => {
    it('makes the project read-only until it is restored', async () => {
      const project = await teamProject();
      const archived = await call(owner, 'POST', `/projects/${project.id}/archive`, {
        version: 1,
      });
      expect(archived.statusCode).toBe(200);
      expect(archived.json()).toMatchObject({ data: { status: 'archived', version: 2 } });

      const edit = await call(owner, 'PATCH', `/projects/${project.id}`, {
        name: 'x',
        version: 2,
      });
      expect(edit.statusCode).toBe(422);
      const add = await call(owner, 'POST', `/projects/${project.id}/members`, {
        email: stranger.email,
        role: 'viewer',
      });
      expect(add.statusCode).toBe(422);
      const again = await call(owner, 'POST', `/projects/${project.id}/archive`, { version: 2 });
      expect(again.statusCode).toBe(422);

      const active = await call(owner, 'GET', '/projects?limit=100');
      expect(active.json<{ data: { id: string }[] }>().data.map((p) => p.id)).not.toContain(
        project.id,
      );
      const archivedList = await call(owner, 'GET', '/projects?status=archived&limit=100');
      expect(archivedList.json<{ data: { id: string }[] }>().data.map((p) => p.id)).toContain(
        project.id,
      );

      const restored = await call(owner, 'POST', `/projects/${project.id}/restore`, {
        version: 2,
      });
      expect(restored.statusCode).toBe(200);
      expect(restored.json()).toMatchObject({ data: { status: 'active', version: 3 } });
      expect(await auditActions(project.id)).toEqual(
        expect.arrayContaining(['project.archive', 'project.restore']),
      );
    });
  });

  describe('transfer and delete', () => {
    it('hands ownership over; the old owner becomes an admin', async () => {
      const project = await teamProject();
      const res = await call(owner, 'POST', `/projects/${project.id}/transfer-ownership`, {
        userId: member.id,
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ data: { role: 'admin' } });

      const asNewOwner = await call(member, 'GET', `/projects/${project.id}`);
      expect(asNewOwner.json()).toMatchObject({ data: { role: 'owner' } });
      const asOldOwner = await call(owner, 'GET', `/projects/${project.id}`);
      expect(asOldOwner.json()).toMatchObject({ data: { role: 'admin' } });

      const toStranger = await call(member, 'POST', `/projects/${project.id}/transfer-ownership`, {
        userId: stranger.id,
      });
      expect(toStranger.statusCode).toBe(404);
    });

    it('deletes only after a recent step-up, and audits it', async () => {
      const project = await teamProject();
      now = new Date(now.getTime() + STEP_UP_WINDOW_MS + 1000);

      const stale = await call(owner, 'DELETE', `/projects/${project.id}`);
      expect(stale.statusCode).toBe(403);
      expect(errorCode(stale)).toBe('REAUTH_REQUIRED');

      const step = await call(owner, 'POST', '/auth/reauthenticate', { password: PASSWORD });
      expect(step.statusCode).toBe(204);
      const del = await call(owner, 'DELETE', `/projects/${project.id}`);
      expect(del.statusCode).toBe(204);

      expect((await call(owner, 'GET', `/projects/${project.id}`)).statusCode).toBe(404);
      const { rows } = await pool.query('SELECT 1 FROM app.project_members WHERE project_id = $1', [
        project.id,
      ]);
      expect(rows).toHaveLength(0);
      expect((await auditActions(project.id)).at(-1)).toBe('project.delete');
    });
  });

  describe('listing', () => {
    it('pages through my projects newest first, with an opaque cursor', async () => {
      const solo = await signUp('Solo');
      const created = [];
      for (const name of ['One', 'Two', 'Three']) created.push(await createProject(solo, name));

      const first = await call(solo, 'GET', '/projects?limit=2');
      const firstBody = first.json<{
        data: { name: string }[];
        meta: { pagination: { nextCursor: string; hasMore: boolean } };
      }>();
      expect(firstBody.data.map((p) => p.name)).toEqual(['Three', 'Two']);
      expect(firstBody.meta.pagination.hasMore).toBe(true);

      const second = await call(
        solo,
        'GET',
        `/projects?limit=2&cursor=${firstBody.meta.pagination.nextCursor}`,
      );
      expect(second.json()).toMatchObject({
        data: [{ name: 'One' }],
        meta: { pagination: { hasMore: false, nextCursor: null } },
      });

      const bad = await call(solo, 'GET', '/projects?cursor=garbage');
      expect(bad.statusCode).toBe(400);
      expect(errorCode(bad)).toBe('INVALID_CURSOR');
      const tooMany = await call(solo, 'GET', '/projects?limit=101');
      expect(tooMany.statusCode).toBe(400);
    });
  });
});
