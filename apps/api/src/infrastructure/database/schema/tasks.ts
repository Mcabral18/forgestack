import { sql } from 'drizzle-orm';
import {
  check,
  customType,
  date,
  foreignKey,
  index,
  integer,
  smallint,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { projectMembers, projects } from './projects.js';
import { appSchema, users } from './users.js';

export const TASK_STATUSES = ['todo', 'in_progress', 'done', 'cancelled'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

const tsvector = customType<{ data: string }>({ dataType: () => 'tsvector' });

export const tasks = appSchema.table(
  'tasks',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    status: text('status', { enum: TASK_STATUSES }).notNull().default('todo'),
    /** 0 low · 1 normal · 2 high · 3 urgent. */
    priority: smallint('priority').notNull().default(1),
    /** Must be a member of the project: see the composite foreign key below. */
    assigneeId: uuid('assignee_id'),
    /** Nullable so the task survives the deletion of its author. */
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    dueDate: date('due_date', { mode: 'string' }),
    /** Optimistic concurrency: every update increments it (STACK.md §12.5). */
    version: integer('version').notNull().default(1),
    /** Full-text search over title and description (docs/PERFORMANCE.md → Indexes). */
    search: tsvector('search').generatedAlwaysAs(
      sql`to_tsvector('simple', title || ' ' || description)`,
    ),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // The assignee is a member of the task's project, enforced by the database. When the
    // member leaves, the migration's ON DELETE SET NULL ("assignee_id") unassigns the task
    // (a column list drizzle-kit cannot express; see 0004_tasks.sql).
    foreignKey({
      name: 'tasks_assignee_member_fk',
      columns: [t.projectId, t.assigneeId],
      foreignColumns: [projectMembers.projectId, projectMembers.userId],
    }).onDelete('set null'),
    // Project task list, newest first, with and without a status filter (keyset).
    index('tasks_project_id_status_created_at_id_idx').on(
      t.projectId,
      t.status,
      t.createdAt.desc(),
      t.id.desc(),
    ),
    index('tasks_project_id_created_at_id_idx').on(t.projectId, t.createdAt.desc(), t.id.desc()),
    // "My tasks" and the dashboard (Phase 4c).
    index('tasks_assignee_id_status_due_date_idx')
      .on(t.assigneeId, t.status, t.dueDate)
      .where(sql`assignee_id IS NOT NULL`),
    index('tasks_search_idx').using('gin', t.search),
    check('tasks_title_length_check', sql`char_length(title) between 1 and 200`),
    check('tasks_description_length_check', sql`char_length(description) <= 5000`),
    check('tasks_status_check', sql`status in ('todo', 'in_progress', 'done', 'cancelled')`),
    check('tasks_priority_check', sql`priority between 0 and 3`),
    check('tasks_version_check', sql`version >= 1`),
  ],
);
