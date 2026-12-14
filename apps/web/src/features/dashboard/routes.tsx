import type { QueryClient } from '@tanstack/react-query';
import type { RouteObject } from 'react-router';
import { requireSession } from '../auth/loaders';

export function dashboardRoutes(queryClient: QueryClient): RouteObject[] {
  return [
    {
      path: 'dashboard',
      loader: requireSession(queryClient),
      lazy: async () => ({ Component: (await import('./DashboardPage')).DashboardPage }),
    },
  ];
}
