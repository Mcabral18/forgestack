/** Central query-key factory: every TanStack Query key is defined here (STACK.md §8). */
export const queryKeys = {
  system: {
    meta: () => ['system', 'meta'] as const,
  },
} as const;
