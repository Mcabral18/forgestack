import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { apiRequest } from '../../lib/api-client';
import { createQueryClient } from '../../lib/query-client';
import { queryKeys } from '../../lib/query-keys';
import { apiError, renderRoutes, sessionBody, stubApi, user } from '../../test/render';
import { AccountPage } from './AccountPage';
import { ConfirmEmailChangePage } from './ConfirmEmailChangePage';
import { z } from 'zod';

const TOKEN = 'T'.repeat(43);
const PASSWORD = 'correct horse battery staple';
const accepted = (message: string) => ({ success: true, data: { message } });
const noSessions = { success: true, data: [] };

function bodyOf(init: RequestInit): unknown {
  if (typeof init.body !== 'string') throw new Error('Expected a JSON string body');
  return JSON.parse(init.body);
}

describe('Settings', () => {
  const routes = [{ path: '/account', Component: AccountPage }];

  it('updates the display name and refreshes the signed-in user', async () => {
    const patched: unknown[] = [];
    stubApi((key, init) => {
      if (key === 'GET /auth/session') return { status: 200, body: sessionBody };
      if (key === 'GET /me/sessions') return { status: 200, body: noSessions };
      if (key === 'PATCH /me/profile') {
        patched.push(bodyOf(init));
        return {
          status: 200,
          body: { success: true, data: { user: { ...user, displayName: 'Ana B' } } },
        };
      }
      return { status: 500 };
    });
    const { queryClient } = renderRoutes(routes, '/account');

    const name = await screen.findByLabelText<HTMLInputElement>('Display name');
    expect(name.value).toBe('Ana');
    const save = screen.getByRole<HTMLButtonElement>('button', { name: 'Save profile' });
    expect(save.disabled).toBe(true); // nothing changed yet

    fireEvent.change(name, { target: { value: '  Ana B ' } });
    fireEvent.click(save);

    expect(await screen.findByText('Profile updated.')).toBeTruthy();
    expect(patched).toEqual([{ displayName: 'Ana B' }]);
    expect(queryClient.getQueryData(queryKeys.auth.session())).toMatchObject({
      displayName: 'Ana B',
    });
  });

  it('rejects an empty display name without calling the API', async () => {
    const fetchMock = stubApi((key) =>
      key === 'GET /auth/session'
        ? { status: 200, body: sessionBody }
        : { status: 200, body: noSessions },
    );
    renderRoutes(routes, '/account');
    fireEvent.change(await screen.findByLabelText('Display name'), { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save profile' }));
    expect(screen.getByLabelText('Display name').getAttribute('aria-invalid')).toBe('true');
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(false);
  });

  it('asks for the password before an email change, then sends the confirmation link', async () => {
    let stepUpDone = false;
    const emailPosts: unknown[] = [];
    stubApi((key, init) => {
      if (key === 'GET /auth/session') return { status: 200, body: sessionBody };
      if (key === 'GET /me/sessions') return { status: 200, body: noSessions };
      if (key === 'POST /me/email') {
        emailPosts.push(bodyOf(init));
        return stepUpDone
          ? { status: 202, body: accepted('Check the new inbox for a confirmation link.') }
          : { status: 401, body: apiError('REAUTH_REQUIRED', 'Confirm your password') };
      }
      if (key === 'POST /auth/reauthenticate') {
        stepUpDone = true;
        return { status: 204 };
      }
      return { status: 500 };
    });
    renderRoutes(routes, '/account');

    fireEvent.change(await screen.findByLabelText('New email address'), {
      target: { value: ' Ana.New@Example.com ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send confirmation link' }));

    const stepUp = await screen.findByRole('form', { name: 'Confirm your password' });
    fireEvent.change(within(stepUp).getByLabelText('Password'), { target: { value: PASSWORD } });
    fireEvent.submit(stepUp);

    expect(await screen.findByText('Check the new inbox for a confirmation link.')).toBeTruthy();
    expect(emailPosts).toEqual([
      { newEmail: 'ana.new@example.com' },
      { newEmail: 'ana.new@example.com' },
    ]);
  });
});

describe('ConfirmEmailChangePage', () => {
  const routes = [
    { path: '/confirm-email-change', Component: ConfirmEmailChangePage },
    { path: '/account', element: <p>page:account</p> },
  ];

  it('sends the token from the fragment once and removes it from the URL', async () => {
    const fetchMock = stubApi((key) =>
      key === 'POST /auth/email-change/confirm'
        ? { status: 200, body: accepted('Your email address was changed.') }
        : { status: 200, body: sessionBody },
    );
    const { router } = renderRoutes(routes, `/confirm-email-change#token=${TOKEN}`);

    expect(await screen.findByText('Your email address was changed.')).toBeTruthy();
    const posts = fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST');
    expect(posts).toHaveLength(1);
    expect(bodyOf(posts[0]?.[1] ?? {})).toEqual({ token: TOKEN });
    expect(router.state.location.hash).toBe('');
  });

  it('explains an expired or used link', async () => {
    stubApi(() => ({
      status: 400,
      body: apiError('INVALID_TOKEN', 'This link is invalid or has expired.'),
    }));
    renderRoutes(routes, `/confirm-email-change#token=${TOKEN}`);
    expect(await screen.findByText('This link is invalid or has expired.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Go to settings' })).toBeTruthy();
  });

  it('says the link is incomplete without a token, and calls nothing', () => {
    const fetchMock = stubApi(() => ({ status: 500 }));
    renderRoutes(routes, '/confirm-email-change');
    expect(screen.getByText(/This link is incomplete/)).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('createQueryClient', () => {
  const probe = z.object({ ok: z.boolean() });

  it('drops the cache and reports an expired session on a 401 after sign-in', async () => {
    stubApi(() => ({ status: 401, body: apiError('UNAUTHENTICATED', 'Sign in') }));
    const onSessionExpired = vi.fn();
    const client = createQueryClient({ onSessionExpired });
    client.setQueryData(queryKeys.auth.session(), user);
    client.setQueryData(['other'], 1);

    await client
      .query({ queryKey: ['probe'], queryFn: () => apiRequest('/probe', probe), retry: false })
      .catch(() => undefined);

    await waitFor(() => {
      expect(onSessionExpired).toHaveBeenCalledTimes(1);
    });
    expect(client.getQueryData(queryKeys.auth.session())).toBeNull();
    expect(client.getQueryData(['other'])).toBeUndefined();
  });

  it('ignores a 401 when nobody was signed in', async () => {
    stubApi(() => ({ status: 401, body: apiError('UNAUTHENTICATED', 'Sign in') }));
    const onSessionExpired = vi.fn();
    const client = createQueryClient({ onSessionExpired });

    await client
      .query({ queryKey: ['probe'], queryFn: () => apiRequest('/probe', probe), retry: false })
      .catch(() => undefined);

    expect(onSessionExpired).not.toHaveBeenCalled();
  });
});
