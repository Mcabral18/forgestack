import { and, count, eq, isNull, sql, type SQL } from 'drizzle-orm';
import type { DbExecutor } from '../../infrastructure/database/client.js';
import {
  notifications,
  type NotificationType,
} from '../../infrastructure/database/schema/index.js';

export type NotificationRow = {
  id: string;
  type: NotificationType;
  payload: Record<string, unknown>;
  readAt: Date | null;
  createdAt: Date;
};

const columns = {
  id: notifications.id,
  type: notifications.type,
  payload: notifications.payload,
  readAt: notifications.readAt,
  createdAt: notifications.createdAt,
};

/** Idempotent: a redelivered outbox job finds its (event, user) row and inserts nothing. */
export async function insertNotification(
  db: DbExecutor,
  input: {
    userId: string;
    type: NotificationType;
    payload: Record<string, unknown>;
    eventId: string;
    now: Date;
  },
): Promise<void> {
  await db
    .insert(notifications)
    .values({
      userId: input.userId,
      type: input.type,
      payload: input.payload,
      eventId: input.eventId,
      createdAt: input.now,
    })
    .onConflictDoNothing({ target: [notifications.eventId, notifications.userId] });
}

/** The user's feed, newest first (keyset on created_at, id). */
export async function selectNotifications(
  db: DbExecutor,
  input: {
    userId: string;
    unreadOnly: boolean;
    limit: number;
    after?: { createdAt: Date; id: string };
  },
): Promise<NotificationRow[]> {
  const conditions: (SQL | undefined)[] = [
    eq(notifications.userId, input.userId),
    input.unreadOnly ? isNull(notifications.readAt) : undefined,
    input.after
      ? sql`(${notifications.createdAt}, ${notifications.id}) < (${input.after.createdAt.toISOString()}::timestamptz, ${input.after.id}::uuid)`
      : undefined,
  ];
  return db
    .select(columns)
    .from(notifications)
    .where(and(...conditions))
    .orderBy(
      sql`${notifications.createdAt} desc nulls last`,
      sql`${notifications.id} desc nulls last`,
    )
    .limit(input.limit);
}

/** Unread notifications, counted up to `cap` (an index range, never a full scan). */
export async function countUnread(db: DbExecutor, userId: string, cap: number): Promise<number> {
  const unread = db
    .select({ id: notifications.id })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)))
    .limit(cap)
    .as('unread');
  const [row] = await db.select({ n: count() }).from(unread);
  return row?.n ?? 0;
}

/** Marks one of the user's notifications read. False when it is not theirs (or missing). */
export async function markRead(
  db: DbExecutor,
  userId: string,
  id: string,
  now: Date,
): Promise<boolean> {
  const rows = await db
    .update(notifications)
    .set({ readAt: sql`coalesce(${notifications.readAt}, ${now.toISOString()}::timestamptz)` })
    .where(and(eq(notifications.id, id), eq(notifications.userId, userId)))
    .returning({ id: notifications.id });
  return rows.length === 1;
}

export async function markAllRead(db: DbExecutor, userId: string, now: Date): Promise<number> {
  const rows = await db
    .update(notifications)
    .set({ readAt: now })
    .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)))
    .returning({ id: notifications.id });
  return rows.length;
}
