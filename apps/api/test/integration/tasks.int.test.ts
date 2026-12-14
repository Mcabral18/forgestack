import { listTasksQuerySchema } from '@forgestack/shared';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { FastifyInstance, HTTPMethods, LightMyRequestResponse } from 'fastify';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { loadConfig, type Config } from '../../src/config/env.js';
import { createDatabase } from '../../src/infrastructure/database/client.js';
import * as schema from '../../src/infrastructure/database/schema/index.js';
import { deriveCsrfToken } from '../../src/modules/auth/index.js';
import { createPasswordHasher } from '../../src/modules/auth/password.js';
import { createTaskService } from '../../src/modules/tasks/index.js';
import { createUser, markEmailVerified } from '../../src/modules/users/index.js';
import { encodeCursor } from '../../src/shared/cursor.js';
import { relaxedRateLimits } from '../helpers/rate-limits.js';

/**
 * Phase 4b: tasks end to end on PostgreSQL and Redis. Object-level authorization (a non-member
 * learns nothing), the role matrix, assignee rules, optimistic concurrency, filters, search,
 * every sort order with keyset pagination, and a bounded number of queries per page.
 */
const PASSWORD = 'correct horse battery staple';

let now = new Date('2026-06-01T09:00:00Z');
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
const pool = new pg.Pool({ connectionString: base.databaseUrl, max: 2 });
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
  const email = `t-${randomUUID()}@example.com`;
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
  user: User,
  method: HTTPMethods,
  url: string,
  payload?: object,
): Promise<LightMyRequestResponse> {
  return app.inject({
    method,
    url: `/api/v1${url}`,
    ...(payload ? { payload } : {}),
    cookies: { fs_sid: user.cookie },
    headers: { 'x-csrf-token': deriveCsrfToken(user.cookie) },
  });
}

type TaskBody = {
  id: string;
  title: string;
  status: string;
  priority: number;
  dueDate: string | null;
  version: number;
  createdAt: string;
  createdBy: string | null;
  assignee: { id: string; displayName: string } | null;
};

async function createProject(owner: User): Promise<string> {
  tick();
  const res = await call(owner, 'POST', '/projects', { name: 'Board' });
  expect(res.statusCode).toBe(201);
  return res.json<{ data: { id: string } }>().data.id;
}

async function addMember(owner: User, projectId: string, user: User, role: string) {
  tick();
  const res = await call(owner, 'POST', `/projects/${projectId}/members`, {
    email: user.email,
    role,
  });
  expect(res.statusCode).toBe(201);
}

async function createTask(user: User, projectId: string, body: object = {}): Promise<TaskBody> {
  tick();
  const res = await call(user, 'POST', `/projects/${projectId}/tasks`, { title: 'Task', ...body });
  expect(res.statusCode).toBe(201);
  return res.json<{ data: TaskBody }>().data;
}

async function listIds(user: User, projectId: string, query = ''): Promise<string[]> {
  const res = await call(user, 'GET', `/projects/${projectId}/tasks?limit=100${query}`);
  expect(res.statusCode).toBe(200);
  return res.json<{ data: { id: string }[] }>().data.map((t) => t.id);
}

const errorCode = (res: LightMyRequestResponse) =>
  res.json<{ error?: { code: string } }>().error?.code;

function bodyWithoutRequestId(res: LightMyRequestResponse) {
  const body = res.json<{ error?: { requestId?: string } }>();
  if (body.error) delete body.error.requestId;
  return body;
}

// --- tests ------------------------------------------------------------------------------------

describe('tasks', () => {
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

  async function teamProject(): Promise<string> {
    const projectId = await createProject(owner);
    await addMember(owner, projectId, admin, 'admin');
    await addMember(owner, projectId, member, 'member');
    await addMember(owner, projectId, viewer, 'viewer');
    return projectId;
  }

  it('creates a task with defaults, a Location header and an audit entry', async () => {
    const projectId = await teamProject();
    tick();
    const res = await call(member, 'POST', `/projects/${projectId}/tasks`, {
      title: 'Write the spec',
      description: 'Scope and <b>risks</b>',
    });
    expect(res.statusCode).toBe(201);
    const task = res.json<{ data: TaskBody & { description: string } }>().data;
    expect(res.headers['location']).toBe(`/api/v1/tasks/${task.id}`);
    expect(task).toMatchObject({
      title: 'Write the spec',
      description: 'Scope and <b>risks</b>',
      status: 'todo',
      priority: 1,
      assignee: null,
      dueDate: null,
      version: 1,
      createdBy: member.id,
    });
    const { rows } = await pool.query<{ action: string }>(
      'SELECT action FROM app.audit_logs WHERE resource_id = $1',
      [task.id],
    );
    expect(rows.map((r) => r.action)).toEqual(['task.create']);
  });

  it('rejects fields the client must not set (mass assignment)', async () => {
    const projectId = await teamProject();
    for (const extra of [{ createdBy: stranger.id }, { projectId: randomUUID() }, { version: 9 }]) {
      const res = await call(owner, 'POST', `/projects/${projectId}/tasks`, {
        title: 'x',
        ...extra,
      });
      expect(res.statusCode).toBe(400);
    }
  });

  describe('non-members (IDOR)', () => {
    it('get the same 404 as for things that do not exist, and change nothing', async () => {
      const projectId = await teamProject();
      const task = await createTask(owner, projectId, { title: 'Secret' });
      const cases: [HTTPMethods, string, string, object?][] = [
        ['GET', `/projects/${projectId}/tasks`, `/projects/${randomUUID()}/tasks`],
        ['POST', `/projects/${projectId}/tasks`, `/projects/${randomUUID()}/tasks`, { title: 'x' }],
        ['GET', `/tasks/${task.id}`, `/tasks/${randomUUID()}`],
        ['PATCH', `/tasks/${task.id}`, `/tasks/${randomUUID()}`, { title: 'Pwned', version: 1 }],
        ['DELETE', `/tasks/${task.id}`, `/tasks/${randomUUID()}`],
      ];
      for (const [method, real, missing, payload] of cases) {
        const a = await call(stranger, method, real, payload);
        const b = await call(stranger, method, missing, payload);
        expect({ method, real, status: a.statusCode }).toEqual({ method, real, status: 404 });
        expect(bodyWithoutRequestId(a)).toEqual(bodyWithoutRequestId(b));
      }
      const after = await call(owner, 'GET', `/tasks/${task.id}`);
      expect(after.json()).toMatchObject({ data: { title: 'Secret', version: 1 } });
    });
  });

  describe('roles', () => {
    it('lets viewers read but not write', async () => {
      const projectId = await teamProject();
      const task = await createTask(owner, projectId);
      expect((await call(viewer, 'GET', `/tasks/${task.id}`)).statusCode).toBe(200);
      expect(await listIds(viewer, projectId)).toEqual([task.id]);

      const create = await call(viewer, 'POST', `/projects/${projectId}/tasks`, { title: 'x' });
      const edit = await call(viewer, 'PATCH', `/tasks/${task.id}`, { status: 'done', version: 1 });
      const del = await call(viewer, 'DELETE', `/tasks/${task.id}`);
      for (const res of [create, edit, del]) {
        expect(res.statusCode).toBe(403);
        expect(errorCode(res)).toBe('FORBIDDEN');
      }
    });

    it('lets members delete only their own tasks; owners and admins delete any', async () => {
      const projectId = await teamProject();
      const mine = await createTask(member, projectId);
      const theirs = await createTask(admin, projectId);
      const another = await createTask(member, projectId);

      expect((await call(member, 'DELETE', `/tasks/${theirs.id}`)).statusCode).toBe(403);
      expect((await call(member, 'DELETE', `/tasks/${mine.id}`)).statusCode).toBe(204);
      expect((await call(admin, 'DELETE', `/tasks/${another.id}`)).statusCode).toBe(204);
      expect((await call(owner, 'DELETE', `/tasks/${theirs.id}`)).statusCode).toBe(204);
      expect(await listIds(owner, projectId)).toEqual([]);
    });

    it('lets members edit any task of the project', async () => {
      const projectId = await teamProject();
      const task = await createTask(admin, projectId);
      const res = await call(member, 'PATCH', `/tasks/${task.id}`, {
        status: 'in_progress',
        priority: 3,
        version: 1,
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({
        data: { status: 'in_progress', priority: 3, version: 2, title: 'Task' },
      });
    });
  });

  describe('assignee', () => {
    it('must be a member of the project', async () => {
      const projectId = await teamProject();
      const outsider = await call(owner, 'POST', `/projects/${projectId}/tasks`, {
        title: 'x',
        assigneeId: stranger.id,
      });
      expect(outsider.statusCode).toBe(422);
      expect(errorCode(outsider)).toBe('BUSINESS_RULE_VIOLATION');

      const task = await createTask(owner, projectId, { assigneeId: member.id });
      expect(task.assignee).toEqual({ id: member.id, displayName: 'Member' });

      const move = await call(owner, 'PATCH', `/tasks/${task.id}`, {
        assigneeId: stranger.id,
        version: 1,
      });
      expect(move.statusCode).toBe(422);

      const clear = await call(owner, 'PATCH', `/tasks/${task.id}`, {
        assigneeId: null,
        version: 1,
      });
      expect(clear.json()).toMatchObject({ data: { assignee: null, version: 2 } });
    });

    it('is cleared when the assignee leaves the project', async () => {
      const projectId = await teamProject();
      const task = await createTask(owner, projectId, { assigneeId: viewer.id });
      const leave = await call(viewer, 'DELETE', `/projects/${projectId}/members/${viewer.id}`);
      expect(leave.statusCode).toBe(204);
      const after = await call(owner, 'GET', `/tasks/${task.id}`);
      expect(after.json()).toMatchObject({ data: { assignee: null } });
    });

    it('is enforced by the database too (composite foreign key)', async () => {
      const projectId = await teamProject();
      const task = await createTask(owner, projectId);
      await expect(
        pool.query('UPDATE app.tasks SET assignee_id = $1 WHERE id = $2', [stranger.id, task.id]),
      ).rejects.toMatchObject({ code: '23503' });
    });
  });

  describe('optimistic concurrency', () => {
    it('answers 409 to a write based on a stale version', async () => {
      const projectId = await teamProject();
      const task = await createTask(owner, projectId);
      const first = await call(member, 'PATCH', `/tasks/${task.id}`, {
        status: 'done',
        version: 1,
      });
      expect(first.statusCode).toBe(200);
      const stale = await call(admin, 'PATCH', `/tasks/${task.id}`, { title: 'Lost', version: 1 });
      expect(stale.statusCode).toBe(409);
      expect(errorCode(stale)).toBe('VERSION_CONFLICT');
      const after = await call(owner, 'GET', `/tasks/${task.id}`);
      expect(after.json()).toMatchObject({ data: { title: 'Task', status: 'done', version: 2 } });
    });
  });

  describe('archived project', () => {
    it('keeps its tasks readable but not writable', async () => {
      const projectId = await teamProject();
      const task = await createTask(member, projectId);
      const archive = await call(owner, 'POST', `/projects/${projectId}/archive`, { version: 1 });
      expect(archive.statusCode).toBe(200);

      expect(await listIds(member, projectId)).toEqual([task.id]);
      const writes = [
        await call(member, 'POST', `/projects/${projectId}/tasks`, { title: 'x' }),
        await call(member, 'PATCH', `/tasks/${task.id}`, { status: 'done', version: 1 }),
        await call(member, 'DELETE', `/tasks/${task.id}`),
      ];
      for (const res of writes) expect(res.statusCode).toBe(422);
    });
  });

  describe('filters and search', () => {
    it('filters by status, assignee, priority and due range, and searches text', async () => {
      const projectId = await teamProject();
      const a = await createTask(owner, projectId, {
        title: 'Launch rocket',
        status: 'in_progress',
        assigneeId: member.id,
        priority: 3,
        dueDate: '2026-07-10',
      });
      const b = await createTask(owner, projectId, {
        title: 'Order fuel',
        description: 'Liquid oxygen for the launch',
        status: 'todo',
        dueDate: '2026-07-20',
      });
      const c = await createTask(owner, projectId, { title: 'Retro', status: 'done' });

      const set = async (query: string) => new Set(await listIds(owner, projectId, query));
      expect(await set('&status=todo,in_progress')).toEqual(new Set([a.id, b.id]));
      expect(await set('&status=done')).toEqual(new Set([c.id]));
      expect(await set(`&assigneeId=${member.id}`)).toEqual(new Set([a.id]));
      expect(await set('&assigneeId=none')).toEqual(new Set([b.id, c.id]));
      expect(await set('&priority=3')).toEqual(new Set([a.id]));
      expect(await set('&dueFrom=2026-07-15')).toEqual(new Set([b.id]));
      expect(await set('&dueFrom=2026-07-01&dueTo=2026-07-10')).toEqual(new Set([a.id]));
      expect(await set('&q=launch')).toEqual(new Set([a.id, b.id])); // title and description
      expect(await set('&q=oxygen%20-rocket')).toEqual(new Set([b.id])); // web search syntax
      expect(await set(`&q=${encodeURIComponent("'); drop table tasks; --")}`)).toEqual(new Set());
    });

    it('rejects filters outside the allowlist', async () => {
      const projectId = await teamProject();
      for (const query of ['&status=blocked', '&sort=title', '&orderBy=id', '&priority=9']) {
        const res = await call(owner, 'GET', `/projects/${projectId}/tasks?${query.slice(1)}`);
        expect({ query, status: res.statusCode }).toEqual({ query, status: 400 });
      }
    });
  });

  describe('sorting and keyset pagination', () => {
    let projectId: string;
    let all: TaskBody[];

    beforeAll(async () => {
      projectId = await teamProject();
      const specs = [
        { priority: 2, dueDate: '2026-08-03' },
        { priority: 0, dueDate: null },
        { priority: 2, dueDate: '2026-08-01' },
        { priority: 3, dueDate: '2026-08-03' },
        { priority: 1, dueDate: null },
        { priority: 2, dueDate: '2026-08-02' },
        { priority: 0, dueDate: '2026-08-01' },
      ];
      all = [];
      for (const [i, spec] of specs.entries()) {
        all.push(await createTask(owner, projectId, { title: `T${i}`, ...spec }));
      }
    });

    const byId = (a: TaskBody, b: TaskBody) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    const expected: Record<string, (a: TaskBody, b: TaskBody) => number> = {
      '-createdAt': (a, b) => b.createdAt.localeCompare(a.createdAt) || byId(b, a),
      createdAt: (a, b) => a.createdAt.localeCompare(b.createdAt) || byId(a, b),
      priority: (a, b) => a.priority - b.priority || byId(a, b),
      '-priority': (a, b) => b.priority - a.priority || byId(b, a),
      // Nulls last in both directions; ties on id in the sort direction.
      dueDate: (a, b) =>
        a.dueDate === b.dueDate
          ? byId(a, b)
          : a.dueDate === null
            ? 1
            : b.dueDate === null
              ? -1
              : a.dueDate.localeCompare(b.dueDate),
      '-dueDate': (a, b) =>
        a.dueDate === b.dueDate
          ? byId(b, a)
          : a.dueDate === null
            ? 1
            : b.dueDate === null
              ? -1
              : b.dueDate.localeCompare(a.dueDate),
    };

    async function pageThrough(sort: string, limit: number): Promise<string[]> {
      const seen: string[] = [];
      let cursor: string | null = null;
      for (let page = 0; page < 20; page += 1) {
        const query: string = cursor ? `&cursor=${cursor}` : '';
        const res = await call(
          owner,
          'GET',
          `/projects/${projectId}/tasks?sort=${sort}&limit=${limit}${query}`,
        );
        expect(res.statusCode).toBe(200);
        const body = res.json<{
          data: { id: string }[];
          meta: { pagination: { nextCursor: string | null } };
        }>();
        seen.push(...body.data.map((t) => t.id));
        cursor = body.meta.pagination.nextCursor;
        if (!cursor) break;
      }
      return seen;
    }

    it.each(Object.keys(expected))(
      'returns every task exactly once, in order, sorted by %s',
      async (sort) => {
        const order = [...all].sort(expected[sort]).map((t) => t.id);
        for (const limit of [1, 2, 3, 100]) {
          expect(await pageThrough(sort, limit)).toEqual(order);
        }
      },
    );

    it('neither repeats nor skips rows when a task is created between pages', async () => {
      const first = await call(owner, 'GET', `/projects/${projectId}/tasks?limit=3`);
      const body = first.json<{
        data: { id: string }[];
        meta: { pagination: { nextCursor: string } };
      }>();
      const fresh = await createTask(owner, projectId, { title: 'Late' });
      const rest = await call(
        owner,
        'GET',
        `/projects/${projectId}/tasks?limit=100&cursor=${body.meta.pagination.nextCursor}`,
      );
      const ids = [...body.data, ...rest.json<{ data: { id: string }[] }>().data].map((t) => t.id);
      expect(ids).not.toContain(fresh.id); // newer than the first page: on page 1 next time
      expect(new Set(ids)).toEqual(new Set(all.map((t) => t.id)));
      expect(ids).toHaveLength(all.length);
      await call(owner, 'DELETE', `/tasks/${fresh.id}`);
    });

    it('rejects a cursor made for another sort order or with a forged value', async () => {
      const first = await call(owner, 'GET', `/projects/${projectId}/tasks?sort=priority&limit=1`);
      const cursor = first.json<{ meta: { pagination: { nextCursor: string } } }>().meta.pagination
        .nextCursor;
      const other = await call(
        owner,
        'GET',
        `/projects/${projectId}/tasks?sort=dueDate&cursor=${cursor}`,
      );
      expect(other.statusCode).toBe(400);
      expect(errorCode(other)).toBe('INVALID_CURSOR');

      const forged = encodeCursor({ s: '-createdAt', v: 2, id: randomUUID() });
      const res = await call(owner, 'GET', `/projects/${projectId}/tasks?cursor=${forged}`);
      expect(res.statusCode).toBe(400);
      expect(errorCode(res)).toBe('INVALID_CURSOR');
    });
  });

  it('lists a page with a fixed number of queries, whatever its size (no N+1)', async () => {
    const projectId = await teamProject();
    for (let i = 0; i < 30; i += 1) {
      await createTask(owner, projectId, {
        title: `Bulk ${i}`,
        assigneeId: [admin.id, member.id, viewer.id][i % 3],
      });
    }
    let queries = 0;
    const countingDb = drizzle(database.pool, {
      schema,
      casing: 'snake_case',
      logger: {
        logQuery: () => {
          queries += 1;
        },
      },
    });
    const service = createTaskService({ db: countingDb, clock });
    const actor = { userId: owner.id, ip: null, requestId: 'test' };

    const countFor = async (limit: string) => {
      queries = 0;
      const page = await service.list(actor, projectId, listTasksQuerySchema.parse({ limit }));
      expect(page.items.every((t) => t.assignee !== null)).toBe(true);
      return { size: page.items.length, queries };
    };
    const small = await countFor('2');
    const large = await countFor('30');
    expect(small.size).toBe(2);
    expect(large.size).toBe(30);
    expect(large.queries).toBe(small.queries);
    expect(large.queries).toBeLessThanOrEqual(2); // membership + the page
  });
});
