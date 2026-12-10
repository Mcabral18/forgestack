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
} as const;
