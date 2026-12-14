import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../../src/app.js';
import { loadConfig, type Config } from '../../src/config/env.js';
import { createDatabase } from '../../src/infrastructure/database/client.js';
import {
  CREATE_NOTIFICATION_JOB,
  createNotificationHandlers,
} from '../../src/modules/notifications/index.js';
import { createOutbox } from '../../src/outbox-handlers.js';
import { relaxedRateLimits } from '../helpers/rate-limits.js';
import { createSessionClient, errorCode, type TestUser } from '../helpers/session-client.js';

/**
 * Phase 4c: in-app notifications (produced through the outbox) and the dashboard, end to end on
 * PostgreSQL, Redis and the real worker.
 */
let now = new Date('2026-06-15T12:00:00Z');
const clock = () => now;
const tick = () => {
  now = new Date(now.getTime() + 1000);
};

const base = loadConfig();
const email = base.email;
if (!email) throw new Error('Set SMTP_HOST and EMAIL_FROM (see .env.example) for these tests.');
const config: Config = {
  ...base,
  argon2: { memoryCost: 1024, timeCost: 1, parallelism: 1, maxConcurrency: 4 },
};
const app: FastifyInstance = buildApp({ config, clock, rateLimitPolicy: relaxedRateLimits() });
const database = createDatabase({ connectionString: base.databaseUrl, poolMax: 2 });
const silent = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const outbox = createOutbox({ db: database.db, config, email, logger: silent, clock });
const pool = new pg.Pool({ connectionString: base.databaseUrl, max: 1 });
const client = createSessionClient({ app, db: database.db, now: clock });
const { call } = client;

beforeAll(async () => {
  await app.ready();
});
afterAll(async () => {
  await app.close();
  await outbox.stop();
  await database.close();
  await pool.end();
});

async function drainOutbox(): Promise<void> {
  while ((await outbox.worker.runOnce()) > 0) {
    // keep going
  }
}

async function createProject(owner: TestUser, name = 'Apollo'): Promise<string> {
  tick();
  const res = await call(owner, 'POST', '/projects', { name });
  expect(res.statusCode).toBe(201);
  return res.json<{ data: { id: string } }>().data.id;
}

async function addMember(owner: TestUser, projectId: string, user: TestUser, role = 'member') {
  tick();
  const res = await call(owner, 'POST', `/projects/${projectId}/members`, {
    email: user.email,
    role,
  });
  expect(res.statusCode).toBe(201);
}

async function createTask(user: TestUser, projectId: string, body: object): Promise<string> {
  tick();
  const res = await call(user, 'POST', `/projects/${projectId}/tasks`, { title: 'Task', ...body });
  expect(res.statusCode).toBe(201);
  return res.json<{ data: { id: string } }>().data.id;
}

type NotificationBody = {
  id: string;
  type: string;
  data: Record<string, unknown>;
  readAt: string | null;
};

async function feed(user: TestUser, query = ''): Promise<NotificationBody[]> {
  const res = await call(user, 'GET', `/notifications?limit=100${query}`);
  expect(res.statusCode).toBe(200);
  return res.json<{ data: NotificationBody[] }>().data;
}

async function unreadCount(user: TestUser): Promise<number> {
  const res = await call(user, 'GET', '/notifications/unread-count');
  return res.json<{ data: { count: number } }>().data.count;
}

describe('notifications', () => {
  let owner: TestUser;
  let member: TestUser;
  let other: TestUser;

  beforeAll(async () => {
    [owner, member, other] = await Promise.all([
      client.signUp('Owner'),
      client.signUp('Member'),
      client.signUp('Other'),
    ]);
  });

  it('tells a user they were added to a project, once the worker ran', async () => {
    const projectId = await createProject(owner, 'Gemini');
    const user = await client.signUp('Newcomer');
    await addMember(owner, projectId, user, 'viewer');

    expect(await feed(user)).toEqual([]); // written by the worker, after the commit
    await drainOutbox();

    const items = await feed(user);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      type: 'project.member_added',
      readAt: null,
      data: { projectId, projectName: 'Gemini', role: 'viewer', actorName: 'Owner' },
    });
  });

  it('tells the assignee about a task, but not someone who assigns themselves', async () => {
    const projectId = await createProject(owner);
    await addMember(owner, projectId, member);
    await addMember(owner, projectId, other);
    await drainOutbox();
    const before = (await feed(member)).length;

    const taskId = await createTask(owner, projectId, {
      title: 'Fuel <b>check</b>',
      assigneeId: member.id,
    });
    await createTask(member, projectId, { title: 'Mine', assigneeId: member.id }); // self
    await drainOutbox();

    const items = await feed(member);
    expect(items).toHaveLength(before + 1);
    expect(items[0]).toMatchObject({
      type: 'task.assigned',
      data: { taskId, taskTitle: 'Fuel <b>check</b>', projectName: 'Apollo', actorName: 'Owner' },
    });

    // Reassigning: only the new assignee hears about it; an unrelated edit notifies nobody.
    tick();
    const reassign = await call(owner, 'PATCH', `/tasks/${taskId}`, {
      assigneeId: other.id,
      version: 1,
    });
    expect(reassign.statusCode).toBe(200);
    const rename = await call(owner, 'PATCH', `/tasks/${taskId}`, { title: 'Renamed', version: 2 });
    expect(rename.statusCode).toBe(200);
    await drainOutbox();
    expect((await feed(other)).filter((n) => n.type === 'task.assigned')).toHaveLength(1);
    expect(await feed(member)).toHaveLength(before + 1);
  });

  it('creates nothing when the change is rolled back', async () => {
    const projectId = await createProject(owner);
    const outsider = await client.signUp('Outsider');
    const res = await call(owner, 'POST', `/projects/${projectId}/tasks`, {
      title: 'x',
      assigneeId: outsider.id,
    });
    expect(res.statusCode).toBe(422);
    await drainOutbox();
    expect(await feed(outsider)).toEqual([]);
  });

  it('is idempotent when the worker delivers a job twice', async () => {
    const user = await client.signUp('Twice');
    const handler = createNotificationHandlers({ db: database.db, clock })[CREATE_NOTIFICATION_JOB];
    const payload = {
      eventId: randomUUID(),
      userId: user.id,
      type: 'project.member_added',
      data: { projectId: randomUUID(), projectName: 'P', role: 'member', actorName: 'A' },
    };
    if (!handler) throw new Error('handler not registered');
    const signal = new AbortController().signal;
    await handler(payload, { jobId: 1, attempt: 1, signal });
    await handler(payload, { jobId: 1, attempt: 2, signal });
    expect(await feed(user)).toHaveLength(1);
  });

  it('reads, counts and marks only the caller’s own notifications', async () => {
    const user = await client.signUp('Reader');
    const projectIds = [];
    for (let i = 0; i < 3; i += 1) {
      const projectId = await createProject(owner, `P${i}`);
      await addMember(owner, projectId, user);
      projectIds.push(projectId);
    }
    await drainOutbox();
    const items = await feed(user);
    expect(items.map((n) => n.data['projectName'])).toEqual(['P2', 'P1', 'P0']); // newest first
    expect(await unreadCount(user)).toBe(3);

    // Someone else cannot read or mark them: 404, like a missing id.
    const first = items[0];
    if (!first) throw new Error('no notification');
    const foreign = await call(other, 'POST', `/notifications/${first.id}/read`);
    expect(foreign.statusCode).toBe(404);
    expect(errorCode(foreign)).toBe('RESOURCE_NOT_FOUND');
    expect((await feed(other)).map((n) => n.id)).not.toContain(first.id);

    expect((await call(user, 'POST', `/notifications/${first.id}/read`)).statusCode).toBe(204);
    expect((await call(user, 'POST', `/notifications/${first.id}/read`)).statusCode).toBe(204);
    expect(await unreadCount(user)).toBe(2);
    expect((await feed(user, '&unread=true')).map((n) => n.id)).not.toContain(first.id);

    // Keyset pages: every item once.
    const page1 = await call(user, 'GET', '/notifications?limit=2');
    const body1 = page1.json<{
      data: { id: string }[];
      meta: { pagination: { nextCursor: string } };
    }>();
    const page2 = await call(
      user,
      'GET',
      `/notifications?limit=2&cursor=${body1.meta.pagination.nextCursor}`,
    );
    const ids = [...body1.data, ...page2.json<{ data: { id: string }[] }>().data].map((n) => n.id);
    expect(ids).toEqual(items.map((n) => n.id));

    const all = await call(user, 'POST', '/notifications/read-all');
    expect(all.json()).toEqual({ success: true, data: { updated: 2 } });
    expect(await unreadCount(user)).toBe(0);
  });
});

describe('dashboard', () => {
  it('counts my projects’ tasks and lists my open and overdue tasks', async () => {
    const [me, teammate] = await Promise.all([client.signUp('Me'), client.signUp('Teammate')]);
    const alpha = await createProject(me, 'Alpha');
    const beta = await createProject(teammate, 'Beta');
    await addMember(teammate, beta, me);
    await addMember(me, alpha, teammate);
    const archived = await createProject(me, 'Old');
    const notMine = await createProject(teammate, 'Private');

    // today = 2026-06-15
    const overdueA = await createTask(me, alpha, {
      title: 'Late',
      assigneeId: me.id,
      dueDate: '2026-06-10',
    });
    const dueToday = await createTask(me, alpha, {
      title: 'Today',
      assigneeId: me.id,
      dueDate: '2026-06-15',
      status: 'in_progress',
    });
    const noDate = await createTask(teammate, beta, { title: 'Someday', assigneeId: me.id });
    const overdueB = await createTask(teammate, beta, {
      title: 'Later late',
      assigneeId: me.id,
      dueDate: '2026-06-12',
    });
    await createTask(me, alpha, { title: 'Done', assigneeId: me.id, status: 'done' });
    await createTask(me, alpha, {
      title: 'Theirs',
      assigneeId: teammate.id,
      dueDate: '2026-01-01',
    });
    await createTask(teammate, notMine, { title: 'Hidden', dueDate: '2026-01-01' });
    await createTask(me, archived, { title: 'Archived', assigneeId: me.id, dueDate: '2026-01-01' });
    const archive = await call(me, 'POST', `/projects/${archived}/archive`, { version: 1 });
    expect(archive.statusCode).toBe(200);

    const res = await call(me, 'GET', '/dashboard');
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const data = res.json<{
      data: {
        today: string;
        projects: { id: string; name: string; tasksByStatus: Record<string, number> }[];
        myOpenTasks: { items: { id: string }[]; total: number };
        overdue: { items: { id: string }[]; total: number };
      };
    }>().data;

    expect(data.today).toBe('2026-06-15');
    expect(data.projects.map((p) => p.name)).toEqual(['Beta', 'Alpha']); // active, newest first
    expect(data.projects.find((p) => p.id === alpha)?.tasksByStatus).toEqual({
      todo: 2,
      in_progress: 1,
      done: 1,
      cancelled: 0,
    });
    expect(data.projects.find((p) => p.id === beta)?.tasksByStatus).toEqual({
      todo: 2,
      in_progress: 0,
      done: 0,
      cancelled: 0,
    });
    // Soonest due first, no due date last.
    expect(data.myOpenTasks.items.map((t) => t.id)).toEqual([overdueA, overdueB, dueToday, noDate]);
    expect(data.myOpenTasks.total).toBe(4);
    expect(data.overdue.items.map((t) => t.id)).toEqual([overdueA, overdueB]);
    expect(data.overdue.total).toBe(2);
  });

  it('is empty for a new user', async () => {
    const user = await client.signUp('Fresh');
    const res = await call(user, 'GET', '/dashboard');
    expect(res.json()).toMatchObject({
      data: {
        projects: [],
        myOpenTasks: { items: [], total: 0, capped: false },
        overdue: { items: [], total: 0, capped: false },
      },
    });
  });
});
