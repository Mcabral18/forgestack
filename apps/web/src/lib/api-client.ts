import {
  errorResponseSchema,
  sessionResponseSchema,
  type ErrorCode,
  type ErrorDetail,
} from '@forgestack/shared';
import type { z } from 'zod';

/** Error thrown for every non-2xx API response, carrying the standard envelope fields. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: ErrorCode | 'NETWORK_ERROR' | 'INVALID_RESPONSE';
  readonly requestId: string | undefined;
  readonly details: readonly ErrorDetail[];

  constructor(
    status: number,
    code: ApiError['code'],
    message: string,
    requestId: string | undefined,
    details: readonly ErrorDetail[] = [],
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.requestId = requestId;
    this.details = details;
  }
}

export type RequestOptions = {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
};

const API_BASE = '/api/v1';

// --- CSRF token (STACK.md §8 and §11.3) ------------------------------------------------------
// Kept in this module's memory only: never in localStorage, sessionStorage or a cookie that
// JavaScript writes. It comes from login, password change and GET /auth/session.

let csrfToken: string | null = null;

export function setCsrfToken(token: string | null): void {
  csrfToken = token;
}

export function getCsrfToken(): string | null {
  return csrfToken;
}

async function send(path: string, options: RequestOptions): Promise<Response> {
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = { accept: 'application/json' };
  const init: RequestInit = {
    method,
    credentials: 'same-origin',
    headers,
    signal: options.signal ?? null,
  };
  if (options.body !== undefined) {
    headers['content-type'] = 'application/json';
    init.body = JSON.stringify(options.body);
  }
  if (method !== 'GET' && csrfToken) headers['x-csrf-token'] = csrfToken;

  try {
    return await fetch(`${API_BASE}${path}`, init);
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError(0, 'NETWORK_ERROR', 'Could not reach the server', undefined);
  }
}

async function readPayload(response: Response): Promise<unknown> {
  return response.status === 204 ? undefined : response.json().catch(() => undefined);
}

function toApiError(response: Response, payload: unknown): ApiError {
  const requestId = response.headers.get('x-request-id') ?? undefined;
  const parsed = errorResponseSchema.safeParse(payload);
  if (parsed.success) {
    const { code, message, details } = parsed.data.error;
    return new ApiError(
      response.status,
      code,
      message,
      parsed.data.error.requestId ?? requestId,
      details ?? [],
    );
  }
  return new ApiError(response.status, 'INVALID_RESPONSE', 'Unexpected server response', requestId);
}

/** Fetches a fresh CSRF token for the current session. Returns false without a session. */
async function refreshCsrfToken(): Promise<boolean> {
  const response = await send('/auth/session', {});
  if (!response.ok) return false;
  const parsed = sessionResponseSchema.safeParse(await readPayload(response));
  if (!parsed.success) return false;
  setCsrfToken(parsed.data.data.csrfToken);
  return true;
}

/**
 * Calls the API and validates the response body against `schema`.
 * Cookies are same-origin and HttpOnly; no session token is ever read or stored by JavaScript.
 * A state-changing request rejected with `CSRF_INVALID` is retried once after refreshing the
 * CSRF token (for example after the token in memory was lost).
 */
export async function apiRequest<TSchema extends z.ZodType>(
  path: string,
  schema: TSchema,
  options: RequestOptions = {},
): Promise<z.infer<TSchema>> {
  let response = await send(path, options);
  let payload = await readPayload(response);

  const method = options.method ?? 'GET';
  if (method !== 'GET' && response.status === 403) {
    const error = toApiError(response, payload);
    if (error.code === 'CSRF_INVALID' && (await refreshCsrfToken())) {
      response = await send(path, options);
      payload = await readPayload(response);
    }
  }

  if (!response.ok) throw toApiError(response, payload);

  const parsed = schema.safeParse(payload);
  if (!parsed.success) {
    throw new ApiError(
      response.status,
      'INVALID_RESPONSE',
      'Unexpected server response',
      response.headers.get('x-request-id') ?? undefined,
    );
  }
  return parsed.data;
}
