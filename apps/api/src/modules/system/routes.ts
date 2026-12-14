import { apiMetaResponseSchema, errorResponseSchema } from '@forgestack/shared';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';

/** Public, non-sensitive API metadata. Used by the web app to verify connectivity. */
export const systemRoutes: FastifyPluginCallbackZod = (app, _opts, done) => {
  app.get(
    '/meta',
    {
      // Registered before the authenticate plugin; stated here for the OpenAPI document.
      config: { auth: 'none' },
      schema: {
        tags: ['system'],
        summary: 'API metadata',
        response: { 200: apiMetaResponseSchema, 429: errorResponseSchema },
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
