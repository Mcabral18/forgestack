import {
  errorResponseSchema,
  listNotificationsQuerySchema,
  markAllReadResponseSchema,
  notificationIdParamsSchema,
  notificationListResponseSchema,
  unreadCountResponseSchema,
} from '@forgestack/shared';
import type { FastifyRequest } from 'fastify';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { AppError } from '../../shared/app-error.js';
import type { NotificationService } from './service.js';

export type NotificationRoutesOptions = { notifications: NotificationService };

const errors = {
  400: errorResponseSchema,
  401: errorResponseSchema,
  403: errorResponseSchema,
  429: errorResponseSchema,
  503: errorResponseSchema,
};

function userIdOf(request: FastifyRequest): string {
  if (!request.session) throw new AppError('UNAUTHENTICATED', 401, 'Authentication required');
  return request.session.userId;
}

/** The caller's notifications under /api/v1/notifications (owner-scoped, docs/SECURITY.md). */
export const notificationRoutes: FastifyPluginCallbackZod<NotificationRoutesOptions> = (
  app,
  options,
  done,
) => {
  const { notifications } = options;
  const tags = ['notifications'];

  app.addHook('onSend', (_request, reply, payload, next) => {
    void reply.header('cache-control', 'no-store');
    next(null, payload);
  });

  app.get(
    '/',
    {
      schema: {
        tags,
        summary: 'My notifications, newest first',
        querystring: listNotificationsQuerySchema,
        response: { 200: notificationListResponseSchema, ...errors },
      },
    },
    async (request) => {
      const page = await notifications.list(userIdOf(request), request.query);
      return { success: true as const, data: page.items, meta: { pagination: page.pagination } };
    },
  );

  app.get(
    '/unread-count',
    {
      schema: {
        tags,
        summary: 'How many of my notifications are unread (capped)',
        response: { 200: unreadCountResponseSchema, ...errors },
      },
    },
    async (request) => {
      return { success: true as const, data: await notifications.unreadCount(userIdOf(request)) };
    },
  );

  app.post(
    '/:notificationId/read',
    {
      schema: {
        tags,
        summary: 'Mark one of my notifications read',
        params: notificationIdParamsSchema,
        response: { 204: z.null(), ...errors, 404: errorResponseSchema },
      },
    },
    async (request, reply) => {
      await notifications.markRead(userIdOf(request), request.params.notificationId);
      return reply.status(204).send(null);
    },
  );

  app.post(
    '/read-all',
    {
      schema: {
        tags,
        summary: 'Mark all my notifications read',
        response: { 200: markAllReadResponseSchema, ...errors },
      },
    },
    async (request) => {
      const updated = await notifications.markAllRead(userIdOf(request));
      return { success: true as const, data: { updated } };
    },
  );

  done();
};
