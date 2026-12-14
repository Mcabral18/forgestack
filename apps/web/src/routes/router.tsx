import type { QueryClient } from '@tanstack/react-query';
import { createBrowserRouter, redirect } from 'react-router';
import { AppShell } from '../app/AppShell';
import { PublicLayout } from '../app/PublicLayout';
import { NotFoundPage, RouteError } from '../app/RouteError';
import { adminRoutes } from '../features/admin/routes';
import { sessionQuery } from '../features/auth/api';
import { requireSession } from '../features/auth/loaders';
import { accountRoutes, publicAuthRoutes } from '../features/auth/routes';
import { dashboardRoutes } from '../features/dashboard/routes';
import { projectRoutes } from '../features/projects/routes';
import { systemRoutes } from '../features/system/routes';
import { taskRoutes } from '../features/tasks/routes';
import { HomePage } from './HomePage';

export function createRouter(queryClient: QueryClient) {
  return createBrowserRouter([
    {
      path: '/',
      errorElement: <RouteError />,
      loader: () => {
        // Start loading the session (and its CSRF token) without blocking navigation.
        queryClient.query(sessionQuery()).catch(() => undefined);
        return null;
      },
      children: [
        {
          // Signed-out pages: landing, status and the auth flows.
          Component: PublicLayout,
          children: [
            {
              index: true,
              loader: async () => {
                const user = await queryClient.query(sessionQuery()).catch(() => null);
                return user ? redirect('/dashboard') : null;
              },
              Component: HomePage,
            },
            ...systemRoutes(queryClient),
            ...publicAuthRoutes(queryClient),
          ],
        },
        {
          // The application: sidebar, top bar, command palette. Signed-in only.
          Component: AppShell,
          loader: requireSession(queryClient),
          children: [
            ...dashboardRoutes(queryClient),
            ...projectRoutes(queryClient),
            ...taskRoutes(queryClient),
            ...accountRoutes(queryClient),
            ...adminRoutes(queryClient),
          ],
        },
        {
          path: '*',
          Component: NotFoundPage,
        },
      ],
    },
  ]);
}
