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
} as const;
