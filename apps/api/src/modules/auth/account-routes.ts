import {
  acceptedResponseSchema,
  changePasswordBodySchema,
  errorResponseSchema,
  profileResponseSchema,
  requestEmailChangeBodySchema,
  revokedSessionsResponseSchema,
  sessionIdParamsSchema,
  sessionListResponseSchema,
  sessionResponseSchema,
  updateProfileBodySchema,
} from '@forgestack/shared';
import type { CookieSerializeOptions } from '@fastify/cookie';
import type { FastifyRequest } from 'fastify';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { RateLimitPolicy } from '../../plugins/rate-limit.js';
import { AppError } from '../../shared/app-error.js';
import type { AccountService, CurrentSession } from './account-service.js';
import { errors, requestContext } from './routes.js';

export type AccountRoutesOptions = {
  account: AccountService;
  cookieName: string;
  cookieOptions: CookieSerializeOptions;
  clearCookieOptions: CookieSerializeOptions;
  limits: RateLimitPolicy;
};

function currentSession(request: FastifyRequest): CurrentSession {
  if (!request.session) throw new AppError('UNAUTHENTICATED', 401, 'Authentication required');
  return request.session;
}

const withNotFound = { ...errors, 404: errorResponseSchema };

/**
 * The signed-in user's own account under /api/v1/me. Every route needs a session, and every
 * query is scoped to `request.session.userId` (no ids of other users are accepted).
 */
export const accountRoutes: FastifyPluginCallbackZod<AccountRoutesOptions> = (
  app,
  options,
  done,
) => {
  const { account, cookieName, cookieOptions, clearCookieOptions, limits } = options;

  app.addHook('onSend', (_request, reply, payload, next) => {
    void reply.header('cache-control', 'no-store');
    next(null, payload);
  });

  app.patch(
    '/profile',
    {
      schema: {
        tags: ['account'],
        summary: 'Change my display name',
        body: updateProfileBodySchema,
        response: { 200: profileResponseSchema, ...errors },
      },
    },
    async (request) => {
      const user = await account.updateProfile(
        currentSession(request),
        request.body,
        requestContext(request),
      );
      return { success: true as const, data: { user } };
    },
  );

  app.post(
    '/email',
    {
      schema: {
        tags: ['account'],
        summary: 'Change my email address (needs a recent step-up; confirmed from the new inbox)',
        body: requestEmailChangeBodySchema,
        response: { 202: acceptedResponseSchema, ...errors, 422: errorResponseSchema },
      },
    },
    async (request, reply) => {
      await account.requestEmailChange(
        currentSession(request),
        request.body.newEmail,
        requestContext(request),
      );
      return reply.status(202).send({
        success: true as const,
        data: {
          message:
            'If the address can be used, a confirmation link is on its way to it. The change applies once you open it.',
        },
      });
    },
  );

  app.post(
    '/password',
    {
      preHandler: app.limit(limits.passwordCheck),
      schema: {
        tags: ['account'],
        summary: 'Change the password; signs out every other session and rotates this one',
        body: changePasswordBodySchema,
        response: { 200: sessionResponseSchema, ...errors },
      },
    },
    async (request, reply) => {
      const result = await account.changePassword(
        currentSession(request),
        request.body,
        requestContext(request),
      );
      void reply.setCookie(cookieName, result.token, cookieOptions);
      return { success: true as const, data: { user: result.user, csrfToken: result.csrfToken } };
    },
  );

  app.get(
    '/sessions',
    {
      schema: {
        tags: ['account'],
        summary: 'List my active sessions',
        response: { 200: sessionListResponseSchema, ...errors },
      },
    },
    async (request) => {
      const sessions = await account.listSessions(currentSession(request));
      return { success: true as const, data: { sessions } };
    },
  );

  app.delete(
    '/sessions/:id',
    {
      schema: {
        tags: ['account'],
        summary: 'Revoke one of my sessions (another one needs a recent step-up)',
        params: sessionIdParamsSchema,
        response: { 204: z.null(), ...withNotFound },
      },
    },
    async (request, reply) => {
      const { wasCurrent } = await account.revokeSession(
        currentSession(request),
        request.params.id,
        requestContext(request),
      );
      if (wasCurrent) void reply.clearCookie(cookieName, clearCookieOptions);
      return reply.status(204).send(null);
    },
  );

  app.delete(
    '/sessions',
    {
      schema: {
        tags: ['account'],
        summary: 'Sign out everywhere else (needs a recent step-up)',
        response: { 200: revokedSessionsResponseSchema, ...errors },
      },
    },
    async (request) => {
      const revoked = await account.revokeOtherSessions(
        currentSession(request),
        requestContext(request),
      );
      return { success: true as const, data: { revoked } };
    },
  );

  done();
};
