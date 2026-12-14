import type { AdminUser, AuditLogEntry } from '@forgestack/shared';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { apiError, CSRF, renderRoutes, stubApi, user, requestedUrls } from '../../test/render';
import { adminRoutes } from './routes';

const NOW = '2026-12-01T10:00:00.000Z';
const XSS = '<img src=x onerror="window.__pwned=1">';
const ID = '01890000-0000-7000-8000-0000000000d1';

const session = (role: 'user' | 'admin' | 'super_admin') => ({
  success: true,
  data: { user: { ...user, role }, csrfToken: CSRF },
});
const page = <T,>(data: T[]) => ({
  success: true,
  data,
  meta: { pagination: { limit: 50, nextCursor: null, hasMore: false } },
});

const adminUser: AdminUser = {
  id: ID,
  email: 'carla@example.com',
  displayName: XSS,
  role: 'user',
  status: 'locked',
  emailVerifiedAt: null,
  createdAt: NOW,
};

const entry: AuditLogEntry = {
  id: ID,
  action: 'project.create',
  actor: { id: user.id, email: user.email, displayName: 'Ana' },
  resourceType: 'project',
  resourceId: ID,
  metadata: { name: XSS },
  ip: '203.0.113.9',
  requestId: 'req-1',
  createdAt: '2026-12-01 10:00:00.123456+00',
};

const Here = ({ name }: { name: string }) => <p>page:{name}</p>;
const routes = (queryClient: Parameters<typeof adminRoutes>[0]) => [
  ...adminRoutes(queryClient),
  { path: '/dashboard', element: <Here name="dashboard" /> },
  { path: '/login', element: <Here name="login" /> },
];

describe('admin pages', () => {
  it('sends a signed-in user without an admin role to the dashboard', async () => {
    const fetchMock = stubApi(() => ({ status: 200, body: session('user') }));
    renderRoutes(routes, '/admin/users');
    expect(await screen.findByText('page:dashboard')).toBeTruthy();
    expect(requestedUrls(fetchMock).some((url) => url.includes('/admin/'))).toBe(false);
  });

  it('sends a signed-out visitor to login', async () => {
    stubApi(() => ({ status: 401, body: apiError('UNAUTHENTICATED', 'Sign in') }));
    renderRoutes(routes, '/admin');
    expect(await screen.findByText('page:login')).toBeTruthy();
  });

  it('lists users as text and applies the filters', async () => {
    const keys: string[] = [];
    stubApi((key) => {
      if (key === 'GET /auth/session') return { status: 200, body: session('admin') };
      keys.push(key);
      return { status: 200, body: page([adminUser]) };
    });
    const { container } = renderRoutes(routes, '/admin');

    expect(await screen.findByText(XSS)).toBeTruthy();
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByRole('cell', { name: 'locked' })).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Email or name'), { target: { value: ' carla ' } });
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'locked' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }));
    await waitFor(() => {
      expect(keys.at(-1)).toBe('GET /admin/users?q=carla&status=locked&limit=50');
    });
  });

  it('shows audit entries with metadata as JSON text and sends day bounds in UTC', async () => {
    const keys: string[] = [];
    stubApi((key) => {
      if (key === 'GET /auth/session') return { status: 200, body: session('super_admin') };
      keys.push(key);
      return { status: 200, body: page([entry]) };
    });
    const { container } = renderRoutes(routes, '/admin/audit-logs');

    expect(await screen.findByText('project.create')).toBeTruthy();
    expect(screen.getByText(/"name": "<img src=x/)).toBeTruthy();
    expect(container.querySelector('img')).toBeNull();

    fireEvent.change(screen.getByLabelText('Action'), { target: { value: 'auth.' } });
    fireEvent.change(screen.getByLabelText('From (UTC day)'), { target: { value: '2026-12-01' } });
    fireEvent.change(screen.getByLabelText('To (UTC day, included)'), {
      target: { value: '2026-12-01' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }));
    await waitFor(() => {
      const params = new URLSearchParams(keys.at(-1)?.split('?')[1]);
      expect(Object.fromEntries(params)).toEqual({
        action: 'auth.',
        from: '2026-12-01T00:00:00.000Z',
        to: '2026-12-02T00:00:00.000Z',
        limit: '50',
      });
    });
    // The form shows the included last day back.
    expect(screen.getByLabelText<HTMLInputElement>('To (UTC day, included)').value).toBe(
      '2026-12-01',
    );
  });

  it('explains an invalid filter in the URL instead of calling the API', async () => {
    const fetchMock = stubApi(() => ({ status: 200, body: session('admin') }));
    renderRoutes(routes, '/admin/audit-logs?resourceId=' + ID);
    expect(await screen.findByText(/"resourceId" is not valid/)).toBeTruthy();
    expect(requestedUrls(fetchMock).some((url) => url.includes('/admin/'))).toBe(false);
  });
});
