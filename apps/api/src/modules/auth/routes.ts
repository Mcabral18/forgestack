import {
  acceptedResponseSchema,
  errorResponseSchema,
  loginBodySchema,
  registerBodySchema,
  resendVerificationBodySchema,
  sessionResponseSchema,
  verifyEmailBodySchema,
} from '@forgestack/shared';
import type { CookieSerializeOptions } from '@fastify/cookie';
import type { FastifyRequest } from 'fastify';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { AppError } from '../../shared/app-error.js';
import { ACCEPTED_MESSAGE, type AuthService, type RequestContext } from './service.js';
import { deriveCsrfToken } from './sessions.js';

export type AuthRoutesOptions = {
  service: AuthService;
  cookieName: string;
  cookieOptions: CookieSerializeOptions;
  clearCookieOptions: CookieSerializeOptions;
};

function requestContext(request: FastifyRequest): RequestContext {
  const userAgent = request.headers['user-agent'];
  return {
    ip: request.ip || null,
    userAgent: typeof userAgent === 'string' ? userAgent : null,
    requestId: request.id,
  };
}

const accepted = { success: true as const, data: { message: ACCEPTED_MESSAGE } };
const errors = {
  400: errorResponseSchema,
  401: errorResponseSchema,
  403: errorResponseSchema,
  503: errorResponseSchema,
};

/**
 * Authentication endpoints under /api/v1/auth (docs/ARCHITECTURE.md → Authentication flow).
 * Rate limits and CSRF enforcement arrive in Phase 3.
 */
export const authRoutes: FastifyPluginCallbackZod<AuthRoutesOptions> = (app, options, done) => {
  const { service, cookieName, cookieOptions, clearCookieOptions } = options;

  // Auth responses carry personal data or tokens: never cache them anywhere.
  app.addHook('onSend', (_request, reply, payload, next) => {
    void reply.header('cache-control', 'no-store');
    next(null, payload);
  });

  app.post(
    '/register',
    {
      schema: {
        tags: ['auth'],
        summary: 'Create an account (sends a verification email)',
        body: registerBodySchema,
        response: { 202: acceptedResponseSchema, ...errors },
      },
    },
    async (request, reply) => {
      await service.register(request.body, requestContext(request));
      return reply.status(202).send(accepted);
    },
  );

  app.post(
    '/verify-email',
    {
      schema: {
        tags: ['auth'],
        summary: 'Confirm an email address with the token from the email',
        body: verifyEmailBodySchema,
        response: { 200: acceptedResponseSchema, ...errors },
      },
    },
    async (request) => {
      await service.verifyEmail(request.body.token, requestContext(request));
      return { success: true as const, data: { message: 'Your email address is confirmed.' } };
    },
  );

  app.post(
    '/verify-email/resend',
    {
      schema: {
        tags: ['auth'],
        summary: 'Send the verification email again',
        body: resendVerificationBodySchema,
        response: { 202: acceptedResponseSchema, ...errors },
      },
    },
    async (request, reply) => {
      await service.resendVerification(request.body.email);
      return reply.status(202).send(accepted);
    },
  );

  app.post(
    '/login',
    {
      schema: {
        tags: ['auth'],
        summary: 'Sign in; sets the session cookie',
        body: loginBodySchema,
        response: { 200: sessionResponseSchema, ...errors },
      },
    },
    async (request, reply) => {
      const result = await service.login(
        { ...request.body, previousToken: request.cookies[cookieName] },
        requestContext(request),
      );
      void reply.setCookie(cookieName, result.token, cookieOptions);
      return { success: true as const, data: { user: result.user, csrfToken: result.csrfToken } };
    },
  );

  app.post(
    '/logout',
    {
      schema: {
        tags: ['auth'],
        summary: 'Sign out; deletes the session and clears the cookie',
        response: { 204: z.null(), ...errors },
      },
    },
    async (request, reply) => {
      const token = request.cookies[cookieName];
      if (token) {
        // Resolve first so the audit entry names the user. An invalid cookie is just cleared.
        try {
          await app.authenticate(request, reply);
        } catch (error) {
          if (!(error instanceof AppError)) throw error;
        }
        if (request.session) await service.logout(request.session, requestContext(request));
      }
      void reply.clearCookie(cookieName, clearCookieOptions);
      return reply.status(204).send(null);
    },
  );

  app.get(
    '/session',
    {
      preHandler: app.authenticate,
      schema: {
        tags: ['auth'],
        summary: 'Current user and CSRF token (kept in memory by the SPA)',
        response: { 200: sessionResponseSchema, ...errors },
      },
    },
    async (request) => {
      const session = request.session;
      if (!session) throw new AppError('UNAUTHENTICATED', 401, 'Authentication required');
      const user = await service.sessionUser(session.userId);
      return {
        success: true as const,
        data: { user, csrfToken: deriveCsrfToken(session.token) },
      };
    },
  );

  done();
};
