import type { FastifyDynamicSwaggerOptions } from '@fastify/swagger';
import { jsonSchemaTransform } from 'fastify-type-provider-zod';
import { isUnsafeMethod } from './csrf.js';
import type { RouteAuth } from './authenticate.js';

const API_PREFIX = '/api/v1';

/**
 * How a client authenticates (STACK.md §11): the HttpOnly session cookie, plus the CSRF token
 * header on authenticated writes. The cookie is `__Host-fs_sid` in production, `fs_sid` elsewhere.
 */
export const securitySchemes = (cookieName: string) => ({
  sessionCookie: {
    type: 'apiKey' as const,
    in: 'cookie' as const,
    name: cookieName,
    description: 'HttpOnly session cookie set by POST /auth/login.',
  },
  csrfToken: {
    type: 'apiKey' as const,
    in: 'header' as const,
    name: 'x-csrf-token',
    description:
      'Per-session CSRF token from POST /auth/login or GET /auth/session. Required on authenticated POST, PUT, PATCH and DELETE.',
  },
});

type SecurityRequirement = Record<string, string[]>;

/** The OpenAPI `security` of a route, from its `config.auth` (deny-by-default) and method. */
export function securityFor(auth: RouteAuth, method: string): SecurityRequirement[] {
  const session: SecurityRequirement = isUnsafeMethod(method)
    ? { sessionCookie: [], csrfToken: [] }
    : { sessionCookie: [] };
  if (auth === 'none') return [];
  // `{}` first: the route also works without a session.
  if (auth === 'optional') return [{}, session];
  return [session];
}

type TransformInput = Parameters<typeof jsonSchemaTransform>[0];
type RouteMethod = TransformInput['route']['method'];

function firstMethod(method: RouteMethod): string {
  return Array.isArray(method) ? String(method[0]) : String(method);
}

/**
 * The Zod → JSON Schema transform, plus each API route's `security`, so the generated document
 * states the auth requirement of every endpoint (checked by test/unit/openapi.test.ts).
 */
export const openApiTransform: NonNullable<FastifyDynamicSwaggerOptions['transform']> = (input) => {
  const result = jsonSchemaTransform(input);
  if (!input.url.startsWith(API_PREFIX)) return result;
  const auth: RouteAuth = input.route.config?.auth ?? 'required';
  return {
    ...result,
    schema: { ...result.schema, security: securityFor(auth, firstMethod(input.route.method)) },
  };
};
