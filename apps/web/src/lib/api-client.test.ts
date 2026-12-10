import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { ApiError, apiRequest, setCsrfToken } from './api-client';

const schema = z.object({ success: z.literal(true), data: z.object({ ok: z.boolean() }) });

function mockFetch(status: number, body: unknown, headers: Record<string, string> = {}) {
  const fetchMock = vi.fn((_input: RequestInfo | URL, _init?: RequestInit) =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json', ...headers },
      }),
    ),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('apiRequest', () => {
  it('returns the parsed body on success and sends same-origin credentials', async () => {
    const fetchMock = mockFetch(200, { success: true, data: { ok: true } });
    await expect(apiRequest('/thing', schema)).resolves.toEqual({
      success: true,
      data: { ok: true },
    });
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/thing',
      expect.objectContaining({ credentials: 'same-origin', method: 'GET' }),
    );
  });

  it('serializes JSON bodies with the JSON content type', async () => {
    const fetchMock = mockFetch(200, { success: true, data: { ok: true } });
    await apiRequest('/thing', schema, { method: 'POST', body: { a: 1 } });
    const init = fetchMock.mock.calls[0]?.[1];
    expect(init?.body).toBe('{"a":1}');
    expect((init?.headers as Record<string, string>)['content-type']).toBe('application/json');
  });

  it('maps the error envelope to ApiError', async () => {
    mockFetch(404, {
      success: false,
      error: { code: 'RESOURCE_NOT_FOUND', message: 'Resource not found', requestId: 'req-1' },
    });
    const error = await apiRequest('/missing', schema).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 404, code: 'RESOURCE_NOT_FOUND', requestId: 'req-1' });
  });

  it('rejects a success body that does not match the schema', async () => {
    mockFetch(200, { success: true, data: { ok: 'yes' } }, { 'x-request-id': 'req-2' });
    await expect(apiRequest('/thing', schema)).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
      requestId: 'req-2',
    });
  });

  it('reports network failures as NETWORK_ERROR', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
    );
    await expect(apiRequest('/thing', schema)).rejects.toMatchObject({
      status: 0,
      code: 'NETWORK_ERROR',
    });
  });
});

describe('CSRF token', () => {
  it('is sent on state-changing requests only, from memory', async () => {
    const fetchMock = mockFetch(200, { success: true, data: { ok: true } });
    setCsrfToken('csrf-1');
    await apiRequest('/thing', schema);
    await apiRequest('/thing', schema, { method: 'POST', body: {} });
    const headersOf = (call: number) =>
      fetchMock.mock.calls[call]?.[1]?.headers as Record<string, string>;
    expect(headersOf(0)['x-csrf-token']).toBeUndefined();
    expect(headersOf(1)['x-csrf-token']).toBe('csrf-1');
  });

  it('retries once after CSRF_INVALID with a refreshed token', async () => {
    const responses = [
      [403, { success: false, error: { code: 'CSRF_INVALID', message: 'CSRF' } }],
      [
        200,
        {
          success: true,
          data: {
            user: {
              id: '01890000-0000-7000-8000-000000000001',
              email: 'a@example.com',
              displayName: 'A',
              role: 'user',
            },
            csrfToken: 'csrf-fresh',
          },
        },
      ],
      [200, { success: true, data: { ok: true } }],
    ] as const;
    let call = 0;
    const fetchMock = vi.fn((_input: RequestInfo | URL, _init?: RequestInit) => {
      const [status, body] = responses[call] ?? [500, {}];
      call += 1;
      return Promise.resolve(new Response(JSON.stringify(body), { status }));
    });
    vi.stubGlobal('fetch', fetchMock);
    setCsrfToken('csrf-stale');

    await expect(apiRequest('/thing', schema, { method: 'POST', body: {} })).resolves.toEqual({
      success: true,
      data: { ok: true },
    });
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([
      '/api/v1/thing',
      '/api/v1/auth/session',
      '/api/v1/thing',
    ]);
    expect((fetchMock.mock.calls[2]?.[1]?.headers as Record<string, string>)['x-csrf-token']).toBe(
      'csrf-fresh',
    );
  });

  it('does not retry when the session is gone', async () => {
    let call = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(() => {
        call += 1;
        return Promise.resolve(
          call === 1
            ? new Response(
                JSON.stringify({ success: false, error: { code: 'CSRF_INVALID', message: 'x' } }),
                { status: 403 },
              )
            : new Response(
                JSON.stringify({
                  success: false,
                  error: { code: 'UNAUTHENTICATED', message: 'x' },
                }),
                { status: 401 },
              ),
        );
      }),
    );
    await expect(apiRequest('/thing', schema, { method: 'POST', body: {} })).rejects.toMatchObject({
      code: 'CSRF_INVALID',
    });
    expect(call).toBe(2);
  });

  it('exposes validation details from the error envelope', async () => {
    mockFetch(400, {
      success: false,
      error: {
        code: 'VALIDATION_FAILED',
        message: 'Request validation failed',
        details: [{ path: 'body.password', issue: 'too_common' }],
      },
    });
    await expect(apiRequest('/thing', schema, { method: 'POST' })).rejects.toMatchObject({
      details: [{ path: 'body.password', issue: 'too_common' }],
    });
  });
});
