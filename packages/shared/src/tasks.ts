import { z } from 'zod';
import { successResponseSchema } from './envelope.js';
import { paginatedResponseSchema, paginationQuerySchema } from './pagination.js';

export const TASK_TITLE_MAX_LENGTH = 200;
export const TASK_DESCRIPTION_MAX_LENGTH = 5000;
export const TASK_SEARCH_MAX_LENGTH = 200;

export const TASK_STATUSES = ['todo', 'in_progress', 'done', 'cancelled'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

/** 0 low · 1 normal · 2 high · 3 urgent. */
export const TASK_PRIORITIES = [0, 1, 2, 3] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];
export const DEFAULT_TASK_PRIORITY: TaskPriority = 1;

/**
 * Sort orders of the task list (STACK.md §12.4), each mapped to fixed SQL. Ties break on the
 * task id in the same direction. Tasks without a due date come last in both due-date orders.
 */
export const TASK_SORTS = [
  '-createdAt',
  'createdAt',
  'dueDate',
  '-dueDate',
  'priority',
  '-priority',
] as const;
export type TaskSort = (typeof TASK_SORTS)[number];

const title = z.string().trim().min(1).max(TASK_TITLE_MAX_LENGTH);
const description = z.string().trim().max(TASK_DESCRIPTION_MAX_LENGTH);
const priority = z.number().int().min(0).max(3);
const dueDate = z.iso.date();
const version = z.number().int().min(1);

export const taskIdParamsSchema = z.object({ taskId: z.uuid() }).strict();

export const createTaskBodySchema = z
  .object({
    title,
    description: description.default(''),
    status: z.enum(TASK_STATUSES).default('todo'),
    priority: priority.default(DEFAULT_TASK_PRIORITY),
    assigneeId: z.uuid().nullable().default(null),
    dueDate: dueDate.nullable().default(null),
  })
  .strict();
export type CreateTaskBody = z.infer<typeof createTaskBodySchema>;

/** Partial update. `null` clears the assignee or the due date. */
export const updateTaskBodySchema = z
  .object({
    title: title.optional(),
    description: description.optional(),
    status: z.enum(TASK_STATUSES).optional(),
    priority: priority.optional(),
    assigneeId: z.uuid().nullable().optional(),
    dueDate: dueDate.nullable().optional(),
    version,
  })
  .strict()
  .refine((body) => Object.keys(body).some((key) => key !== 'version'), {
    error: 'Nothing to update',
    path: ['title'],
  });
export type UpdateTaskBody = z.infer<typeof updateTaskBodySchema>;

/** `?status=todo,in_progress`: one or more statuses, comma-separated. */
const statusList = z
  .string()
  .max(100)
  .transform((value) => value.split(','))
  .pipe(z.array(z.enum(TASK_STATUSES)).min(1).max(TASK_STATUSES.length));

export const listTasksQuerySchema = paginationQuerySchema
  .extend({
    status: statusList.optional(),
    /** A member's user id, or `none` for unassigned tasks. */
    assigneeId: z.union([z.uuid(), z.literal('none')]).optional(),
    priority: z.coerce.number().int().min(0).max(3).optional(),
    dueFrom: dueDate.optional(),
    dueTo: dueDate.optional(),
    q: z.string().trim().min(1).max(TASK_SEARCH_MAX_LENGTH).optional(),
    sort: z.enum(TASK_SORTS).default('-createdAt'),
  })
  .strict()
  .refine((query) => !query.dueFrom || !query.dueTo || query.dueFrom <= query.dueTo, {
    error: 'dueFrom must not be after dueTo',
    path: ['dueFrom'],
  });
export type ListTasksQuery = z.infer<typeof listTasksQuerySchema>;

export const taskAssigneeSchema = z.object({ id: z.uuid(), displayName: z.string() });

/** List item: no description, to keep pages small (docs/PERFORMANCE.md → Payload size). */
export const taskSummarySchema = z.object({
  id: z.uuid(),
  projectId: z.uuid(),
  title: z.string(),
  status: z.enum(TASK_STATUSES),
  priority: z.number().int(),
  assignee: taskAssigneeSchema.nullable(),
  dueDate: z.iso.date().nullable(),
  version: z.number().int(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type TaskSummary = z.infer<typeof taskSummarySchema>;

export const taskSchema = taskSummarySchema.extend({
  description: z.string(),
  /** The author, or null once their account is gone. */
  createdBy: z.uuid().nullable(),
});
export type Task = z.infer<typeof taskSchema>;

export const taskResponseSchema = successResponseSchema(taskSchema);
export const taskListResponseSchema = paginatedResponseSchema(taskSummarySchema);
