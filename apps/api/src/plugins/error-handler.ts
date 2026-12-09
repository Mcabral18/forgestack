import type { ErrorCode, ErrorDetail, ErrorResponse } from '@forgestack/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import {
  hasZodFastifySchemaValidationErrors,
  isResponseSerializationError,
} from 'fastify-type-provider-zod';
import { AppError } from '../shared/app-error.js';

/** Safe, generic messages for framework-level errors. Never forward the original error text. */
const CLIENT_ERRORS: Readonly<Record<number, { code: ErrorCode; message: string }>> = {
  400: { code: 'BAD_REQUEST', message: 'Malformed request' },
  401: { code: 'UNAUTHENTICATED', message: 'Authentication required' },
  403: { code: 'FORBIDDEN', message: 'Forbidden' },
  404: { code: 'RESOURCE_NOT_FOUND', message: 'Resource not found' },
  409: { code: 'CONFLICT', message: 'Conflict' },
  413: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large' },
  415: { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Unsupported media type' },
  429: { code: 'RATE_LIMITED', message: 'Too many requests' },
  503: { code: 'SERVICE_UNAVAILABLE', message: 'Service temporarily unavailable' },
};

export function errorBody(
  code: ErrorCode,
  message: string,
  requestId: string,
  details?: readonly ErrorDetail[],
): ErrorResponse {
  return {
    success: false,
    error: { code, message, requestId, ...(details ? { details: [...details] } : {}) },
  };
}

function statusCodeOf(error: unknown): number | undefined {
  if (typeof error === 'object' && error !== null && 'statusCode' in error) {
    const { statusCode } = error;
    if (typeof statusCode === 'number') return statusCode;
  }
  return undefined;
}

function handleError(error: unknown, request: FastifyRequest, reply: FastifyReply): FastifyReply {
  if (error instanceof AppError) {
    if (error.statusCode >= 500) request.log.error({ err: error }, 'Application error');
    return reply
      .status(error.statusCode)
      .send(errorBody(error.code, error.message, request.id, error.details));
  }

  if (hasZodFastifySchemaValidationErrors(error)) {
    const context = error.validationContext ?? 'request';
    const details = error.validation.map((issue) => ({
      path: [context, ...issue.instancePath.split('/').filter(Boolean)].join('.'),
      issue: issue.keyword,
    }));
    return reply
      .status(400)
      .send(errorBody('VALIDATION_FAILED', 'Request validation failed', request.id, details));
  }

  if (isResponseSerializationError(error)) {
    // A handler returned data that does not match its response schema: a server bug.
    request.log.error({ err: error }, 'Response serialization failed');
  } else {
    const status = statusCodeOf(error);
    const known = status === undefined ? undefined : CLIENT_ERRORS[status];
    if (status !== undefined && known !== undefined) {
      if (status >= 500) request.log.warn({ err: error }, 'Service unavailable');
      return reply.status(status).send(errorBody(known.code, known.message, request.id));
    }
    if (status !== undefined && status >= 400 && status < 500) {
      return reply.status(status).send(errorBody('BAD_REQUEST', 'Bad request', request.id));
    }
    request.log.error({ err: error }, 'Unhandled error');
  }

  return reply
    .status(500)
    .send(errorBody('INTERNAL_ERROR', 'An unexpected error occurred', request.id));
}

/** Centralized error and not-found handling with the standard envelope (STACK.md §12). */
export const errorHandlerPlugin = fp(
  (app: FastifyInstance, _opts: unknown, done: (err?: Error) => void) => {
    app.setErrorHandler(handleError);
    app.setNotFoundHandler((request, reply) =>
      reply.status(404).send(errorBody('RESOURCE_NOT_FOUND', 'Resource not found', request.id)),
    );
    done();
  },
  { name: 'error-handler' },
);
