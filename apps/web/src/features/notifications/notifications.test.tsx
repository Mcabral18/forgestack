import type { Notification } from '@forgestack/shared';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderRoutes, stubApi } from '../../test/render';
import { NotificationsMenu } from './NotificationsMenu';

const N1 = '01890000-0000-7000-8000-0000000000c1';
const N2 = '01890000-0000-7000-8000-0000000000c2';
const PROJECT_ID = '01890000-0000-7000-8000-0000000000a1';
const TASK_ID = '01890000-0000-7000-8000-0000000000b1';
const NOW = '2026-12-01T10:00:00.000Z';
const XSS = '<img src=x onerror="window.__pwned=1">';

const assigned: Notification = {
  id: N1,
  type: 'task.assigned',
  readAt: null,
  createdAt: NOW,
  data: {
    projectId: PROJECT_ID,
    projectName: 'Apollo',
    taskId: TASK_ID,
    taskTitle: XSS,
    actorName: 'Bruno',
  },
};
const added: Notification = {
  id: N2,
  type: 'project.member_added',
  readAt: NOW,
  createdAt: NOW,
  data: { projectId: PROJECT_ID, projectName: 'Apollo', role: 'viewer', actorName: 'Olga' },
};

const page = (data: Notification[]) => ({
  success: true,
  data,
  meta: { pagination: { limit: 10, nextCursor: null, hasMore: false } },
});
const count = (n: number, capped = false) => ({ success: true, data: { count: n, capped } });

const Here = ({ name }: { name: string }) => <p>page:{name}</p>;
const routes = [
  { path: '/', Component: NotificationsMenu },
  { path: '/tasks/:taskId', element: <Here name="task" /> },
];

describe('NotificationsMenu', () => {
  it('shows the unread count, and the feed as text', async () => {
    stubApi((key) => {
      if (key === 'GET /notifications/unread-count') return { status: 200, body: count(2) };
      if (key.startsWith('GET /notifications'))
        return { status: 200, body: page([assigned, added]) };
      return { status: 500 };
    });
    const { container } = renderRoutes(routes, '/');

    const bell = await screen.findByRole('button', { name: 'Notifications, 2 unread' });
    fireEvent.click(bell);
    const panel = await screen.findByRole('region', { name: 'Notifications' });
    expect(await within(panel).findByText(`Bruno assigned you "${XSS}" in Apollo`)).toBeTruthy();
    expect(within(panel).getByText('Olga added you to Apollo as viewer')).toBeTruthy();
    expect(container.querySelector('img')).toBeNull();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('region', { name: 'Notifications' })).toBeNull();
  });

  it('shows 99+ for a capped count', async () => {
    stubApi(() => ({ status: 200, body: count(1000, true) }));
    renderRoutes(routes, '/');
    expect(await screen.findByRole('button', { name: 'Notifications, 99+ unread' })).toBeTruthy();
  });

  it('marks an unread notification read when opened and goes to its task', async () => {
    const posts: string[] = [];
    stubApi((key) => {
      if (key.startsWith('POST')) {
        posts.push(key);
        return { status: 204 };
      }
      if (key === 'GET /notifications/unread-count') return { status: 200, body: count(1) };
      return { status: 200, body: page([assigned]) };
    });
    renderRoutes(routes, '/');
    fireEvent.click(await screen.findByRole('button', { name: /Notifications/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Bruno assigned you/ }));

    expect(await screen.findByText('page:task')).toBeTruthy();
    await waitFor(() => {
      expect(posts).toEqual([`POST /notifications/${N1}/read`]);
    });
  });

  it('marks all as read and refreshes the badge', async () => {
    let unread = 1;
    stubApi((key) => {
      if (key === 'POST /notifications/read-all') {
        unread = 0;
        return { status: 200, body: { success: true, data: { updated: 1 } } };
      }
      if (key === 'GET /notifications/unread-count') return { status: 200, body: count(unread) };
      return {
        status: 200,
        body: page([unread ? assigned : { ...assigned, readAt: NOW }]),
      };
    });
    renderRoutes(routes, '/');
    fireEvent.click(await screen.findByRole('button', { name: 'Notifications, 1 unread' }));
    const markAll = await screen.findByRole('button', { name: 'Mark all as read' });
    await waitFor(() => {
      expect((markAll as HTMLButtonElement).disabled).toBe(false);
    });
    fireEvent.click(markAll);
    expect(await screen.findByRole('button', { name: 'Notifications' })).toBeTruthy();
  });

  it('shows the empty state', async () => {
    stubApi((key) =>
      key === 'GET /notifications/unread-count'
        ? { status: 200, body: count(0) }
        : { status: 200, body: page([]) },
    );
    renderRoutes(routes, '/');
    fireEvent.click(await screen.findByRole('button', { name: 'Notifications' }));
    expect(await screen.findByText('No notifications yet.')).toBeTruthy();
  });
});
