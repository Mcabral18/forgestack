import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { createMemoryRouter, RouterProvider, type RouteObject } from 'react-router';
import { vi } from 'vitest';
import { ToastProvider } from '../components/ui/Toast';
import { ThemeProvider } from '../lib/theme';

/** A route table rendered in memory, with a fresh query client (no retries in tests). */
export function renderRoutes(
  routes: RouteObject[] | ((queryClient: QueryClient) => RouteObject[]),
  initialEntry: string,
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const router = createMemoryRouter(typeof routes === 'function' ? routes(queryClient) : routes, {
    initialEntries: [initialEntry],
  });
  const view = render(
    <ThemeProvider>
      <ToastProvider>
        <QueryClientProvider client={queryClient}>
          <RouterProvider router={router} />
        </QueryClientProvider>
      </ToastProvider>
    </ThemeProvider>,
  );
  return { ...view, router, queryClient };
}

export type FakeResponse = { status: number; body?: unknown };

/** Stubs `fetch` with a handler keyed by "METHOD /path" (without the /api/v1 prefix). */
export function stubApi(handler: (key: string, init: RequestInit) => FakeResponse) {
  const fetchMock = vi.fn((input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const key = `${init.method ?? 'GET'} ${url.replace(/^\/api\/v1/, '')}`;
    const { status, body } = handler(key, init);
    return Promise.resolve(
      new Response(body === undefined ? null : JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json', 'x-request-id': 'req-test' },
      }),
    );
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

export function apiError(code: string, message = 'Error', details?: unknown[]) {
  return {
    success: false,
    error: { code, message, requestId: 'req-test', ...(details ? { details } : {}) },
  };
}

export const user = {
  id: '01890000-0000-7000-8000-000000000001',
  email: 'ana@example.com',
  displayName: 'Ana',
  role: 'user',
} as const;

export const CSRF = 'csrf-token-from-server';
export const sessionBody = { success: true, data: { user, csrfToken: CSRF } };

/** The URLs a `stubApi` mock was called with, in order. */
export function requestedUrls(fetchMock: ReturnType<typeof stubApi>): string[] {
  return fetchMock.mock.calls.map(([input]) =>
    typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
  );
}
