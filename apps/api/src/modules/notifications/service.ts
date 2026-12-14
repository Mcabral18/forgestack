import {
  notificationSchema,
  UNREAD_COUNT_CAP,
  type ListNotificationsQuery,
  type Notification,
  type PaginationMeta,
} from '@forgestack/shared';
import { z } from 'zod';
import type { Db } from '../../infrastructure/database/client.js';
import { AppError } from '../../shared/app-error.js';
import type { Clock } from '../../shared/clock.js';
import { decodeCursor, toPage } from '../../shared/cursor.js';
import {
  countUnread,
  markAllRead,
  markRead,
  selectNotifications,
  type NotificationRow,
} from './repository.js';

const cursorSchema = z.object({ createdAt: z.iso.datetime(), id: z.uuid() }).strict();

/** Rows are written by our own worker from validated payloads; parse anyway, never cast. */
function toNotification(row: NotificationRow): Notification {
  return notificationSchema.parse({
    id: row.id,
    type: row.type,
    data: row.payload,
    readAt: row.readAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  });
}

export type NotificationService = ReturnType<typeof createNotificationService>;

/** The caller's own notifications only: every query is keyed by the session's user id. */
export function createNotificationService(deps: { db: Db; clock: Clock }) {
  const { db, clock } = deps;

  return {
    async list(
      userId: string,
      query: ListNotificationsQuery,
    ): Promise<{ items: Notification[]; pagination: PaginationMeta }> {
      const after = decodeCursor(query.cursor, cursorSchema);
      const rows = await selectNotifications(db, {
        userId,
        unreadOnly: query.unread ?? false,
        limit: query.limit + 1,
        ...(after ? { after: { createdAt: new Date(after.createdAt), id: after.id } } : {}),
      });
      return toPage(rows, query.limit, toNotification, (row) => ({
        createdAt: row.createdAt.toISOString(),
        id: row.id,
      }));
    },

    async unreadCount(userId: string): Promise<{ count: number; capped: boolean }> {
      const n = await countUnread(db, userId, UNREAD_COUNT_CAP);
      return { count: n, capped: n >= UNREAD_COUNT_CAP };
    },

    /** Idempotent. 404 for a notification that is not the caller's. */
    async markRead(userId: string, id: string): Promise<void> {
      if (!(await markRead(db, userId, id, clock()))) {
        throw new AppError('RESOURCE_NOT_FOUND', 404, 'Notification not found.');
      }
    },

    async markAllRead(userId: string): Promise<number> {
      return markAllRead(db, userId, clock());
    },
  };
}
