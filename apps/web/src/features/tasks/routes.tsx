import type { QueryClient } from '@tanstack/react-query';
import type { RouteObject } from 'react-router';
import { requireSession } from '../auth/loaders';

/** Task pages (the task list lives on the project page). */
export function taskRoutes(queryClient: QueryClient): RouteObject[] {
  return [
    {
      path: 'tasks/:taskId',
      loader: requireSession(queryClient),
      lazy: async () => ({ Component: (await import('./TaskPage')).TaskPage }),
    },
  ];
}
