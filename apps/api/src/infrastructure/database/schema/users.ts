import { sql } from 'drizzle-orm';
import { check, pgSchema, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

/** All application tables live in the `app` schema (owned by forgestack_migrator). */
export const appSchema = pgSchema('app');

/**
 * Global roles. `super_admin` has every `admin` permission; extra super-admin-only features come
 * later. Keep in sync with `USER_ROLES` in packages/shared (a unit test checks it).
 */
export const USER_ROLES = ['user', 'admin', 'super_admin'] as const;
export type UserRole = (typeof USER_ROLES)[number];
export const USER_STATUSES = ['active', 'locked', 'disabled'] as const;

export const users = appSchema.table(
  'users',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    /** Stored lower-cased (normalized by the application before insert). */
    email: text('email').notNull(),
    /** Argon2id PHC string. Populated from Phase 2. */
    passwordHash: text('password_hash').notNull(),
    displayName: text('display_name').notNull(),
    role: text('role', { enum: USER_ROLES }).notNull().default('user'),
    status: text('status', { enum: USER_STATUSES }).notNull().default('active'),
    emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  // CHECK expressions use bare column names: qualified names are not portable in CREATE TABLE.
  (t) => [
    uniqueIndex('users_email_key').on(t.email),
    check('users_role_check', sql`role in ('user', 'admin', 'super_admin')`),
    check('users_status_check', sql`status in ('active', 'locked', 'disabled')`),
    check('users_email_lowercase_check', sql`email = lower(email)`),
    check('users_display_name_length_check', sql`char_length(display_name) between 1 and 100`),
  ],
);
