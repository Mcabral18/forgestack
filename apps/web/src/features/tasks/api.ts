import {
  taskListResponseSchema,
  taskResponseSchema,
  type CreateTaskBody,
  type Task,
  type UpdateTaskBody,
} from '@forgestack/shared';
import { infiniteQueryOptions, queryOptions, type QueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiRequest } from '../../lib/api-client';
import { queryKeys } from '../../lib/query-keys';
import { withQuery } from '../../lib/with-query';
import type { TaskFilters } from './filters';

const noContent = z.undefined();
const PAGE_SIZE = 25;

const taskPath = (taskId: string) => `/tasks/${encodeURIComponent(taskId)}`;
const projectTasksPath = (projectId: string) => `/projects/${encodeURIComponent(projectId)}/tasks`;

/** A project's tasks with the given filters and sort, a page at a time. */
export const tasksQuery = (projectId: string, filters: TaskFilters) =>
  infiniteQueryOptions({
    queryKey: queryKeys.tasks.list(projectId, filters),
    queryFn: ({ pageParam, signal }) =>
      apiRequest(
        withQuery(projectTasksPath(projectId), {
          ...filters,
          limit: String(PAGE_SIZE),
          cursor: pageParam,
        }),
        taskListResponseSchema,
        { signal },
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.meta.pagination.nextCursor ?? undefined,
  });

export const taskQuery = (taskId: string) =>
  queryOptions({
    queryKey: queryKeys.tasks.detail(taskId),
    queryFn: async ({ signal }) =>
      (await apiRequest(taskPath(taskId), taskResponseSchema, { signal })).data,
  });

/** After any task change: task lists, the task itself and the dashboard counts. */
export async function invalidateTasks(queryClient: QueryClient): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.tasks.all() }),
    queryClient.invalidateQueries({ queryKey: queryKeys.dashboard() }),
  ]);
}

export async function createTask(projectId: string, body: CreateTaskBody): Promise<Task> {
  return (
    await apiRequest(projectTasksPath(projectId), taskResponseSchema, { method: 'POST', body })
  ).data;
}

export async function updateTask(taskId: string, body: UpdateTaskBody): Promise<Task> {
  return (await apiRequest(taskPath(taskId), taskResponseSchema, { method: 'PATCH', body })).data;
}

export async function deleteTask(taskId: string): Promise<void> {
  await apiRequest(taskPath(taskId), noContent, { method: 'DELETE' });
}
