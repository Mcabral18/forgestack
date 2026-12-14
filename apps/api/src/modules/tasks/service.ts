import {
  TASK_SORTS,
  type CreateTaskBody,
  type ListTasksQuery,
  type Task,
  type TaskSort,
  type TaskSummary,
  type UpdateTaskBody,
} from '@forgestack/shared';
import { z } from 'zod';
import type { Db, DbExecutor } from '../../infrastructure/database/client.js';
import { AppError } from '../../shared/app-error.js';
import type { Clock } from '../../shared/clock.js';
import { decodeCursor, toPage } from '../../shared/cursor.js';
import { PG_FOREIGN_KEY_VIOLATION, pgErrorCode } from '../../shared/pg-errors.js';
import { recordAuditEvent, type AuditAction } from '../audit/index.js';
import { enqueueNotification } from '../notifications/index.js';
import {
  findProjectMembership,
  type Actor,
  type Page,
  type ProjectMembership,
} from '../projects/index.js';
import { findUserById } from '../users/index.js';
import { canDeleteTask, canViewTasks, canWriteTasks } from './policies.js';
import {
  deleteTaskRow,
  insertTask,
  selectTaskForMember,
  selectTasks,
  updateTaskIfVersion,
  type MemberTaskRow,
  type TaskChanges,
  type TaskKeyset,
  type TaskOrder,
  type TaskSummaryRow,
} from './repository.js';

const ORDERS: Readonly<Record<TaskSort, TaskOrder>> = {
  '-createdAt': { key: 'createdAt', direction: 'desc' },
  createdAt: { key: 'createdAt', direction: 'asc' },
  dueDate: { key: 'dueDate', direction: 'asc' },
  '-dueDate': { key: 'dueDate', direction: 'desc' },
  priority: { key: 'priority', direction: 'asc' },
  '-priority': { key: 'priority', direction: 'desc' },
};

/** The sort value each order keeps in its cursor. */
const CURSOR_VALUE = {
  createdAt: z.iso.datetime(),
  dueDate: z.iso.date().nullable(),
  priority: z.number().int().min(0).max(3),
} as const;

/**
 * Cursor: the sort it was made for, the last row's sort value and its id. The value must have
 * the type of that sort, and a cursor from another sort order is rejected rather than misread.
 */
const cursorSchema = z
  .object({
    s: z.enum(TASK_SORTS),
    v: z.union([z.string(), z.number(), z.null()]),
    id: z.uuid(),
  })
  .strict()
  .refine((cursor) => CURSOR_VALUE[ORDERS[cursor.s].key].safeParse(cursor.v).success);

const projectNotFound = () => new AppError('RESOURCE_NOT_FOUND', 404, 'Project not found.');
const taskNotFound = () => new AppError('RESOURCE_NOT_FOUND', 404, 'Task not found.');
const forbidden = () =>
  new AppError('FORBIDDEN', 403, 'You do not have permission to do this in this project.');
const archived = () =>
  new AppError(
    'BUSINESS_RULE_VIOLATION',
    422,
    'The project is archived. Restore it before changing its tasks.',
  );
const notAMember = () =>
  new AppError('BUSINESS_RULE_VIOLATION', 422, 'The assignee must be a member of the project.');
const versionConflict = () =>
  new AppError(
    'VERSION_CONFLICT',
    409,
    'The task was changed by someone else. Reload it and try again.',
  );

function toSummary(row: TaskSummaryRow): TaskSummary {
  return {
    id: row.id,
    projectId: row.projectId,
    title: row.title,
    status: row.status,
    priority: row.priority,
    assignee:
      row.assigneeId === null ? null : { id: row.assigneeId, displayName: row.assigneeName ?? '' },
    dueDate: row.dueDate,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toTask(row: MemberTaskRow): Task {
  return { ...toSummary(row), description: row.description, createdBy: row.createdBy };
}

function cursorOf(sort: TaskSort, row: TaskSummaryRow): z.infer<typeof cursorSchema> {
  const { key } = ORDERS[sort];
  const value: TaskKeyset['value'] =
    key === 'createdAt'
      ? row.createdAt.toISOString()
      : key === 'dueDate'
        ? row.dueDate
        : row.priority;
  return { s: sort, v: value, id: row.id };
}

export type TaskService = ReturnType<typeof createTaskService>;

/**
 * Tasks of a project (docs/ARCHITECTURE.md → Authorization model). Same rules as projects:
 * every read is scoped to the caller's membership (404 otherwise), then the role decides
 * (403), then the project must be active for writes (422).
 */
export function createTaskService(deps: { db: Db; clock: Clock }) {
  const { db, clock } = deps;

  async function projectMembership(
    executor: DbExecutor,
    projectId: string,
    userId: string,
  ): Promise<ProjectMembership> {
    const membership = await findProjectMembership(executor, projectId, userId);
    if (!membership) throw projectNotFound();
    return membership;
  }

  async function taskForMember(executor: DbExecutor, taskId: string, userId: string) {
    const task = await selectTaskForMember(executor, taskId, userId);
    if (!task) throw taskNotFound();
    return task;
  }

  /** A friendly 422 when the assignee is not a member; the composite FK is the backstop. */
  async function assertAssignable(
    executor: DbExecutor,
    projectId: string,
    assigneeId: string | null | undefined,
  ): Promise<void> {
    if (assigneeId === null || assigneeId === undefined) return;
    if (!(await findProjectMembership(executor, projectId, assigneeId))) throw notAMember();
  }

  /** The member left between the check and the write: the FK refused it. */
  function mapAssigneeRace(error: unknown): never {
    if (pgErrorCode(error) === PG_FOREIGN_KEY_VIOLATION) throw notAMember();
    throw error;
  }

  /** Tells the new assignee, unless they assigned the task to themselves. */
  async function notifyAssignee(
    tx: DbExecutor,
    actor: Actor,
    task: MemberTaskRow,
    previousAssigneeId: string | null,
  ): Promise<void> {
    const assigneeId = task.assigneeId;
    if (assigneeId === null || assigneeId === previousAssigneeId || assigneeId === actor.userId) {
      return;
    }
    const actorUser = await findUserById(tx, actor.userId);
    await enqueueNotification(tx, {
      userId: assigneeId,
      type: 'task.assigned',
      data: {
        projectId: task.projectId,
        projectName: task.projectName,
        taskId: task.id,
        taskTitle: task.title,
        actorName: actorUser?.displayName ?? '',
      },
    });
  }

  function audit(
    executor: DbExecutor,
    actor: Actor,
    action: AuditAction,
    taskId: string,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    return recordAuditEvent(executor, {
      action,
      actorId: actor.userId,
      resourceType: 'task',
      resourceId: taskId,
      metadata,
      ip: actor.ip,
      requestId: actor.requestId,
    });
  }

  return {
    async list(actor: Actor, projectId: string, query: ListTasksQuery): Promise<Page<TaskSummary>> {
      const membership = await projectMembership(db, projectId, actor.userId);
      if (!canViewTasks(membership.role)) throw forbidden();
      const cursor = decodeCursor(query.cursor, cursorSchema);
      if (cursor && cursor.s !== query.sort) {
        throw new AppError('INVALID_CURSOR', 400, 'The pagination cursor is invalid.');
      }
      const rows = await selectTasks(db, {
        filters: {
          projectId,
          ...(query.status ? { statuses: query.status } : {}),
          ...(query.assigneeId ? { assignee: query.assigneeId } : {}),
          ...(query.priority === undefined ? {} : { priority: query.priority }),
          ...(query.dueFrom ? { dueFrom: query.dueFrom } : {}),
          ...(query.dueTo ? { dueTo: query.dueTo } : {}),
          ...(query.q ? { search: query.q } : {}),
        },
        order: ORDERS[query.sort],
        limit: query.limit + 1,
        ...(cursor ? { after: { value: cursor.v, id: cursor.id } } : {}),
      });
      return toPage(rows, query.limit, toSummary, (row) => cursorOf(query.sort, row));
    },

    async get(actor: Actor, taskId: string): Promise<Task> {
      return toTask(await taskForMember(db, taskId, actor.userId));
    },

    async create(actor: Actor, projectId: string, input: CreateTaskBody): Promise<Task> {
      return db
        .transaction(async (tx) => {
          const membership = await projectMembership(tx, projectId, actor.userId);
          if (!canWriteTasks(membership.role)) throw forbidden();
          if (membership.status !== 'active') throw archived();
          await assertAssignable(tx, projectId, input.assigneeId);
          const id = await insertTask(tx, {
            projectId,
            ...input,
            createdBy: actor.userId,
            now: clock(),
          });
          await audit(tx, actor, 'task.create', id, { projectId });
          const created = await taskForMember(tx, id, actor.userId);
          await notifyAssignee(tx, actor, created, null);
          return toTask(created);
        })
        .catch(mapAssigneeRace);
    },

    async update(actor: Actor, taskId: string, input: UpdateTaskBody): Promise<Task> {
      return db
        .transaction(async (tx) => {
          const task = await taskForMember(tx, taskId, actor.userId);
          if (!canWriteTasks(task.role)) throw forbidden();
          if (task.projectStatus !== 'active') throw archived();
          const { version, ...fields } = input;
          await assertAssignable(tx, task.projectId, fields.assigneeId);
          const changes: TaskChanges = Object.fromEntries(
            Object.entries(fields).filter(([, value]) => value !== undefined),
          );
          const updated = await updateTaskIfVersion(tx, {
            id: taskId,
            expectedVersion: version,
            changes,
            now: clock(),
          });
          if (!updated) throw versionConflict();
          await audit(tx, actor, 'task.update', taskId, {
            projectId: task.projectId,
            fields: Object.keys(changes),
          });
          const updatedTask = await taskForMember(tx, taskId, actor.userId);
          await notifyAssignee(tx, actor, updatedTask, task.assigneeId);
          return toTask(updatedTask);
        })
        .catch(mapAssigneeRace);
    },

    async remove(actor: Actor, taskId: string): Promise<void> {
      await db.transaction(async (tx) => {
        const task = await taskForMember(tx, taskId, actor.userId);
        if (!canDeleteTask(task.role, task.createdBy === actor.userId)) throw forbidden();
        if (task.projectStatus !== 'active') throw archived();
        await deleteTaskRow(tx, taskId);
        await audit(tx, actor, 'task.delete', taskId, { projectId: task.projectId });
      });
    },
  };
}
