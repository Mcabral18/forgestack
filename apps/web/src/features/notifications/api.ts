import {
  markAllReadResponseSchema,
  notificationListResponseSchema,
  unreadCountResponseSchema,
} from '@forgestack/shared';
import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query';
import { z } from 'zod';
import { apiRequest } from '../../lib/api-client';
import { queryKeys } from '../../lib/query-keys';
import { withQuery } from '../../lib/with-query';

const noContent = z.undefined();
const PAGE_SIZE = 10;
/** How often the badge refreshes while the tab is open (TanStack pauses it in the background). */
export const UNREAD_POLL_MS = 60_000;

export const unreadCountQuery = () =>
  queryOptions({
    queryKey: queryKeys.notifications.unreadCount(),
    queryFn: async ({ signal }) =>
      (await apiRequest('/notifications/unread-count', unreadCountResponseSchema, { signal })).data,
    refetchInterval: UNREAD_POLL_MS,
  });

export const notificationsQuery = () =>
  infiniteQueryOptions({
    queryKey: queryKeys.notifications.list(),
    queryFn: ({ pageParam, signal }) =>
      apiRequest(
        withQuery('/notifications', { limit: String(PAGE_SIZE), cursor: pageParam }),
        notificationListResponseSchema,
        { signal },
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.meta.pagination.nextCursor ?? undefined,
    staleTime: 0,
  });

export async function markRead(notificationId: string): Promise<void> {
  await apiRequest(`/notifications/${encodeURIComponent(notificationId)}/read`, noContent, {
    method: 'POST',
  });
}

export async function markAllRead(): Promise<number> {
  return (
    await apiRequest('/notifications/read-all', markAllReadResponseSchema, { method: 'POST' })
  ).data.updated;
}
