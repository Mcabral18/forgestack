import type { UserRole } from '@forgestack/shared';
import type { CookieSerializeOptions } from '@fastify/cookie';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import { AppError } from '../shared/app-error.js';
import { tokenMatchesHash } from '../shared/crypto.js';
import { csrfError, isUnsafeMethod } from './csrf.js';
import type { LimitRule } from './rate-limit.js';

export const CSRF_HEADER = 'x-csrf-token';

/** What a route handler knows about the caller after `authenticate`. */
export type RequestSession = {
  id: string;
  userId: string;
  role: UserRole;
  csrfHash: Buffer;
  reauthenticatedAt: Date;
  /** Raw cookie token: kept in memory for this request only, never logged or stored. */
  token: string;
};

export type ResolveSession = (
  token: string,
) => Promise<
  | { status: 'active'; session: Omit<RequestSession, 'token'> }
  | { status: 'expired' }
  | { status: 'invalid' }
>;

declare module 'fastify' {
  interface FastifyRequest {
    session: RequestSession | null;
  }
  interface FastifyInstance {
    /**
     * preHandler: 401 unless the request carries a valid session cookie. On state-changing
     * methods it also requires the session's CSRF token in `X-CSRF-Token` (403 `CSRF_INVALID`).
     */
    authenticate: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
}

export type AuthenticatePluginOptions = {
  cookieName: string;
  clearCookieOptions: CookieSerializeOptions;
  resolveSession: ResolveSession;
  /** Per-user limit on authenticated writes (needs the rate-limit plugin registered first). */
  writeLimits?: readonly LimitRule[];
};

/**
 * Session authentication (STACK.md §11.2) and the CSRF synchronizer token check. Routes opt in
 * with `preHandler: app.authenticate`.
 * Phase 3 replaces opt-in with deny-by-default route declarations.
 */
export const authenticatePlugin = fp<AuthenticatePluginOptions>(
  (app: FastifyInstance, options, done) => {
    app.decorateRequest('session', null);
    const limitWrites = options.writeLimits ? app.limit(options.writeLimits) : null;

    app.decorate('authenticate', async (request: FastifyRequest, reply: FastifyReply) => {
      const token = request.cookies[options.cookieName];
      if (!token) {
        throw new AppError('UNAUTHENTICATED', 401, 'Authentication required');
      }
      const result = await options.resolveSession(token);
      if (result.status !== 'active') {
        void reply.clearCookie(options.cookieName, options.clearCookieOptions);
        throw result.status === 'expired'
          ? new AppError('SESSION_EXPIRED', 401, 'Your session has expired. Please sign in again.')
          : new AppError('UNAUTHENTICATED', 401, 'Authentication required');
      }
      if (isUnsafeMethod(request.method)) {
        // Layer 3 of the CSRF defence (STACK.md §11.3): constant-time compare of hashes.
        const presented = request.headers[CSRF_HEADER];
        if (
          typeof presented !== 'string' ||
          !tokenMatchesHash(presented, result.session.csrfHash)
        ) {
          request.log.warn({ csrf: 'token' }, 'CSRF token missing or invalid');
          throw csrfError();
        }
      }
      request.session = { ...result.session, token };
      if (limitWrites && isUnsafeMethod(request.method))
        await limitWrites.call(app, request, reply);
    });

    done();
  },
  { name: 'authenticate', dependencies: ['@fastify/cookie'] },
);
