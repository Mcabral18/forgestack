import { errorResponseSchema, type ErrorCode } from '@forgestack/shared';
import type { z } from 'zod';

/** Error thrown for every non-2xx API response, carrying the standard envelope fields. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: ErrorCode | 'NETWORK_ERROR' | 'INVALID_RESPONSE';
  readonly requestId: string | undefined;

  constructor(
    status: number,
    code: ApiError['code'],
    message: string,
    requestId: string | undefined,
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

export type RequestOptions = {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
};

const API_BASE = '/api/v1';

/**
 * Calls the API and validates the response body against `schema`.
 * Cookies are same-origin and HttpOnly; no token is ever read or stored by JavaScript.
 */
export async function apiRequest<TSchema extends z.ZodType>(
  path: string,
  schema: TSchema,
  options: RequestOptions = {},
): Promise<z.infer<TSchema>> {
  const headers: Record<string, string> = { accept: 'application/json' };
  const init: RequestInit = {
    method: options.method ?? 'GET',
    credentials: 'same-origin',
    headers,
    signal: options.signal ?? null,
  };
  if (options.body !== undefined) {
    headers['content-type'] = 'application/json';
    init.body = JSON.stringify(options.body);
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, init);
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError(0, 'NETWORK_ERROR', 'Could not reach the server', undefined);
  }

  const requestId = response.headers.get('x-request-id') ?? undefined;
  const payload: unknown =
    response.status === 204 ? undefined : await response.json().catch(() => undefined);

  if (!response.ok) {
    const parsed = errorResponseSchema.safeParse(payload);
    if (parsed.success) {
      const { code, message } = parsed.data.error;
      throw new ApiError(response.status, code, message, parsed.data.error.requestId ?? requestId);
    }
    throw new ApiError(
      response.status,
      'INVALID_RESPONSE',
      'Unexpected server response',
      requestId,
    );
  }

  const parsed = schema.safeParse(payload);
  if (!parsed.success) {
    throw new ApiError(
      response.status,
      'INVALID_RESPONSE',
      'Unexpected server response',
      requestId,
    );
  }
  return parsed.data;
}
