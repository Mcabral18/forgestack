import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';
import { ApiError } from './api-client';
import { queryKeys } from './query-keys';

const isUnauthenticated = (error: unknown) =>
  error instanceof ApiError && error.status === 401 && error.code === 'UNAUTHENTICATED';

/**
 * `onSessionExpired` runs when a request made with a session gets 401 (the session ended on
 * the server: expiry, sign-out elsewhere, password change). The cached data is dropped and the
 * app sends the user to sign in again.
 */
export function createQueryClient(options: { onSessionExpired?: () => void } = {}): QueryClient {
  let client: QueryClient | null = null;
  const handle = (error: unknown) => {
    if (!client || !isUnauthenticated(error)) return;
    if (!client.getQueryData(queryKeys.auth.session())) return; // was not signed in
    client.clear();
    client.setQueryData(queryKeys.auth.session(), null);
    options.onSessionExpired?.();
  };

  client = new QueryClient({
    queryCache: new QueryCache({ onError: handle }),
    mutationCache: new MutationCache({ onError: handle }),
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        // Do not retry client errors (4xx): they will not succeed on retry.
        retry: (failureCount, error) =>
          !(error instanceof ApiError && error.status >= 400 && error.status < 500) &&
          failureCount < 2,
      },
    },
  });
  return client;
}
