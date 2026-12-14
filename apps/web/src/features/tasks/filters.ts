import { listTasksQuerySchema, TASK_SORTS, type TaskSort } from '@forgestack/shared';

/** Task list filters as they appear in the page URL and in the API query string. */
export type TaskFilters = Partial<
  Record<'status' | 'assigneeId' | 'priority' | 'dueFrom' | 'dueTo' | 'q' | 'sort', string>
>;

const KEYS = ['status', 'assigneeId', 'priority', 'dueFrom', 'dueTo', 'q', 'sort'] as const;

export const SORT_LABELS: Record<TaskSort, string> = {
  '-createdAt': 'Newest first',
  createdAt: 'Oldest first',
  dueDate: 'Due date (soonest)',
  '-dueDate': 'Due date (latest)',
  '-priority': 'Priority (highest)',
  priority: 'Priority (lowest)',
};
export const SORT_OPTIONS = TASK_SORTS;

/**
 * Reads the filters from the page URL. Returns `error` instead of filters the API would reject
 * (checked with the same schema), so a hand-edited URL shows a message rather than a 400.
 */
export function readTaskFilters(
  params: URLSearchParams,
): { filters: TaskFilters; error: null } | { filters: null; error: string } {
  const filters: TaskFilters = {};
  for (const key of KEYS) {
    const value = params.get(key)?.trim();
    if (value) filters[key] = value;
  }
  const parsed = listTasksQuerySchema.safeParse(filters);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue?.path[0];
    return {
      filters: null,
      error:
        field === 'dueFrom' && issue?.message.includes('after')
          ? '"Due from" must not be after "Due to".'
          : `The filter "${String(field ?? 'unknown')}" is not valid.`,
    };
  }
  return { filters, error: null };
}

/** A new URL search string with `changes` applied; empty values remove the filter. */
export function withFilterChanges(
  params: URLSearchParams,
  changes: Record<string, string | undefined>,
): URLSearchParams {
  const next = new URLSearchParams(params);
  for (const [key, value] of Object.entries(changes)) {
    if (value) next.set(key, value);
    else next.delete(key);
  }
  return next;
}
