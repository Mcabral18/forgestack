import type { QueryClient } from '@tanstack/react-query';
import type { RouteObject } from 'react-router';
import { apiMetaQuery } from './api';

export function systemRoutes(queryClient: QueryClient): RouteObject[] {
  return [
    {
      path: 'status',
      // Code and data load in parallel: lazy component + prefetch in the loader.
      lazy: async () => {
        const { SystemStatusPage } = await import('./SystemStatusPage');
        return { Component: SystemStatusPage };
      },
      loader: () => {
        // Start fetching without blocking navigation; errors surface in the component.
        queryClient.query(apiMetaQuery()).catch(() => undefined);
        return null;
      },
    },
  ];
}
