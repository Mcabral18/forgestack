import type { UserRole } from '@forgestack/shared';
import type { CookieSerializeOptions } from '@fastify/cookie';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import { AppError } from '../shared/app-error.js';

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
    /** preHandler: 401 unless the request carries a valid session cookie. */
    authenticate: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
}

export type AuthenticatePluginOptions = {
  cookieName: string;
  clearCookieOptions: CookieSerializeOptions;
  resolveSession: ResolveSession;
};

/**
 * Session authentication (STACK.md §11.2). Routes opt in with `preHandler: app.authenticate`.
 * Phase 3 replaces opt-in with deny-by-default route declarations.
 */
export const authenticatePlugin = fp<AuthenticatePluginOptions>(
  (app: FastifyInstance, options, done) => {
    app.decorateRequest('session', null);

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
      request.session = { ...result.session, token };
    });

    done();
  },
  { name: 'authenticate', dependencies: ['@fastify/cookie'] },
);
