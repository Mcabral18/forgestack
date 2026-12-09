import type { FastifyInstance } from 'fastify';
import fp from 'fastify-plugin';

/**
 * Echoes the request id to the client and writes exactly one log line per request.
 * Only the route pattern is logged (not the raw URL) so tokens in query strings never reach logs.
 */
export const requestContextPlugin = fp(
  (app: FastifyInstance, _opts: unknown, done: (err?: Error) => void) => {
    app.addHook('onRequest', (request, reply, next) => {
      void reply.header('x-request-id', request.id);
      next();
    });

    app.addHook('onResponse', (request, reply, next) => {
      request.log.info(
        {
          method: request.method,
          route: request.routeOptions.url ?? 'unmatched',
          statusCode: reply.statusCode,
          responseTimeMs: Math.round(reply.elapsedTime * 100) / 100,
        },
        'request completed',
      );
      next();
    });

    done();
  },
  { name: 'request-context' },
);
