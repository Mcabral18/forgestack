import { hasAdminAccess } from '@forgestack/shared';
import type { QueryClient } from '@tanstack/react-query';
import { redirect, type LoaderFunctionArgs } from 'react-router';
import { safeNextPath } from '../../lib/safe-next';
import { sessionQuery } from './api';

/**
 * Route guard: signed-out visitors go to `/login?next=<this page>`. This is UX only; the API
 * enforces authentication on every request.
 */
export function requireSession(queryClient: QueryClient) {
  return async ({ request }: LoaderFunctionArgs) => {
    const user = await queryClient.query(sessionQuery());
    if (!user) {
      const url = new URL(request.url);
      return redirect(`/login?next=${encodeURIComponent(`${url.pathname}${url.search}`)}`);
    }
    return null;
  };
}

/** Login and register pages: a signed-in user is sent on (to a safe `next`, or the account). */
export function redirectIfSignedIn(queryClient: QueryClient) {
  return async ({ request }: LoaderFunctionArgs) => {
    const user = await queryClient.query(sessionQuery()).catch(() => null);
    if (user) {
      return redirect(safeNextPath(new URL(request.url).searchParams.get('next'), '/dashboard'));
    }
    return null;
  };
}

/**
 * Admin pages: signed-out visitors go to login; signed-in users without an admin role go to
 * the dashboard. UX only: every admin endpoint checks the role itself (403).
 */
export function requireAdmin(queryClient: QueryClient) {
  return async (args: LoaderFunctionArgs) => {
    const signedOut = await requireSession(queryClient)(args);
    if (signedOut) return signedOut;
    const user = await queryClient.query(sessionQuery());
    return user && hasAdminAccess(user.role) ? null : redirect('/dashboard');
  };
}
