/**
 * READ MODEL (STACK.md §6.1 rule 6): the dashboard joins tables owned by the projects and tasks
 * modules. It only reads, and every query is scoped to the caller's memberships.
 */
import { and, count, desc, eq, inArray, lt, sql, type SQL } from 'drizzle-orm';
import type { DbExecutor } from '../../infrastructure/database/client.js';
import {
  projectMembers,
  projects,
  tasks,
  type ProjectRole,
  type TaskStatus,
} from '../../infrastructure/database/schema/index.js';

export type DashboardProjectRow = { id: string; name: string; role: ProjectRole };
export type StatusCountRow = { projectId: string; status: TaskStatus; n: number };
export type DashboardTaskRow = {
  id: string;
  projectId: string;
  projectName: string;
  title: string;
  status: TaskStatus;
  priority: number;
  dueDate: string | null;
};

const OPEN_STATUSES: TaskStatus[] = ['todo', 'in_progress'];

/** The caller's most recent active projects. */
export function selectActiveProjects(
  db: DbExecutor,
  userId: string,
  limit: number,
): Promise<DashboardProjectRow[]> {
  return db
    .select({ id: projects.id, name: projects.name, role: projectMembers.role })
    .from(projectMembers)
    .innerJoin(projects, eq(projects.id, projectMembers.projectId))
    .where(and(eq(projectMembers.userId, userId), eq(projects.status, 'active')))
    .orderBy(desc(projects.id))
    .limit(limit);
}

/** Grouped counts in one query (index on project_id, status). */
export async function countTasksByStatus(
  db: DbExecutor,
  projectIds: readonly string[],
): Promise<StatusCountRow[]> {
  if (projectIds.length === 0) return [];
  return db
    .select({ projectId: tasks.projectId, status: tasks.status, n: count() })
    .from(tasks)
    .where(inArray(tasks.projectId, [...projectIds]))
    .groupBy(tasks.projectId, tasks.status);
}

/**
 * Open tasks assigned to the user in their active projects; `before` keeps the overdue ones.
 * Scoped without a membership join: the tasks_assignee_member_fk foreign key guarantees that an
 * assignee is a member of the task's project.
 */
function myOpenTasks(userId: string, before?: string): SQL | undefined {
  return and(
    eq(tasks.assigneeId, userId),
    inArray(tasks.status, OPEN_STATUSES),
    eq(projects.status, 'active'),
    before === undefined ? undefined : lt(tasks.dueDate, before),
  );
}

export function selectMyOpenTasks(
  db: DbExecutor,
  input: { userId: string; before?: string; limit: number },
): Promise<DashboardTaskRow[]> {
  return db
    .select({
      id: tasks.id,
      projectId: tasks.projectId,
      projectName: projects.name,
      title: tasks.title,
      status: tasks.status,
      priority: tasks.priority,
      dueDate: tasks.dueDate,
    })
    .from(tasks)
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .where(myOpenTasks(input.userId, input.before))
    .orderBy(sql`${tasks.dueDate} asc nulls last`, sql`${tasks.priority} desc`, tasks.id)
    .limit(input.limit);
}

/** Counts up to `cap` rows: bounded work however many tasks there are. */
export async function countMyOpenTasks(
  db: DbExecutor,
  input: { userId: string; before?: string; cap: number },
): Promise<number> {
  const matching = db
    .select({ id: tasks.id })
    .from(tasks)
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .where(myOpenTasks(input.userId, input.before))
    .limit(input.cap)
    .as('matching');
  const [row] = await db.select({ n: count() }).from(matching);
  return row?.n ?? 0;
}
