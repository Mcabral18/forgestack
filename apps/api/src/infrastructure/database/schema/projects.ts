import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { appSchema, users } from './users.js';

export const PROJECT_STATUSES = ['active', 'archived'] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

/** Ordered from most to least privileged (docs/ARCHITECTURE.md → Authorization model). */
export const PROJECT_ROLES = ['owner', 'admin', 'member', 'viewer'] as const;
export type ProjectRole = (typeof PROJECT_ROLES)[number];

export const projects = appSchema.table(
  'projects',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    status: text('status', { enum: PROJECT_STATUSES }).notNull().default('active'),
    /** Optimistic concurrency: every update increments it (STACK.md §12.5). */
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  () => [
    check('projects_name_length_check', sql`char_length(name) between 1 and 100`),
    check('projects_description_length_check', sql`char_length(description) <= 2000`),
    check('projects_status_check', sql`status in ('active', 'archived')`),
    check('projects_version_check', sql`version >= 1`),
  ],
);

export const projectMembers = appSchema.table(
  'project_members',
  {
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role', { enum: PROJECT_ROLES }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // Permission check: (project, user) lookup.
    primaryKey({ columns: [t.projectId, t.userId], name: 'project_members_pkey' }),
    // "My projects": covering index for the membership side of the list query.
    index('project_members_user_id_project_id_idx').on(t.userId, t.projectId),
    // Exactly one owner per project (the "at least one" half is enforced in the service).
    uniqueIndex('project_members_one_owner_key')
      .on(t.projectId)
      .where(sql`role = 'owner'`),
    check('project_members_role_check', sql`role in ('owner', 'admin', 'member', 'viewer')`),
  ],
);
