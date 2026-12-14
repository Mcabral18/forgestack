import { describe, expect, it } from 'vitest';
import { createTaskBodySchema, listTasksQuerySchema, updateTaskBodySchema } from './tasks.js';

const ID = '01890a5d-ac96-774b-bcce-b302099a8057';

describe('createTaskBodySchema', () => {
  it('fills defaults', () => {
    expect(createTaskBodySchema.parse({ title: '  Write docs ' })).toEqual({
      title: 'Write docs',
      description: '',
      status: 'todo',
      priority: 1,
      assigneeId: null,
      dueDate: null,
    });
  });

  it.each([
    ['an unknown field (mass assignment)', { title: 't', createdBy: ID }],
    ['a server-owned field', { title: 't', version: 3 }],
    ['a blank title', { title: '   ' }],
    ['a priority out of range', { title: 't', priority: 4 }],
    ['a date-time as due date', { title: 't', dueDate: '2026-12-14T10:00:00Z' }],
    ['an impossible date', { title: 't', dueDate: '2026-02-30' }],
  ])('rejects %s', (_label, body) => {
    expect(createTaskBodySchema.safeParse(body).success).toBe(false);
  });
});

describe('updateTaskBodySchema', () => {
  it('accepts null to clear the assignee and the due date', () => {
    expect(updateTaskBodySchema.parse({ assigneeId: null, dueDate: null, version: 2 })).toEqual({
      assigneeId: null,
      dueDate: null,
      version: 2,
    });
  });

  it('needs a version and at least one change', () => {
    expect(updateTaskBodySchema.safeParse({ title: 'x' }).success).toBe(false);
    expect(updateTaskBodySchema.safeParse({ version: 1 }).success).toBe(false);
  });
});

describe('listTasksQuerySchema', () => {
  it('parses a full query string', () => {
    expect(
      listTasksQuerySchema.parse({
        status: 'todo,in_progress',
        assigneeId: 'none',
        priority: '3',
        dueFrom: '2026-01-01',
        dueTo: '2026-01-31',
        q: ' launch ',
        sort: '-priority',
        limit: '50',
      }),
    ).toEqual({
      status: ['todo', 'in_progress'],
      assigneeId: 'none',
      priority: 3,
      dueFrom: '2026-01-01',
      dueTo: '2026-01-31',
      q: 'launch',
      sort: '-priority',
      limit: 50,
    });
  });

  it('defaults to newest first', () => {
    expect(listTasksQuerySchema.parse({})).toEqual({ limit: 20, sort: '-createdAt' });
  });

  it.each([
    ['an unknown status', { status: 'todo,blocked' }],
    ['an empty status', { status: '' }],
    ['an unknown sort', { sort: 'title' }],
    ['a raw SQL sort', { sort: 'created_at; drop table tasks' }],
    ['an inverted due range', { dueFrom: '2026-02-01', dueTo: '2026-01-01' }],
    ['an unknown parameter', { orderBy: 'id' }],
    ['a limit over 100', { limit: '101' }],
  ])('rejects %s', (_label, query) => {
    expect(listTasksQuerySchema.safeParse(query).success).toBe(false);
  });
});
