import type { UserRole } from '@forgestack/shared';
import type { CookieSerializeOptions } from '@fastify/cookie';
import type {
  FastifyInstance,
  FastifyReply,
  FastifyRequest,
  onRequestAsyncHookHandler,
  RouteOptions,
} from 'fastify';
import fp from 'fastify-plugin';
import { AppError } from '../shared/app-error.js';
import type { Clock } from '../shared/clock.js';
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

/**
 * Who may call a route (STACK.md §12.5). Every route under /api/v1 requires a session unless it
 * declares `config: { auth: 'none' }` (public) or `'optional'` (the handler checks itself).
 */
export type RouteAuth = 'required' | 'optional' | 'none';

declare module 'fastify' {
  interface FastifyContextConfig {
    auth?: RouteAuth;
  }
  interface FastifyRequest {
    session: RequestSession | null;
  }
  interface FastifyInstance {
    /**
     * Route hook: 401 unless the request carries a valid session cookie. On state-changing
     * methods it also requires the session's CSRF token in `X-CSRF-Token` (403 `CSRF_INVALID`).
     */
    authenticate: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
    /** preHandler after authentication: 403 REAUTH_REQUIRED unless the password was entered recently. */
    requireStepUp: (request: FastifyRequest) => Promise<void>;
    /** Declared auth requirement of every /api/v1 route registered after this plugin. */
    routeAuth: Map<string, RouteAuth>;
  }
}

export type AuthenticatePluginOptions = {
  cookieName: string;
  clearCookieOptions: CookieSerializeOptions;
  resolveSession: ResolveSession;
  /** Per-user limit on authenticated writes (needs the rate-limit plugin registered first). */
  writeLimits?: readonly LimitRule[];
  clock: Clock;
  /** How recently the password must have been entered for `requireStepUp` routes. */
  stepUpWindowMs: number;
};

const API_PREFIX = '/api/v1/';

/**
 * Runs `authenticate` first in onRequest: before the body is parsed and validated, so an
 * anonymous caller gets 401 and learns nothing about a route's schema.
 */
function withAuthenticate(route: RouteOptions, authenticate: onRequestAsyncHookHandler): void {
  const existing = route.onRequest;
  const list = existing === undefined ? [] : Array.isArray(existing) ? existing : [existing];
  // Idempotent: the automatic HEAD route may reuse the GET route's handlers.
  if (list[0] === authenticate) return;
  route.onRequest = [authenticate, ...list];
}

/**
 * Session authentication (STACK.md §11.2) and the CSRF synchronizer token check.
 * Deny by default: every /api/v1 route registered after this plugin gets `authenticate` as its
 * first onRequest hook, unless it declares `config.auth` as 'none' or 'optional'.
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

    app.decorate('requireStepUp', (request: FastifyRequest) => {
      const session = request.session;
      if (!session) {
        return Promise.reject(new AppError('UNAUTHENTICATED', 401, 'Authentication required'));
      }
      if (
        options.clock().getTime() - session.reauthenticatedAt.getTime() >
        options.stepUpWindowMs
      ) {
        return Promise.reject(
          new AppError('REAUTH_REQUIRED', 403, 'Please enter your password again to continue.'),
        );
      }
      return Promise.resolve();
    });

    app.decorate('routeAuth', new Map<string, RouteAuth>());
    app.addHook('onRoute', (route) => {
      if (!route.url.startsWith(API_PREFIX)) return;
      const auth: RouteAuth = route.config?.auth ?? 'required';
      const methods = Array.isArray(route.method) ? route.method : [route.method];
      for (const method of methods) app.routeAuth.set(`${method} ${route.url}`, auth);
      if (auth === 'required') withAuthenticate(route, app.authenticate);
    });

    done();
  },
  { name: 'authenticate', dependencies: ['@fastify/cookie'] },
);
