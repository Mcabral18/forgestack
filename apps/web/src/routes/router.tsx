import type { QueryClient } from '@tanstack/react-query';
import { createBrowserRouter } from 'react-router';
import { RootLayout } from '../app/RootLayout';
import { RouteError } from '../app/RouteError';
import { systemRoutes } from '../features/system/routes';
import { HomePage } from './HomePage';

export function createRouter(queryClient: QueryClient) {
  return createBrowserRouter([
    {
      path: '/',
      Component: RootLayout,
      errorElement: <RouteError />,
      children: [{ index: true, Component: HomePage }, ...systemRoutes(queryClient)],
    },
  ]);
}
