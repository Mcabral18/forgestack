import { apiMetaResponseSchema } from '@forgestack/shared';
import { queryOptions } from '@tanstack/react-query';
import { apiRequest } from '../../lib/api-client';
import { queryKeys } from '../../lib/query-keys';

export const apiMetaQuery = () =>
  queryOptions({
    queryKey: queryKeys.system.meta(),
    queryFn: ({ signal }) => apiRequest('/meta', apiMetaResponseSchema, { signal }),
    staleTime: 10_000,
  });
