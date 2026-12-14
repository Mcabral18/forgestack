import cookie from '@fastify/cookie';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import underPressure from '@fastify/under-pressure';
import Fastify, { LogController, type FastifyInstance } from 'fastify';
import {
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { DestinationStream } from 'pino';
import type { Config } from './config/env.js';
import { createDatabase, type Database } from './infrastructure/database/client.js';
import { buildLoggerOptions, REDACT_PATHS } from './infrastructure/logging/logger.js';
import { createRedis, type RedisConnection } from './infrastructure/redis/client.js';
import { sessionCookieName } from './modules/auth/cookies.js';
import { accountRoutes, authRoutes, createAuth, STEP_UP_WINDOW_MS } from './modules/auth/index.js';
import { adminRoutes, createAdminService } from './modules/admin/index.js';
import { createDashboardService, dashboardRoutes } from './modules/dashboard/index.js';
import { createNotificationService, notificationRoutes } from './modules/notifications/index.js';
import { createProjectService, projectRoutes } from './modules/projects/index.js';
import { systemRoutes } from './modules/system/index.js';
import { createTaskService, taskRoutes } from './modules/tasks/index.js';
import { createOutbox, type RunningOutbox } from './outbox-handlers.js';
import { authenticatePlugin } from './plugins/authenticate.js';
import { csrfPlugin } from './plugins/csrf.js';
import { openApiTransform, securitySchemes } from './plugins/openapi.js';
import { errorHandlerPlugin } from './plugins/error-handler.js';
import { RATE_LIMIT_POLICY, rateLimitPlugin, type RateLimitPolicy } from './plugins/rate-limit.js';
import { healthPlugin } from './plugins/health.js';
import { requestContextPlugin } from './plugins/request-context.js';
import { systemClock, type Clock } from './shared/clock.js';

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
  /** Time source for expiry rules. Tests pass a controllable clock. */
  clock?: Clock;
  /** Tests capture log output here (e.g. to prove that secrets are never logged). */
  logStream?: DestinationStream;
  /** Tests raise the limits so unrelated suites are not throttled. */
  rateLimitPolicy?: RateLimitPolicy;
};

const REQUEST_ID_PATTERN = /^[A-Za-z0-9-]{8,64}$/;

function requestIdGenerator(config: Config): (req: IncomingMessage) => string {
  return (req) => {
    // Accept an inbound id only when a trusted proxy sets it (STACK.md §16).
    const inbound = req.headers['x-request-id'];
    // Only with fixed proxy addresses: with a hop count, a direct caller could set it.
    if (
      Array.isArray(config.trustProxy) &&
      typeof inbound === 'string' &&
      REQUEST_ID_PATTERN.test(inbound)
    ) {
      return inbound;
    }
    return randomUUID();
  };
}

/**
 * A hop count becomes a trust function (Fastify accepts a number at runtime, but its types do
 * not): the first `hops` addresses, counted from the socket, are trusted proxies.
 */
function trustProxySetting(
  value: Config['trustProxy'],
): string[] | boolean | ((address: string, hop: number) => boolean) {
  if (typeof value === 'number') return (_address, hop) => hop < value;
  return value;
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

function createInProcessOutbox(
  app: FastifyInstance,
  config: Config,
  deps: AppDependencies,
  clock: Clock,
): RunningOutbox {
  const { db } = deps.database;
  if (!db || !config.email) {
    throw new Error('OUTBOX_WORKER_IN_PROCESS needs a real database and SMTP configuration');
  }
  const logger = app.log.child({ process: 'outbox-worker' });
  const outbox = createOutbox({ db, config, email: config.email, logger, clock });
  app.addHook('onReady', (done) => {
    outbox.start();
    done();
  });
  return outbox;
}

/**
 * Builds a fully configured Fastify instance WITHOUT listening, so tests can use `app.inject()`.
 * The app owns its dependencies and closes them in `onClose`.
 */
export function buildApp({
  config,
  dependencies,
  clock = systemClock,
  logStream,
  rateLimitPolicy = RATE_LIMIT_POLICY,
}: BuildAppOptions): FastifyInstance {
  const app = Fastify({
    logger: logStream
      ? {
          level: config.logLevel,
          redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
          stream: logStream,
        }
      : buildLoggerOptions(config),
    // One log line per request is written by the request-context plugin.
    logController: new LogController({ disableRequestLogging: true }),
    genReqId: requestIdGenerator(config),
    requestIdHeader: false,
    trustProxy: trustProxySetting(config.trustProxy),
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

  // Staging only: run the outbox worker inside this process (docs/adr/0001).
  const inProcessOutbox =
    config.outboxWorkerInProcess && config.email
      ? createInProcessOutbox(app, config, deps, clock)
      : null;

  app.addHook('onClose', async () => {
    // The worker uses the database: stop it (and let its batch finish) before closing the pool.
    await inProcessOutbox?.stop();
    await Promise.allSettled([deps.database.close(), deps.redis.close()]);
  });

  void app.register(requestContextPlugin);
  void app.register(errorHandlerPlugin);
  // CSRF layer 2 (Origin / Fetch Metadata) on every state-changing request (STACK.md §11.3).
  void app.register(csrfPlugin, { appOrigin: config.appOrigin });
  // Before every route, so the global limit applies to all of them (health checks excepted).
  void app.register(rateLimitPlugin, {
    ...(deps.redis.client ? { redis: deps.redis.client } : {}),
    global: rateLimitPolicy.global,
  });
  void app.register(underPressure, {
    maxEventLoopDelay: 1_000,
    exposeStatusRoute: false,
  });

  void app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: { title: 'ForgeStack API', version: '0.1.0' },
      components: { securitySchemes: securitySchemes(sessionCookieName(config.isProduction)) },
    },
    transform: openApiTransform,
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

  // Authentication needs the real database and Redis. Unit tests that inject fakes skip it.
  const { db } = deps.database;
  const redisClient = deps.redis.client;
  if (db && redisClient) {
    const auth = createAuth({ db, redis: redisClient, config, clock, logger: app.log });
    void app.register(cookie);
    void app.register(authenticatePlugin, {
      cookieName: auth.cookieName,
      clearCookieOptions: auth.clearCookieOptions,
      resolveSession: (token) => auth.sessions.resolve(token),
      writeLimits: rateLimitPolicy.userWrites,
      clock,
      stepUpWindowMs: STEP_UP_WINDOW_MS,
    });
    const cookieSettings = {
      cookieName: auth.cookieName,
      cookieOptions: auth.cookieOptions,
      clearCookieOptions: auth.clearCookieOptions,
    };
    void app.register(authRoutes, {
      prefix: '/api/v1/auth',
      service: auth.service,
      account: auth.account,
      limits: rateLimitPolicy,
      ...cookieSettings,
    });
    void app.register(accountRoutes, {
      prefix: '/api/v1/me',
      account: auth.account,
      limits: rateLimitPolicy,
      ...cookieSettings,
    });
    void app.register(projectRoutes, {
      prefix: '/api/v1/projects',
      projects: createProjectService({ db, clock }),
    });
    void app.register(taskRoutes, { prefix: '/api/v1', tasks: createTaskService({ db, clock }) });
    void app.register(notificationRoutes, {
      prefix: '/api/v1/notifications',
      notifications: createNotificationService({ db, clock }),
    });
    void app.register(dashboardRoutes, {
      prefix: '/api/v1/dashboard',
      dashboard: createDashboardService({ db, clock }),
    });
    void app.register(adminRoutes, { prefix: '/api/v1/admin', admin: createAdminService({ db }) });
  }

  return app;
}
