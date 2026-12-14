import type { Dashboard } from '@forgestack/shared';
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { apiError, renderRoutes, stubApi } from '../../test/render';
import { DashboardPage } from './DashboardPage';

const PROJECT_ID = '01890000-0000-7000-8000-0000000000a1';
const TASK_ID = '01890000-0000-7000-8000-0000000000b1';
const XSS = '<img src=x onerror="window.__pwned=1">';

const empty: Dashboard = {
  today: '2026-12-14',
  projects: [],
  myOpenTasks: { items: [], total: 0, capped: false },
  overdue: { items: [], total: 0, capped: false },
};

const late = {
  id: TASK_ID,
  projectId: PROJECT_ID,
  projectName: 'Apollo',
  title: XSS,
  status: 'in_progress' as const,
  priority: 3,
  dueDate: '2026-12-01',
};

const noNotifications = {
  success: true,
  data: [],
  meta: { pagination: { limit: 10, nextCursor: null, hasMore: false } },
};

describe('DashboardPage', () => {
  const routes = [{ path: '/dashboard', Component: DashboardPage }];

  it('shows counts per project and the task lists, with names as text', async () => {
    stubApi((key) =>
      key.startsWith('GET /notifications')
        ? { status: 200, body: noNotifications }
        : {
            status: 200,
            body: {
              success: true,
              data: {
                ...empty,
                projects: [
                  {
                    id: PROJECT_ID,
                    name: 'Apollo',
                    role: 'owner',
                    tasksByStatus: { todo: 4, in_progress: 2, done: 7, cancelled: 0 },
                  },
                ],
                myOpenTasks: { items: [late], total: 1000, capped: true },
                overdue: { items: [late], total: 1, capped: false },
              },
            },
          },
    );
    const { container } = renderRoutes(routes, '/dashboard');

    const row = await screen.findByRole('row', { name: /Apollo/ });
    expect(
      within(row)
        .getAllByRole('cell')
        .map((c) => c.textContent),
    ).toEqual(['4', '2', '7', '0', '54%']);
    expect(screen.getByRole('heading', { name: 'My open tasks (1000+)' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Overdue (1)' })).toBeTruthy();
    expect(screen.getAllByRole('link', { name: XSS })).toHaveLength(2);
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText(/Showing the 1 due soonest/)).toBeTruthy();
    expect(await screen.findByText('Nothing yet.')).toBeTruthy();
  });

  it('shows empty states', async () => {
    stubApi((key) =>
      key.startsWith('GET /notifications')
        ? { status: 200, body: noNotifications }
        : { status: 200, body: { success: true, data: empty } },
    );
    renderRoutes(routes, '/dashboard');
    expect(await screen.findByText('Nothing overdue.')).toBeTruthy();
    expect(screen.getByText('No open tasks assigned to you.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Create one' })).toBeTruthy();
  });

  it('shows an error with the request id', async () => {
    stubApi(() => ({ status: 500, body: apiError('INTERNAL_ERROR', 'boom') }));
    renderRoutes(routes, '/dashboard');
    expect(await screen.findByText('Request ID: req-test')).toBeTruthy();
  });
});
