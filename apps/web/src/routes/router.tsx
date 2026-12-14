import type { QueryClient } from '@tanstack/react-query';
import { createBrowserRouter } from 'react-router';
import { RootLayout } from '../app/RootLayout';
import { RouteError } from '../app/RouteError';
import { sessionQuery } from '../features/auth/api';
import { authRoutes } from '../features/auth/routes';
import { adminRoutes } from '../features/admin/routes';
import { dashboardRoutes } from '../features/dashboard/routes';
import { projectRoutes } from '../features/projects/routes';
import { taskRoutes } from '../features/tasks/routes';
import { systemRoutes } from '../features/system/routes';
import { HomePage } from './HomePage';

export function createRouter(queryClient: QueryClient) {
  return createBrowserRouter([
    {
      path: '/',
      Component: RootLayout,
      errorElement: <RouteError />,
      loader: () => {
        // Start loading the session (and its CSRF token) without blocking navigation.
        queryClient.query(sessionQuery()).catch(() => undefined);
        return null;
      },
      children: [
        { index: true, Component: HomePage },
        ...systemRoutes(queryClient),
        ...authRoutes(queryClient),
        ...projectRoutes(queryClient),
        ...taskRoutes(queryClient),
        ...dashboardRoutes(queryClient),
        ...adminRoutes(queryClient),
      ],
    },
  ]);
}
