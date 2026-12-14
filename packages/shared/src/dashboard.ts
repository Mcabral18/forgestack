import { z } from 'zod';
import { successResponseSchema } from './envelope.js';
import { PROJECT_ROLES } from './projects.js';
import { TASK_STATUSES } from './tasks.js';

/** The dashboard covers at most this many of the caller's active projects (most recent first). */
export const DASHBOARD_PROJECT_LIMIT = 20;
/** Items per task list on the dashboard. */
export const DASHBOARD_TASK_LIMIT = 10;
/** Open-task counts stop here. */
export const DASHBOARD_COUNT_CAP = 1000;

const statusCounts = z.object(
  Object.fromEntries(TASK_STATUSES.map((status) => [status, z.number().int().min(0)])) as Record<
    (typeof TASK_STATUSES)[number],
    z.ZodNumber
  >,
);

export const dashboardTaskSchema = z.object({
  id: z.uuid(),
  projectId: z.uuid(),
  projectName: z.string(),
  title: z.string(),
  status: z.enum(TASK_STATUSES),
  priority: z.number().int(),
  dueDate: z.iso.date().nullable(),
});
export type DashboardTask = z.infer<typeof dashboardTaskSchema>;

const taskList = z.object({
  /** Up to DASHBOARD_TASK_LIMIT tasks, soonest due first (no due date last). */
  items: z.array(dashboardTaskSchema),
  /** How many there are in total, up to DASHBOARD_COUNT_CAP. */
  total: z.number().int().min(0),
  capped: z.boolean(),
});

export const dashboardSchema = z.object({
  /** The day "overdue" is measured against (UTC). */
  today: z.iso.date(),
  projects: z.array(
    z.object({
      id: z.uuid(),
      name: z.string(),
      role: z.enum(PROJECT_ROLES),
      tasksByStatus: statusCounts,
    }),
  ),
  /** Tasks assigned to me that are `todo` or `in_progress`, across my active projects. */
  myOpenTasks: taskList,
  /** The subset of those whose due date is before today. */
  overdue: taskList,
});
export type Dashboard = z.infer<typeof dashboardSchema>;

export const dashboardResponseSchema = successResponseSchema(dashboardSchema);
