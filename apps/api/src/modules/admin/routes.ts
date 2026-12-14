import {
  adminListAuditLogsQuerySchema,
  adminListUsersQuerySchema,
  adminUserListResponseSchema,
  auditLogListResponseSchema,
  errorResponseSchema,
  hasAdminAccess,
} from '@forgestack/shared';
import type { FastifyRequest } from 'fastify';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { AppError } from '../../shared/app-error.js';
import type { AdminActor, AdminService } from './service.js';

export type AdminRoutesOptions = { admin: AdminService };

const errors = {
  400: errorResponseSchema,
  401: errorResponseSchema,
  403: errorResponseSchema,
  429: errorResponseSchema,
  503: errorResponseSchema,
};

function actorOf(request: FastifyRequest): AdminActor {
  if (!request.session) throw new AppError('UNAUTHENTICATED', 401, 'Authentication required');
  return { userId: request.session.userId, ip: request.ip || null, requestId: request.id };
}

/**
 * /api/v1/admin: a session (deny-by-default) and a global admin role on every route of this
 * plugin. The role comes from the session lookup, so a change applies within the session
 * cache TTL (60 s).
 */
export const adminRoutes: FastifyPluginCallbackZod<AdminRoutesOptions> = (app, options, done) => {
  const { admin } = options;
  const tags = ['admin'];

  app.addHook('preHandler', (request, _reply, next) => {
    const role = request.session?.role;
    if (role === undefined) {
      next(new AppError('UNAUTHENTICATED', 401, 'Authentication required'));
    } else if (!hasAdminAccess(role)) {
      next(new AppError('FORBIDDEN', 403, 'Administrator access is required.'));
    } else {
      next();
    }
  });

  app.addHook('onSend', (_request, reply, payload, next) => {
    void reply.header('cache-control', 'no-store');
    next(null, payload);
  });

  app.get(
    '/users',
    {
      schema: {
        tags,
        summary: 'List accounts, newest first (admin)',
        querystring: adminListUsersQuerySchema,
        response: { 200: adminUserListResponseSchema, ...errors },
      },
    },
    async (request) => {
      const page = await admin.listUsers(actorOf(request), request.query);
      return { success: true as const, data: page.items, meta: { pagination: page.pagination } };
    },
  );

  app.get(
    '/audit-logs',
    {
      schema: {
        tags,
        summary: 'Read the audit trail, newest first, filtered by actor, action, resource, time',
        querystring: adminListAuditLogsQuerySchema,
        response: { 200: auditLogListResponseSchema, ...errors },
      },
    },
    async (request) => {
      const page = await admin.listAuditLogs(actorOf(request), request.query);
      return { success: true as const, data: page.items, meta: { pagination: page.pagination } };
    },
  );

  done();
};
