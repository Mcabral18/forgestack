import { z } from 'zod';
import { successResponseSchema } from './envelope.js';
import { paginatedResponseSchema, paginationQuerySchema } from './pagination.js';
import { PROJECT_ROLES } from './projects.js';

export const NOTIFICATION_TYPES = ['task.assigned', 'project.member_added'] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/** The unread count stops here; the UI shows "99+" well before. */
export const UNREAD_COUNT_CAP = 1000;

/**
 * What each notification carries: a snapshot of names taken when it happened. Render as text
 * only. Ids let the UI link to the resource; opening it checks access again.
 */
export const taskAssignedDataSchema = z.object({
  projectId: z.uuid(),
  projectName: z.string().max(100),
  taskId: z.uuid(),
  taskTitle: z.string().max(200),
  actorName: z.string().max(100),
});
export const memberAddedDataSchema = z.object({
  projectId: z.uuid(),
  projectName: z.string().max(100),
  role: z.enum(PROJECT_ROLES),
  actorName: z.string().max(100),
});

const base = { id: z.uuid(), readAt: z.iso.datetime().nullable(), createdAt: z.iso.datetime() };

export const notificationSchema = z.discriminatedUnion('type', [
  z.object({ ...base, type: z.literal('task.assigned'), data: taskAssignedDataSchema }),
  z.object({ ...base, type: z.literal('project.member_added'), data: memberAddedDataSchema }),
]);
export type Notification = z.infer<typeof notificationSchema>;

export const notificationIdParamsSchema = z.object({ notificationId: z.uuid() }).strict();

export const listNotificationsQuerySchema = paginationQuerySchema
  .extend({
    /** `true`: only unread ones. */
    unread: z
      .enum(['true', 'false'])
      .transform((value) => value === 'true')
      .optional(),
  })
  .strict();
export type ListNotificationsQuery = z.infer<typeof listNotificationsQuerySchema>;

export const notificationListResponseSchema = paginatedResponseSchema(notificationSchema);
export const unreadCountResponseSchema = successResponseSchema(
  z.object({ count: z.number().int().min(0), capped: z.boolean() }),
);
export const markAllReadResponseSchema = successResponseSchema(
  z.object({ updated: z.number().int().min(0) }),
);
