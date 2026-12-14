import {
  acceptedResponseSchema,
  errorResponseSchema,
  loginBodySchema,
  confirmEmailChangeBodySchema,
  passwordResetConfirmBodySchema,
  passwordResetRequestBodySchema,
  reauthenticateBodySchema,
  registerBodySchema,
  resendVerificationBodySchema,
  sessionResponseSchema,
  verifyEmailBodySchema,
} from '@forgestack/shared';
import type { CookieSerializeOptions } from '@fastify/cookie';
import type { FastifyRequest } from 'fastify';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { RateLimitPolicy } from '../../plugins/rate-limit.js';
import { AppError } from '../../shared/app-error.js';
import type { AccountService } from './account-service.js';
import { ACCEPTED_MESSAGE, type AuthService, type RequestContext } from './service.js';
import { deriveCsrfToken } from './sessions.js';

export type AuthRoutesOptions = {
  service: AuthService;
  account: AccountService;
  cookieName: string;
  cookieOptions: CookieSerializeOptions;
  clearCookieOptions: CookieSerializeOptions;
  limits: RateLimitPolicy;
};

export function requestContext(request: FastifyRequest): RequestContext {
  const userAgent = request.headers['user-agent'];
  return {
    ip: request.ip || null,
    userAgent: typeof userAgent === 'string' ? userAgent : null,
    requestId: request.id,
  };
}

export const accepted = { success: true as const, data: { message: ACCEPTED_MESSAGE } };
export const errors = {
  400: errorResponseSchema,
  401: errorResponseSchema,
  403: errorResponseSchema,
  429: errorResponseSchema,
  503: errorResponseSchema,
};

/**
 * Authentication endpoints under /api/v1/auth (docs/ARCHITECTURE.md → Authentication flow).
 * CSRF: Origin/Fetch Metadata on every write (csrf plugin); the token on authenticated writes.
 */
export const authRoutes: FastifyPluginCallbackZod<AuthRoutesOptions> = (app, options, done) => {
  const { service, account, cookieName, cookieOptions, clearCookieOptions, limits } = options;

  // Auth responses carry personal data or tokens: never cache them anywhere.
  app.addHook('onSend', (_request, reply, payload, next) => {
    void reply.header('cache-control', 'no-store');
    next(null, payload);
  });

  app.post(
    '/register',
    {
      config: { auth: 'none' },
      preHandler: app.limit(limits.register),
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
      config: { auth: 'none' },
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
      config: { auth: 'none' },
      preHandler: app.limit(limits.resendVerification),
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
    '/password-reset/request',
    {
      config: { auth: 'none' },
      preHandler: app.limit(limits.passwordResetRequest),
      schema: {
        tags: ['auth'],
        summary: 'Send a password reset link (same answer for every address)',
        body: passwordResetRequestBodySchema,
        response: { 202: acceptedResponseSchema, ...errors },
      },
    },
    async (request, reply) => {
      await service.requestPasswordReset(request.body.email, requestContext(request));
      return reply.status(202).send(accepted);
    },
  );

  app.post(
    '/password-reset/confirm',
    {
      config: { auth: 'none' },
      preHandler: app.limit(limits.passwordResetConfirm),
      schema: {
        tags: ['auth'],
        summary: 'Set a new password with the token from the email; signs out every session',
        body: passwordResetConfirmBodySchema,
        response: { 200: acceptedResponseSchema, ...errors },
      },
    },
    async (request, reply) => {
      await service.confirmPasswordReset(request.body, requestContext(request));
      // Every session was revoked, including any this browser had.
      void reply.clearCookie(cookieName, clearCookieOptions);
      return {
        success: true as const,
        data: { message: 'Your password was changed. Please sign in again.' },
      };
    },
  );

  app.post(
    '/email-change/confirm',
    {
      config: { auth: 'none' },
      // Same guessing protection as the reset link (shared counters).
      preHandler: app.limit(limits.passwordResetConfirm),
      schema: {
        tags: ['auth'],
        summary: 'Apply an email change with the token from the link sent to the new address',
        body: confirmEmailChangeBodySchema,
        response: { 200: acceptedResponseSchema, ...errors, 409: errorResponseSchema },
      },
    },
    async (request) => {
      await service.confirmEmailChange(request.body.token, requestContext(request));
      return {
        success: true as const,
        data: { message: 'Your email address was changed. Use it to sign in from now on.' },
      };
    },
  );

  app.post(
    '/reauthenticate',
    {
      preHandler: app.limit(limits.passwordCheck),
      schema: {
        tags: ['auth'],
        summary: 'Step-up: re-enter the password before a sensitive action',
        body: reauthenticateBodySchema,
        response: { 204: z.null(), ...errors },
      },
    },
    async (request, reply) => {
      const session = request.session;
      if (!session) throw new AppError('UNAUTHENTICATED', 401, 'Authentication required');
      await account.reauthenticate(session, request.body.password, requestContext(request));
      return reply.status(204).send(null);
    },
  );

  app.post(
    '/login',
    {
      config: { auth: 'none' },
      preHandler: app.limit(limits.login),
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
      // The handler resolves the cookie itself: logout must also work with an expired session.
      config: { auth: 'optional' },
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
          // A wrong CSRF token must not sign out: answer 403 so the client refreshes and retries.
          if (!(error instanceof AppError) || error.code === 'CSRF_INVALID') throw error;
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
