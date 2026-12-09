import { apiMetaResponseSchema } from '@forgestack/shared';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';

/** Public, non-sensitive API metadata. Used by the web app to verify connectivity. */
export const systemRoutes: FastifyPluginCallbackZod = (app, _opts, done) => {
  app.get(
    '/meta',
    {
      schema: {
        tags: ['system'],
        summary: 'API metadata',
        response: { 200: apiMetaResponseSchema },
      },
    },
    () => ({
      success: true as const,
      data: {
        name: 'forgestack-api',
        apiVersion: 'v1' as const,
        serverTime: new Date().toISOString(),
      },
    }),
  );
  done();
};
