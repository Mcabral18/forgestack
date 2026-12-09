import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import underPressure from '@fastify/under-pressure';
import Fastify, { LogController, type FastifyInstance } from 'fastify';
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Config } from './config/env.js';
import { createDatabase, type Database } from './infrastructure/database/client.js';
import { buildLoggerOptions } from './infrastructure/logging/logger.js';
import { createRedis, type RedisConnection } from './infrastructure/redis/client.js';
import { systemRoutes } from './modules/system/index.js';
import { errorHandlerPlugin } from './plugins/error-handler.js';
import { healthPlugin } from './plugins/health.js';
import { requestContextPlugin } from './plugins/request-context.js';

/** Minimal surface of a dependency the app owns: health-checkable and closable. */
type Dependency = {
  ping: (signal: AbortSignal) => Promise<void>;
  close: () => Promise<void>;
};

export type AppDependencies = {
  database: Dependency & Partial<Database>;
  redis: Dependency & Partial<RedisConnection>;
};

export type BuildAppOptions = {
  config: Config;
  /** Injected in tests. When omitted, real PostgreSQL and Redis clients are created. */
  dependencies?: AppDependencies;
};

const REQUEST_ID_PATTERN = /^[A-Za-z0-9-]{8,64}$/;

function requestIdGenerator(config: Config): (req: IncomingMessage) => string {
  return (req) => {
    // Accept an inbound id only when a trusted proxy sets it (STACK.md §16).
    const inbound = req.headers['x-request-id'];
    if (config.trustProxy && typeof inbound === 'string' && REQUEST_ID_PATTERN.test(inbound)) {
      return inbound;
    }
    return randomUUID();
  };
}

/** Rate-limits repetitive dependency error logs (e.g. Redis reconnect loops) to one per window. */
function throttled(windowMs: number, log: (error: Error) => void): (error: Error) => void {
  let last = 0;
  return (error) => {
    const now = Date.now();
    if (now - last >= windowMs) {
      last = now;
      log(error);
    }
  };
}

/**
 * Builds a fully configured Fastify instance WITHOUT listening, so tests can use `app.inject()`.
 * The app owns its dependencies and closes them in `onClose`.
 */
export function buildApp({ config, dependencies }: BuildAppOptions): FastifyInstance {
  const app = Fastify({
    logger: buildLoggerOptions(config),
    // One log line per request is written by the request-context plugin.
    logController: new LogController({ disableRequestLogging: true }),
    genReqId: requestIdGenerator(config),
    requestIdHeader: false,
    trustProxy: config.trustProxy,
    bodyLimit: 100 * 1024,
    connectionTimeout: 10_000,
    requestTimeout: 15_000,
    // Must exceed the reverse proxy's upstream keep-alive timeout.
    keepAliveTimeout: 72_000,
    routerOptions: { maxParamLength: 100 },
    return503OnClosing: true,
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  // JSON only: rejecting text/plain forces a CORS preflight for cross-site writes (SECURITY.md).
  app.removeContentTypeParser('text/plain');

  const deps: AppDependencies = dependencies ?? {
    database: createDatabase({
      connectionString: config.databaseUrl,
      poolMax: config.dbPoolMax,
      onPoolError: throttled(30_000, (err) => {
        app.log.warn({ err }, 'PostgreSQL idle client error');
      }),
    }),
    redis: createRedis({
      url: config.redisUrl,
      onError: throttled(30_000, (err) => {
        app.log.warn({ err }, 'Redis connection error');
      }),
    }),
  };

  app.addHook('onClose', async () => {
    await Promise.allSettled([deps.database.close(), deps.redis.close()]);
  });

  void app.register(requestContextPlugin);
  void app.register(errorHandlerPlugin);
  void app.register(underPressure, {
    maxEventLoopDelay: 1_000,
    exposeStatusRoute: false,
  });

  void app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: { title: 'ForgeStack API', version: '0.1.0' },
    },
    transform: jsonSchemaTransform,
  });
  if (config.enableApiDocs) {
    void app.register(swaggerUi, { routePrefix: '/api/docs' });
  }

  void app.register(healthPlugin, {
    checks: {
      database: (signal) => deps.database.ping(signal),
      redis: (signal) => deps.redis.ping(signal),
    },
  });

  void app.register(systemRoutes, { prefix: '/api/v1' });

  return app;
}
