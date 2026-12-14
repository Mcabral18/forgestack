import {
  acceptedResponseSchema,
  profileResponseSchema,
  revokedSessionsResponseSchema,
  sessionListResponseSchema,
  sessionResponseSchema,
  type ChangePasswordBody,
  type LoginBody,
  type PasswordResetConfirmBody,
  type RegisterBody,
  type SessionUser,
} from '@forgestack/shared';
import { queryOptions, type QueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { ApiError, apiRequest, setCsrfToken } from '../../lib/api-client';
import { queryKeys } from '../../lib/query-keys';

const noContent = z.undefined();

/** `null` means "signed out". Any other failure is an error the UI shows. */
export async function fetchSession(signal?: AbortSignal): Promise<SessionUser | null> {
  try {
    const body = await apiRequest('/auth/session', sessionResponseSchema, {
      ...(signal ? { signal } : {}),
    });
    setCsrfToken(body.data.csrfToken);
    return body.data.user;
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      setCsrfToken(null);
      return null;
    }
    throw error;
  }
}

export const sessionQuery = () =>
  queryOptions({
    queryKey: queryKeys.auth.session(),
    queryFn: ({ signal }) => fetchSession(signal),
    staleTime: 60_000,
  });

export const sessionsQuery = () =>
  queryOptions({
    queryKey: queryKeys.auth.sessions(),
    queryFn: async ({ signal }) =>
      (await apiRequest('/me/sessions', sessionListResponseSchema, { signal })).data.sessions,
    staleTime: 0,
  });

/** Stores the result of a call that starts or rotates a session. */
function acceptSession(queryClient: QueryClient, data: { user: SessionUser; csrfToken: string }) {
  setCsrfToken(data.csrfToken);
  queryClient.setQueryData(queryKeys.auth.session(), data.user);
  return data.user;
}

export async function login(queryClient: QueryClient, body: LoginBody): Promise<SessionUser> {
  const res = await apiRequest('/auth/login', sessionResponseSchema, { method: 'POST', body });
  // A previous user's cached data must not survive into the new session.
  queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== 'auth' });
  return acceptSession(queryClient, res.data);
}

/** Signs out and drops every cached query (STACK.md §11.2 → Logout). */
export async function logout(queryClient: QueryClient): Promise<void> {
  try {
    await apiRequest('/auth/logout', noContent, { method: 'POST' });
  } finally {
    setCsrfToken(null);
    queryClient.clear();
    queryClient.setQueryData(queryKeys.auth.session(), null);
  }
}

export async function register(body: RegisterBody): Promise<string> {
  return (await apiRequest('/auth/register', acceptedResponseSchema, { method: 'POST', body })).data
    .message;
}

export async function verifyEmail(token: string): Promise<string> {
  return (
    await apiRequest('/auth/verify-email', acceptedResponseSchema, {
      method: 'POST',
      body: { token },
    })
  ).data.message;
}

export async function resendVerification(email: string): Promise<string> {
  return (
    await apiRequest('/auth/verify-email/resend', acceptedResponseSchema, {
      method: 'POST',
      body: { email },
    })
  ).data.message;
}

export async function requestPasswordReset(email: string): Promise<string> {
  return (
    await apiRequest('/auth/password-reset/request', acceptedResponseSchema, {
      method: 'POST',
      body: { email },
    })
  ).data.message;
}

export async function confirmPasswordReset(
  queryClient: QueryClient,
  body: PasswordResetConfirmBody,
): Promise<string> {
  const res = await apiRequest('/auth/password-reset/confirm', acceptedResponseSchema, {
    method: 'POST',
    body,
  });
  // The server revoked every session, including this browser's.
  setCsrfToken(null);
  queryClient.clear();
  queryClient.setQueryData(queryKeys.auth.session(), null);
  return res.data.message;
}

export async function changePassword(
  queryClient: QueryClient,
  body: ChangePasswordBody,
): Promise<SessionUser> {
  const res = await apiRequest('/me/password', sessionResponseSchema, { method: 'POST', body });
  await queryClient.invalidateQueries({ queryKey: queryKeys.auth.sessions() });
  return acceptSession(queryClient, res.data);
}

export async function reauthenticate(password: string): Promise<void> {
  await apiRequest('/auth/reauthenticate', noContent, { method: 'POST', body: { password } });
}

export async function revokeSession(id: string): Promise<void> {
  await apiRequest(`/me/sessions/${encodeURIComponent(id)}`, noContent, { method: 'DELETE' });
}

export async function revokeOtherSessions(): Promise<number> {
  return (await apiRequest('/me/sessions', revokedSessionsResponseSchema, { method: 'DELETE' }))
    .data.revoked;
}

export async function updateProfile(
  queryClient: QueryClient,
  displayName: string,
): Promise<SessionUser> {
  const res = await apiRequest('/me/profile', profileResponseSchema, {
    method: 'PATCH',
    body: { displayName },
  });
  queryClient.setQueryData(queryKeys.auth.session(), res.data.user);
  return res.data.user;
}

/** Needs a recent step-up (`REAUTH_REQUIRED` otherwise). The answer never says if the address is taken. */
export async function requestEmailChange(newEmail: string): Promise<string> {
  return (
    await apiRequest('/me/email', acceptedResponseSchema, { method: 'POST', body: { newEmail } })
  ).data.message;
}

export async function confirmEmailChange(queryClient: QueryClient, token: string): Promise<string> {
  const res = await apiRequest('/auth/email-change/confirm', acceptedResponseSchema, {
    method: 'POST',
    body: { token },
  });
  await queryClient.invalidateQueries({ queryKey: queryKeys.auth.session() });
  return res.data.message;
}
