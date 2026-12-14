import type { QueryClient } from '@tanstack/react-query';
import type { RouteObject } from 'react-router';
import { requireSession } from '../auth/loaders';

/** Project pages: signed-in only, each loaded on demand (code splitting). */
export function projectRoutes(queryClient: QueryClient): RouteObject[] {
  return [
    {
      path: 'projects',
      loader: requireSession(queryClient),
      lazy: async () => ({ Component: (await import('./ProjectsPage')).ProjectsPage }),
    },
    {
      path: 'projects/:projectId',
      loader: requireSession(queryClient),
      lazy: async () => ({
        Component: (await import('./ProjectDetailPage')).ProjectDetailPage,
      }),
    },
  ];
}
