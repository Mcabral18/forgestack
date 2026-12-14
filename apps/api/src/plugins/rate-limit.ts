import rateLimit, { normalizeIP, type CreateRateLimitOptions } from '@fastify/rate-limit';
import type { FastifyInstance, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import fp from 'fastify-plugin';
import type { Redis } from 'ioredis';
import { once } from 'node:events';
import { AppError } from '../shared/app-error.js';
import { sha256 } from '../shared/crypto.js';

const MINUTE = 60_000;
/** How long a fail-closed rule waits for a (re)connecting Redis before answering 503. */
const REDIS_READY_WAIT_MS = 1_000;
const HOUR = 60 * MINUTE;

/** What a counter is keyed by. Emails are hashed, so Redis never holds an address. */
export type LimitKey = 'ip' | 'email' | 'user';

export type LimitRule = {
  /** Unique per rule: part of the Redis key. */
  name: string;
  key: LimitKey;
  max: number;
  windowMs: number;
  /** Redis down → 503 (auth routes) instead of letting requests through unlimited. */
  failClosed: boolean;
  /** After `max`, each further attempt doubles the wait. */
  backoff?: boolean;
};

export type RateLimitPolicy = {
  /** Every route except health, per client IP. Fails open. */
  global: {
    max: number;
    windowMs: number;
    /** Redis key prefix of the global counters (default `rl:`). Tests use their own. */
    namespace?: string;
  };
  login: readonly LimitRule[];
  register: readonly LimitRule[];
  resendVerification: readonly LimitRule[];
  passwordResetRequest: readonly LimitRule[];
  passwordResetConfirm: readonly LimitRule[];
  /** Routes that check the current password of a signed-in user (step-up, password change). */
  passwordCheck: readonly LimitRule[];
  /** Every authenticated write, per user. Fails open. */
  userWrites: readonly LimitRule[];
};

/** docs/SECURITY.md → Rate limiting policy. Provisional values: tune from observed traffic. */
export const RATE_LIMIT_POLICY: RateLimitPolicy = {
  global: { max: 300, windowMs: MINUTE },
  login: [
    { name: 'login-ip-min', key: 'ip', max: 10, windowMs: MINUTE, failClosed: true },
    { name: 'login-ip-hour', key: 'ip', max: 50, windowMs: HOUR, failClosed: true },
    {
      name: 'login-email',
      key: 'email',
      max: 5,
      windowMs: 15 * MINUTE,
      failClosed: true,
      backoff: true,
    },
  ],
  register: [{ name: 'register-ip', key: 'ip', max: 5, windowMs: HOUR, failClosed: true }],
  resendVerification: [
    { name: 'resend-email', key: 'email', max: 3, windowMs: HOUR, failClosed: true },
    { name: 'resend-ip', key: 'ip', max: 10, windowMs: HOUR, failClosed: true },
  ],
  passwordResetRequest: [
    { name: 'reset-email', key: 'email', max: 3, windowMs: HOUR, failClosed: true },
    { name: 'reset-ip', key: 'ip', max: 10, windowMs: HOUR, failClosed: true },
  ],
  passwordResetConfirm: [
    { name: 'reset-confirm-ip', key: 'ip', max: 10, windowMs: HOUR, failClosed: true },
  ],
  passwordCheck: [
    { name: 'password-check-user', key: 'user', max: 5, windowMs: 15 * MINUTE, failClosed: true },
  ],
  userWrites: [{ name: 'user-writes', key: 'user', max: 120, windowMs: MINUTE, failClosed: false }],
};

// The plugin honours `exponentialBackoff` per limiter at runtime; its types omit it.
type LimiterOptions = CreateRateLimitOptions & { exponentialBackoff?: boolean };

function limiterOptions(rule: LimitRule): LimiterOptions {
  return {
    max: rule.max,
    timeWindow: rule.windowMs,
    exponentialBackoff: rule.backoff ?? false,
    skipOnError: !rule.failClosed,
    keyGenerator: (request) => `${rule.name}:${keyOf(request, rule.key) ?? ''}`,
  };
}

declare module 'fastify' {
  interface FastifyInstance {
    /** preHandler enforcing every rule in order; 429 `RATE_LIMITED` with `Retry-After`. */
    limit: (rules: readonly LimitRule[]) => preHandlerAsyncHookHandler;
  }
}

export type RateLimitPluginOptions = {
  /** Shared Redis client. Without one (unit tests only) counters live in memory. */
  redis?: Redis;
  global: RateLimitPolicy['global'];
};

function keyOf(request: FastifyRequest, key: LimitKey): string | null {
  switch (key) {
    case 'ip':
      return normalizeIP(request.ip);
    case 'user':
      return request.session?.userId ?? null;
    case 'email': {
      // preHandler: the body is already validated and normalized (trimmed, lower case).
      const body = request.body as { email?: unknown } | undefined;
      return typeof body?.email === 'string' ? sha256(body.email).toString('hex') : null;
    }
  }
}

function rateLimited(retryAfterSeconds: number): AppError {
  return new AppError(
    'RATE_LIMITED',
    429,
    `Too many attempts. Try again in ${String(retryAfterSeconds)} seconds.`,
  );
}

/**
 * `@fastify/rate-limit` with a Redis store (STACK.md §2, docs/SECURITY.md → Rate limiting):
 * - a global per-IP limit on every route except health checks, failing open;
 * - `app.limit(rules)` for stricter, multi-key limits on sensitive routes. A rule marked
 *   `failClosed` answers 503 when Redis cannot be reached, so brute-force protection never
 *   silently disappears.
 * The client IP comes from Fastify's `trustProxy` setting (TRUST_PROXY).
 */
export const rateLimitPlugin = fp<RateLimitPluginOptions>(
  async (app: FastifyInstance, options) => {
    await app.register(rateLimit, {
      global: true,
      max: options.global.max,
      timeWindow: options.global.windowMs,
      ...(options.redis ? { redis: options.redis } : {}),
      nameSpace: options.global.namespace ?? 'rl:',
      skipOnError: true,
      // Health checks run every few seconds and must never be throttled (or spend Redis calls).
      allowList: (request) => request.url.startsWith('/health/'),
      errorResponseBuilder: (_request, context) => rateLimited(Math.ceil(context.ttl / 1000)),
    });

    app.decorate('limit', (rules: readonly LimitRule[]) => {
      const checks = rules.map((rule) => ({
        rule,
        check: app.createRateLimit(limiterOptions(rule)),
      }));

      return async (request, reply) => {
        for (const { rule, check } of checks) {
          if (keyOf(request, rule.key) === null) continue;
          let result;
          try {
            // Right after startup or during a reconnect the client is not ready, and with the
            // offline queue disabled a command would fail at once: wait briefly instead.
            if (options.redis && options.redis.status !== 'ready') {
              await once(options.redis, 'ready', {
                signal: AbortSignal.timeout(REDIS_READY_WAIT_MS),
              });
            }
            result = await check(request);
          } catch (error) {
            request.log.warn({ err: error, limit: rule.name }, 'Rate limit store unavailable');
            if (!rule.failClosed) continue;
            throw new AppError('SERVICE_UNAVAILABLE', 503, 'Service temporarily unavailable');
          }
          if (!result.isAllowed && result.isExceeded) {
            const retryAfter = Math.max(1, result.ttlInSeconds);
            request.log.info({ limit: rule.name }, 'Rate limit exceeded');
            void reply.header('retry-after', String(retryAfter));
            throw rateLimited(retryAfter);
          }
        }
      };
    });
  },
  { name: 'rate-limit' },
);
