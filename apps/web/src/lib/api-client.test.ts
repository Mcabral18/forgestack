import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { ApiError, apiRequest } from './api-client';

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
