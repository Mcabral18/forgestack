import { dashboardResponseSchema, errorResponseSchema } from '@forgestack/shared';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { AppError } from '../../shared/app-error.js';
import type { DashboardService } from './service.js';

export type DashboardRoutesOptions = { dashboard: DashboardService };

/** GET /api/v1/dashboard: the caller's own aggregates. */
export const dashboardRoutes: FastifyPluginCallbackZod<DashboardRoutesOptions> = (
  app,
  options,
  done,
) => {
  app.get(
    '/',
    {
      schema: {
        tags: ['dashboard'],
        summary: 'My projects with task counts, my open tasks and the overdue ones',
        response: {
          200: dashboardResponseSchema,
          401: errorResponseSchema,
          429: errorResponseSchema,
          503: errorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      if (!request.session) throw new AppError('UNAUTHENTICATED', 401, 'Authentication required');
      void reply.header('cache-control', 'no-store');
      return {
        success: true as const,
        data: await options.dashboard.get(request.session.userId),
      };
    },
  );
  done();
};
