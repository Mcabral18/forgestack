/** Central query-key factory: every TanStack Query key is defined here (STACK.md §8). */
export const queryKeys = {
  system: {
    meta: () => ['system', 'meta'] as const,
  },
  auth: {
    /** The current user and CSRF token (`GET /auth/session`). Null when signed out. */
    session: () => ['auth', 'session'] as const,
    /** The signed-in user's own sessions (`GET /me/sessions`). */
    sessions: () => ['auth', 'sessions'] as const,
  },
  projects: {
    /** Everything about projects: invalidated after any project or membership change. */
    all: () => ['projects'] as const,
    list: (status: 'active' | 'archived') => ['projects', 'list', status] as const,
    detail: (projectId: string) => ['projects', 'detail', projectId] as const,
    members: (projectId: string) => ['projects', 'members', projectId] as const,
  },
  tasks: {
    /** Every task query: invalidated after any task change. */
    all: () => ['tasks'] as const,
    list: (projectId: string, filters: Record<string, string>) =>
      ['tasks', 'list', projectId, filters] as const,
    detail: (taskId: string) => ['tasks', 'detail', taskId] as const,
  },
  notifications: {
    all: () => ['notifications'] as const,
    list: () => ['notifications', 'list'] as const,
    unreadCount: () => ['notifications', 'unread-count'] as const,
  },
  dashboard: () => ['dashboard'] as const,
  admin: {
    users: (filters: Record<string, string>) => ['admin', 'users', filters] as const,
    auditLogs: (filters: Record<string, string>) => ['admin', 'audit-logs', filters] as const,
  },
} as const;
