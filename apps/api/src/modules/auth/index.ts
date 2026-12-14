import type { FastifyBaseLogger } from 'fastify';
import type { Redis } from 'ioredis';
import type { Config } from '../../config/env.js';
import type { Db } from '../../infrastructure/database/client.js';
import type { Clock } from '../../shared/clock.js';
import { clearedSessionCookieOptions, sessionCookieName, sessionCookieOptions } from './cookies.js';
import { createAccountService } from './account-service.js';
import { createPasswordHasher } from './password.js';
import { createAuthService } from './service.js';
import { createSessionService } from './sessions.js';

export { accountRoutes, type AccountRoutesOptions } from './account-routes.js';
export { AUTH_CLEANUP_INTERVAL_MS, cleanupExpiredAuthData } from './cleanup.js';
export {
  createAuthEmailHandlers,
  emailLink,
  SEND_EMAIL_CHANGE_JOB,
  SEND_PASSWORD_RESET_EMAIL_JOB,
  SEND_VERIFICATION_EMAIL_JOB,
} from './emails.js';
export { authRoutes, type AuthRoutesOptions } from './routes.js';
export { deriveCsrfToken, STEP_UP_WINDOW_MS } from './sessions.js';

/** Wires the auth module's services from the app's dependencies. */
export function createAuth(deps: {
  db: Db;
  redis: Redis;
  config: Pick<Config, 'argon2' | 'isProduction'>;
  clock: Clock;
  logger: Pick<FastifyBaseLogger, 'warn'>;
}) {
  const hasher = createPasswordHasher(deps.config.argon2);
  const sessions = createSessionService({
    db: deps.db,
    redis: deps.redis,
    clock: deps.clock,
    logger: deps.logger,
  });
  const service = createAuthService({ db: deps.db, hasher, sessions, clock: deps.clock });
  const account = createAccountService({ db: deps.db, hasher, sessions, clock: deps.clock });
  return {
    hasher,
    sessions,
    service,
    account,
    cookieName: sessionCookieName(deps.config.isProduction),
    cookieOptions: sessionCookieOptions(deps.config.isProduction),
    clearCookieOptions: clearedSessionCookieOptions(deps.config.isProduction),
  };
}

export type Auth = ReturnType<typeof createAuth>;
