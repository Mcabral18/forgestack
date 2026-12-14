import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { readPref, writePref } from '../lib/storage-pref';
import { renderRoutes, sessionBody, stubApi } from '../test/render';
import { AppShell } from './AppShell';

const PROJECT_ID = '01890000-0000-7000-8000-0000000000a1';
const NOW = '2026-12-01T10:00:00.000Z';

const page = (data: unknown[]) => ({
  success: true,
  data,
  meta: { pagination: { limit: 20, nextCursor: null, hasMore: false } },
});

const Here = ({ name }: { name: string }) => <p>page:{name}</p>;

function renderShell() {
  stubApi((key) => {
    if (key === 'GET /auth/session') return { status: 200, body: sessionBody };
    if (key === 'GET /notifications/unread-count') {
      return { status: 200, body: { success: true, data: { count: 0, capped: false } } };
    }
    if (key.startsWith('GET /projects?status=active')) {
      return {
        status: 200,
        body: page([
          {
            id: PROJECT_ID,
            name: 'Apollo',
            description: '',
            status: 'active',
            version: 1,
            role: 'owner',
            createdAt: NOW,
            updatedAt: NOW,
          },
        ]),
      };
    }
    return { status: 404 };
  });
  return renderRoutes(
    [
      {
        path: '/',
        Component: AppShell,
        children: [
          { path: 'dashboard', element: <Here name="dashboard" /> },
          { path: 'projects', element: <Here name="projects" /> },
          { path: 'projects/:projectId', element: <Here name="project" /> },
        ],
      },
    ],
    '/dashboard',
  );
}

afterEach(() => {
  writePref('fs-theme', 'system');
  document.documentElement.removeAttribute('data-theme');
});

describe('AppShell', () => {
  it('opens the command menu with Ctrl+K, filters it and runs a command with Enter', async () => {
    renderShell();
    await screen.findByText('page:dashboard');

    fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
    const dialog = await screen.findByRole('dialog', { name: 'Command menu' });
    const input = within(dialog).getByRole('combobox', { name: 'Search commands' });
    expect(document.activeElement).toBe(input);

    // Active projects are offered as destinations.
    fireEvent.change(input, { target: { value: 'apol' } });
    expect(await within(dialog).findByRole('option', { name: 'Apollo' })).toBeTruthy();
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(await screen.findByText('page:project')).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: 'Command menu' })).toBeNull();
  });

  it('closes the command menu with Escape and returns focus to where it was', async () => {
    renderShell();
    await screen.findByText('page:dashboard');
    const opener = screen.getByRole('button', { name: /Search/ });
    opener.focus();

    fireEvent.click(opener);
    const dialog = await screen.findByRole('dialog', { name: 'Command menu' });
    fireEvent.keyDown(within(dialog).getByRole('combobox'), { key: 'Escape' });

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Command menu' })).toBeNull();
    });
    expect(document.activeElement).toBe(opener);
  });

  it('switches the theme from the menu and remembers the choice', async () => {
    renderShell();
    await screen.findByText('page:dashboard');

    fireEvent.click(screen.getByRole('button', { name: 'Theme' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Dark' }));

    await waitFor(() => {
      expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    });
    expect(readPref('fs-theme')).toBe('dark');

    fireEvent.click(screen.getByRole('button', { name: 'Theme' }));
    expect(screen.getByRole('menuitemradio', { name: 'Dark' }).getAttribute('aria-checked')).toBe(
      'true',
    );
  });

  it('shows the signed-in user and the main navigation', async () => {
    renderShell();
    expect(await screen.findAllByText('Ana')).not.toHaveLength(0);
    const nav = screen.getAllByRole('navigation', { name: /main/i })[0] as HTMLElement;
    expect(within(nav).getByRole('link', { name: 'Dashboard' }).getAttribute('aria-current')).toBe(
      'page',
    );
  });
});
