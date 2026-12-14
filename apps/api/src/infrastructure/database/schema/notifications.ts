import { sql } from 'drizzle-orm';
import { check, index, jsonb, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { appSchema, users } from './users.js';

export const NOTIFICATION_TYPES = ['task.assigned', 'project.member_added'] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/**
 * In-app notifications, written by the outbox worker (docs/ARCHITECTURE.md → Asynchronous work).
 * `payload` is a small snapshot taken when the event happened (names, titles): it is shown as
 * text and never trusted for authorization.
 */
export const notifications = appSchema.table(
  'notifications',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    type: text('type', { enum: NOTIFICATION_TYPES }).notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    /** Set by the producer: makes the at-least-once outbox delivery idempotent. */
    eventId: uuid('event_id').notNull(),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('notifications_event_id_user_id_key').on(t.eventId, t.userId),
    // The feed, newest first (keyset).
    index('notifications_user_id_created_at_id_idx').on(t.userId, t.createdAt.desc(), t.id.desc()),
    // Unread count and "mark all read".
    index('notifications_user_id_unread_idx')
      .on(t.userId)
      .where(sql`read_at IS NULL`),
    check('notifications_type_check', sql`type in ('task.assigned', 'project.member_added')`),
    check('notifications_payload_size_check', sql`pg_column_size(payload) <= 2048`),
  ],
);
