import type { QueryClient } from '@tanstack/react-query';
import type { RouteObject } from 'react-router';
import { redirectIfSignedIn, requireSession } from './loaders';

/** Auth pages reachable without a session, each loaded on demand (code splitting). */
export function publicAuthRoutes(queryClient: QueryClient): RouteObject[] {
  return [
    {
      path: 'login',
      loader: redirectIfSignedIn(queryClient),
      lazy: async () => ({ Component: (await import('./LoginPage')).LoginPage }),
    },
    {
      path: 'register',
      loader: redirectIfSignedIn(queryClient),
      lazy: async () => ({ Component: (await import('./RegisterPage')).RegisterPage }),
    },
    {
      path: 'verify-email',
      lazy: async () => ({ Component: (await import('./VerifyEmailPage')).VerifyEmailPage }),
    },
    {
      path: 'forgot-password',
      lazy: async () => ({
        Component: (await import('./ForgotPasswordPage')).ForgotPasswordPage,
      }),
    },
    {
      path: 'reset-password',
      lazy: async () => ({ Component: (await import('./ResetPasswordPage')).ResetPasswordPage }),
    },
    {
      path: 'confirm-email-change',
      lazy: async () => ({
        Component: (await import('./ConfirmEmailChangePage')).ConfirmEmailChangePage,
      }),
    },
  ];
}

/** Settings: profile, email, password and sessions. */
export function accountRoutes(queryClient: QueryClient): RouteObject[] {
  return [
    {
      path: 'account',
      loader: requireSession(queryClient),
      lazy: async () => ({ Component: (await import('./AccountPage')).AccountPage }),
    },
  ];
}
