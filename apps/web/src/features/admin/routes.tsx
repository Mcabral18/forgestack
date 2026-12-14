import type { QueryClient } from '@tanstack/react-query';
import { redirect, type RouteObject } from 'react-router';
import { requireAdmin } from '../auth/loaders';

/** Admin pages: `admin` and `super_admin` only (the API re-checks every request). */
export function adminRoutes(queryClient: QueryClient): RouteObject[] {
  return [
    {
      path: 'admin',
      loader: requireAdmin(queryClient),
      lazy: async () => ({ Component: (await import('./AdminLayout')).AdminLayout }),
      children: [
        { index: true, loader: () => redirect('/admin/users') },
        {
          path: 'users',
          lazy: async () => ({ Component: (await import('./AdminUsersPage')).AdminUsersPage }),
        },
        {
          path: 'audit-logs',
          lazy: async () => ({ Component: (await import('./AuditLogPage')).AuditLogPage }),
        },
      ],
    },
  ];
}
