import {
  adminListAuditLogsQuerySchema,
  adminListUsersQuerySchema,
  adminUserListResponseSchema,
  auditLogListResponseSchema,
} from '@forgestack/shared';
import { infiniteQueryOptions } from '@tanstack/react-query';
import type { z } from 'zod';
import { apiRequest } from '../../lib/api-client';
import { queryKeys } from '../../lib/query-keys';
import { withQuery } from '../../lib/with-query';

const PAGE_SIZE = 50;

export type Filters = Record<string, string>;

export const USER_FILTER_KEYS = ['q', 'role', 'status'] as const;
export const AUDIT_FILTER_KEYS = [
  'actorId',
  'action',
  'resourceType',
  'resourceId',
  'from',
  'to',
] as const;

/**
 * The non-empty filters among `keys` in the page URL, or an error message when the API's own
 * schema would reject them (so a hand-edited URL shows a message rather than a 400).
 */
export function readFilters(
  params: URLSearchParams,
  keys: readonly string[],
  schema: z.ZodType,
): { filters: Filters; error: null } | { filters: null; error: string } {
  const filters: Filters = {};
  for (const key of keys) {
    const value = params.get(key)?.trim();
    if (value) filters[key] = value;
  }
  const parsed = schema.safeParse(filters);
  if (parsed.success) return { filters, error: null };
  const issue = parsed.error.issues[0];
  return {
    filters: null,
    error: `The filter "${String(issue?.path[0] ?? 'unknown')}" is not valid: ${issue?.message ?? ''}`,
  };
}

export const readUserFilters = (params: URLSearchParams) =>
  readFilters(params, USER_FILTER_KEYS, adminListUsersQuerySchema);
export const readAuditFilters = (params: URLSearchParams) =>
  readFilters(params, AUDIT_FILTER_KEYS, adminListAuditLogsQuerySchema);

export const adminUsersQuery = (filters: Filters) =>
  infiniteQueryOptions({
    queryKey: queryKeys.admin.users(filters),
    queryFn: ({ pageParam, signal }) =>
      apiRequest(
        withQuery('/admin/users', { ...filters, limit: String(PAGE_SIZE), cursor: pageParam }),
        adminUserListResponseSchema,
        { signal },
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.meta.pagination.nextCursor ?? undefined,
    staleTime: 0,
  });

export const auditLogsQuery = (filters: Filters) =>
  infiniteQueryOptions({
    queryKey: queryKeys.admin.auditLogs(filters),
    queryFn: ({ pageParam, signal }) =>
      apiRequest(
        withQuery('/admin/audit-logs', {
          ...filters,
          limit: String(PAGE_SIZE),
          cursor: pageParam,
        }),
        auditLogListResponseSchema,
        { signal },
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.meta.pagination.nextCursor ?? undefined,
    staleTime: 0,
  });
