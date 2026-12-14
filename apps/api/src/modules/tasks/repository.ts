import { and, eq, gte, inArray, isNull, lte, sql, type SQL } from 'drizzle-orm';
import type { DbExecutor } from '../../infrastructure/database/client.js';
import {
  projectMembers,
  projects,
  tasks,
  users,
  type ProjectRole,
  type ProjectStatus,
  type TaskStatus,
} from '../../infrastructure/database/schema/index.js';

export type TaskSummaryRow = {
  id: string;
  projectId: string;
  title: string;
  status: TaskStatus;
  priority: number;
  assigneeId: string | null;
  assigneeName: string | null;
  dueDate: string | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
};

export type TaskRow = TaskSummaryRow & { description: string; createdBy: string | null };

/** A task as one member sees it: the row, their role and the project's status. */
export type MemberTaskRow = TaskRow & {
  role: ProjectRole;
  projectStatus: ProjectStatus;
  projectName: string;
};

const summaryColumns = {
  id: tasks.id,
  projectId: tasks.projectId,
  title: tasks.title,
  status: tasks.status,
  priority: tasks.priority,
  assigneeId: tasks.assigneeId,
  assigneeName: users.displayName,
  dueDate: tasks.dueDate,
  version: tasks.version,
  createdAt: tasks.createdAt,
  updatedAt: tasks.updatedAt,
};

/**
 * One task with the caller's role, or null when the task does not exist or the caller is not a
 * member of its project (no IDOR path: the membership join is part of the only read).
 */
export async function selectTaskForMember(
  db: DbExecutor,
  taskId: string,
  userId: string,
): Promise<MemberTaskRow | null> {
  const [row] = await db
    .select({
      ...summaryColumns,
      description: tasks.description,
      createdBy: tasks.createdBy,
      role: projectMembers.role,
      projectStatus: projects.status,
      projectName: projects.name,
    })
    .from(tasks)
    .innerJoin(
      projectMembers,
      and(eq(projectMembers.projectId, tasks.projectId), eq(projectMembers.userId, userId)),
    )
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .leftJoin(users, eq(users.id, tasks.assigneeId))
    .where(eq(tasks.id, taskId))
    .limit(1);
  return row ?? null;
}

// --- list ------------------------------------------------------------------------------------

export type TaskSortKey = 'createdAt' | 'dueDate' | 'priority';
export type TaskOrder = { key: TaskSortKey; direction: 'asc' | 'desc' };

/** The sort key of the last row of a page: `value` is null only for tasks without a due date. */
export type TaskKeyset = { value: string | number | null; id: string };

export type TaskFilters = {
  projectId: string;
  statuses?: readonly TaskStatus[];
  /** A user id, or 'none' for unassigned tasks. */
  assignee?: string;
  priority?: number;
  dueFrom?: string;
  dueTo?: string;
  search?: string;
};

const SORT_COLUMNS = {
  createdAt: { column: tasks.createdAt, cast: sql.raw('timestamptz') },
  dueDate: { column: tasks.dueDate, cast: sql.raw('date') },
  priority: { column: tasks.priority, cast: sql.raw('smallint') },
} as const;

/** Fixed SQL for each order: never interpolated from input (STACK.md §12.4). */
function orderBy(order: TaskOrder): SQL[] {
  const { column } = SORT_COLUMNS[order.key];
  // The indexes are DESC NULLS LAST (drizzle-kit's output), so a backward scan is ASC NULLS
  // FIRST. NOT NULL columns take the matching clause, which changes nothing in the result but
  // lets the planner read the index in order. The due date keeps nulls last both ways.
  const notNull = sql.raw(order.direction === 'desc' ? 'desc nulls last' : 'asc nulls first');
  const first = order.key === 'dueDate' ? sql.raw(`${order.direction} nulls last`) : notNull;
  return [sql`${column} ${first}`, sql`${tasks.id} ${notNull}`];
}

/**
 * Rows after the cursor. Row comparisons keep it one index range per page. Only the due date
 * can be null, and nulls sort last in both directions, so they need their own branch.
 */
function after(order: TaskOrder, keyset: TaskKeyset): SQL {
  const { column, cast } = SORT_COLUMNS[order.key];
  const op = sql.raw(order.direction === 'asc' ? '>' : '<');
  const id = sql`${keyset.id}::uuid`;
  if (keyset.value === null) {
    return sql`(${column} is null and ${tasks.id} ${op} ${id})`;
  }
  const beyond = sql`(${column}, ${tasks.id}) ${op} (${keyset.value}::${cast}, ${id})`;
  return order.key === 'dueDate'
    ? sql`((${column} is not null and ${beyond}) or ${column} is null)`
    : beyond;
}

/** One page of a project's tasks with assignee names (one query, no N+1). */
export async function selectTasks(
  db: DbExecutor,
  input: { filters: TaskFilters; order: TaskOrder; limit: number; after?: TaskKeyset },
): Promise<TaskSummaryRow[]> {
  const f = input.filters;
  const conditions: (SQL | undefined)[] = [
    eq(tasks.projectId, f.projectId),
    f.statuses ? inArray(tasks.status, [...f.statuses]) : undefined,
    f.assignee === 'none'
      ? isNull(tasks.assigneeId)
      : f.assignee
        ? eq(tasks.assigneeId, f.assignee)
        : undefined,
    f.priority === undefined ? undefined : eq(tasks.priority, f.priority),
    f.dueFrom ? gte(tasks.dueDate, f.dueFrom) : undefined,
    f.dueTo ? lte(tasks.dueDate, f.dueTo) : undefined,
    f.search ? sql`${tasks.search} @@ websearch_to_tsquery('simple', ${f.search})` : undefined,
    input.after ? after(input.order, input.after) : undefined,
  ];
  return db
    .select(summaryColumns)
    .from(tasks)
    .leftJoin(users, eq(users.id, tasks.assigneeId))
    .where(and(...conditions))
    .orderBy(...orderBy(input.order))
    .limit(input.limit);
}

// --- writes ----------------------------------------------------------------------------------

export type TaskInsert = {
  projectId: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: number;
  assigneeId: string | null;
  dueDate: string | null;
  createdBy: string;
  now: Date;
};

export async function insertTask(db: DbExecutor, input: TaskInsert): Promise<string> {
  const { now, ...values } = input;
  const [row] = await db
    .insert(tasks)
    .values({ ...values, createdAt: now, updatedAt: now })
    .returning({ id: tasks.id });
  if (!row) throw new Error('Task insert returned no row');
  return row.id;
}

export type TaskChanges = Partial<
  Pick<TaskRow, 'title' | 'description' | 'status' | 'priority' | 'assigneeId' | 'dueDate'>
>;

/** Applies the changes only if `expectedVersion` is still current. */
export async function updateTaskIfVersion(
  db: DbExecutor,
  input: { id: string; expectedVersion: number; changes: TaskChanges; now: Date },
): Promise<boolean> {
  const rows = await db
    .update(tasks)
    .set({ ...input.changes, version: sql`${tasks.version} + 1`, updatedAt: input.now })
    .where(and(eq(tasks.id, input.id), eq(tasks.version, input.expectedVersion)))
    .returning({ id: tasks.id });
  return rows.length === 1;
}

export async function deleteTaskRow(db: DbExecutor, id: string): Promise<void> {
  await db.delete(tasks).where(eq(tasks.id, id));
}
