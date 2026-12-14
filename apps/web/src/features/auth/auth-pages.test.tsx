import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { getCsrfToken } from '../../lib/api-client';
import { queryKeys } from '../../lib/query-keys';
import { apiError, CSRF, renderRoutes, sessionBody, stubApi, user } from '../../test/render';
import { AccountPage } from './AccountPage';
import { requireSession } from './loaders';
import { LoginPage } from './LoginPage';
import { RegisterPage } from './RegisterPage';
import { ResetPasswordPage } from './ResetPasswordPage';
import { VerifyEmailPage } from './VerifyEmailPage';

const TOKEN = 'T'.repeat(43);
const PASSWORD = 'correct horse battery staple';

function type(label: string | RegExp, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

function bodyOf(init: RequestInit): unknown {
  if (typeof init.body !== 'string') throw new Error('Expected a JSON string body');
  return JSON.parse(init.body);
}

const Here = ({ name }: { name: string }) => <p>page:{name}</p>;

describe('LoginPage', () => {
  function renderLogin(entry: string) {
    return renderRoutes(
      [
        { path: '/login', Component: LoginPage },
        { path: '/dashboard', element: <Here name="dashboard" /> },
        { path: '/projects', element: <Here name="projects" /> },
      ],
      entry,
    );
  }

  it('signs in, keeps the CSRF token in memory and follows a safe next', async () => {
    const fetchMock = stubApi(() => ({ status: 200, body: sessionBody }));
    const { queryClient } = renderLogin('/login?next=%2Fprojects');

    type('Email', '  Ana@Example.com ');
    type('Password', PASSWORD);
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByText('page:projects')).toBeTruthy();
    const init = fetchMock.mock.calls[0]?.[1] ?? {};
    expect(bodyOf(init)).toEqual({ email: 'ana@example.com', password: PASSWORD });
    expect(getCsrfToken()).toBe(CSRF);
    expect(queryClient.getQueryData(queryKeys.auth.session())).toEqual(user);
  });

  it('ignores an off-site next (no open redirect)', async () => {
    stubApi(() => ({ status: 200, body: sessionBody }));
    renderLogin('/login?next=https%3A%2F%2Fevil.example');
    type('Email', 'ana@example.com');
    type('Password', PASSWORD);
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('page:dashboard')).toBeTruthy();
  });

  it('explains why after the session ended elsewhere', () => {
    stubApi(() => ({ status: 200, body: sessionBody }));
    renderLogin('/login?expired=1&next=%2Fprojects');
    expect(screen.getByText('Your session has ended. Sign in again to continue.')).toBeTruthy();
  });

  it('validates with the shared schema before calling the API', () => {
    const fetchMock = stubApi(() => ({ status: 500 }));
    renderLogin('/login');
    type('Email', 'not-an-email');
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(screen.getByLabelText('Email').getAttribute('aria-invalid')).toBe('true');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('shows the generic error and clears the password', async () => {
    stubApi(() => ({
      status: 401,
      body: apiError('INVALID_CREDENTIALS', 'Invalid email or password'),
    }));
    renderLogin('/login');
    type('Email', 'ana@example.com');
    type('Password', PASSWORD);
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Invalid email or password');
    expect(alert.textContent).toContain('req-test');
    expect(screen.getByLabelText<HTMLInputElement>('Password').value).toBe('');
  });

  it('offers to resend the confirmation email to an unverified account', async () => {
    const fetchMock = stubApi((key) =>
      key === 'POST /auth/login'
        ? { status: 403, body: apiError('EMAIL_NOT_VERIFIED', 'Please confirm') }
        : {
            status: 202,
            body: { success: true, data: { message: 'If the address can be used…' } },
          },
    );
    renderLogin('/login');
    type('Email', 'ana@example.com');
    type('Password', PASSWORD);
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    fireEvent.click(await screen.findByRole('button', { name: /send the confirmation email/i }));

    expect(await screen.findByText('If the address can be used…')).toBeTruthy();
    expect(fetchMock.mock.calls[1]?.[0]).toBe('/api/v1/auth/verify-email/resend');
    expect(bodyOf(fetchMock.mock.calls[1]?.[1] ?? {})).toEqual({ email: 'ana@example.com' });
  });
});

describe('RegisterPage', () => {
  it('checks the confirmation and shows the server password policy error', async () => {
    const fetchMock = stubApi(() => ({
      status: 400,
      body: apiError('VALIDATION_FAILED', 'Request validation failed', [
        { path: 'body.password', issue: 'too_common' },
      ]),
    }));
    renderRoutes([{ path: '/register', Component: RegisterPage }], '/register');
    type('Name', 'Ana');
    type('Email', 'ana@example.com');
    type('Password', 'password1234');
    type('Confirm password', 'password1235');
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(screen.getByText('The passwords do not match.')).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();

    type('Confirm password', 'password1234');
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText(/too common/)).toBeTruthy();
  });

  it('shows the same "check your email" answer on success', async () => {
    stubApi(() => ({ status: 202, body: { success: true, data: { message: 'Check it.' } } }));
    renderRoutes([{ path: '/register', Component: RegisterPage }], '/register');
    type('Name', 'Ana');
    type('Email', 'ana@example.com');
    type('Password', PASSWORD);
    type('Confirm password', PASSWORD);
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeTruthy();
  });
});

describe('email link pages', () => {
  it('verify-email posts the fragment token once and removes it from the URL', async () => {
    const fetchMock = stubApi(() => ({
      status: 200,
      body: { success: true, data: { message: 'Your email address is confirmed.' } },
    }));
    const { router } = renderRoutes(
      [{ path: '/verify-email', Component: VerifyEmailPage }],
      `/verify-email#token=${TOKEN}`,
    );

    expect(await screen.findByText('Your email address is confirmed.')).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(bodyOf(fetchMock.mock.calls[0]?.[1] ?? {})).toEqual({ token: TOKEN });
    expect(router.state.location.hash).toBe('');
    expect(document.head.querySelector('meta[name="referrer"]')?.getAttribute('content')).toBe(
      'no-referrer',
    );
  });

  it('verify-email without a token does not call the API', () => {
    const fetchMock = stubApi(() => ({ status: 500 }));
    renderRoutes([{ path: '/verify-email', Component: VerifyEmailPage }], '/verify-email');
    expect(screen.getByText(/link is incomplete/)).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reset-password sends the token with the new password', async () => {
    const fetchMock = stubApi(() => ({
      status: 200,
      body: { success: true, data: { message: 'Your password was changed.' } },
    }));
    const { router } = renderRoutes(
      [{ path: '/reset-password', Component: ResetPasswordPage }],
      `/reset-password#token=${TOKEN}`,
    );
    await waitFor(() => {
      expect(router.state.location.hash).toBe('');
    });
    type('New password', PASSWORD);
    type('Confirm new password', PASSWORD);
    fireEvent.click(screen.getByRole('button', { name: 'Set new password' }));

    expect(await screen.findByText('Your password was changed.')).toBeTruthy();
    expect(bodyOf(fetchMock.mock.calls[0]?.[1] ?? {})).toEqual({
      token: TOKEN,
      password: PASSWORD,
    });
  });

  it('reset-password explains an invalid or expired link', async () => {
    stubApi(() => ({ status: 400, body: apiError('INVALID_TOKEN', 'Invalid') }));
    renderRoutes(
      [{ path: '/reset-password', Component: ResetPasswordPage }],
      `/reset-password#token=${TOKEN}`,
    );
    type('New password', PASSWORD);
    type('Confirm new password', PASSWORD);
    fireEvent.click(screen.getByRole('button', { name: 'Set new password' }));
    expect(await screen.findByRole('link', { name: 'Request a new link' })).toBeTruthy();
  });
});

describe('requireSession', () => {
  it('sends a signed-out visitor to /login with the page as next', async () => {
    stubApi(() => ({ status: 401, body: apiError('UNAUTHENTICATED', 'Authentication required') }));
    const { router } = renderRoutes(
      (queryClient) => [
        { path: '/login', element: <Here name="login" /> },
        {
          path: '/account',
          loader: requireSession(queryClient),
          element: <Here name="account" />,
        },
      ],
      '/account?tab=sessions',
    );
    expect(await screen.findByText('page:login')).toBeTruthy();
    expect(router.state.location.search).toBe('?next=%2Faccount%3Ftab%3Dsessions');
  });
});

describe('AccountPage sessions', () => {
  const sessions = [
    {
      id: '01890000-0000-7000-8000-00000000000a',
      current: true,
      userAgent: 'Firefox on Linux',
      ip: '203.0.113.1',
      createdAt: '2026-12-10T10:00:00.000Z',
      lastSeenAt: '2026-12-10T10:00:00.000Z',
    },
    {
      id: '01890000-0000-7000-8000-00000000000b',
      current: false,
      userAgent: 'Safari on iPhone',
      ip: '203.0.113.2',
      createdAt: '2026-12-09T10:00:00.000Z',
      lastSeenAt: '2026-12-09T10:00:00.000Z',
    },
  ];

  it('asks for the password (step-up) and then retries the revocation', async () => {
    let reauthenticated = false;
    const fetchMock = stubApi((key, init) => {
      if (key === 'GET /auth/session') return { status: 200, body: sessionBody };
      if (key === 'GET /me/sessions')
        return { status: 200, body: { success: true, data: { sessions } } };
      if (key === `DELETE /me/sessions/${sessions[1]?.id ?? ''}`) {
        return reauthenticated
          ? { status: 204 }
          : { status: 403, body: apiError('REAUTH_REQUIRED', 'Please enter your password') };
      }
      if (key === 'POST /auth/reauthenticate') {
        reauthenticated = (bodyOf(init) as { password: string }).password === PASSWORD;
        return reauthenticated
          ? { status: 204 }
          : { status: 403, body: apiError('REAUTH_REQUIRED', 'The password is incorrect.') };
      }
      return { status: 500 };
    });

    renderRoutes([{ path: '/account', Component: AccountPage }], '/account');
    await screen.findByText('Safari on iPhone');
    const revokeButton = screen
      .getAllByRole('button')
      .find((button) => button.textContent.includes('Safari on iPhone'));
    if (!revokeButton) throw new Error('No revoke button');
    fireEvent.click(revokeButton);

    const stepUp = await screen.findByRole('form', { name: 'Confirm your password' });
    expect(stepUp).toBeTruthy();
    const passwordInputs = screen.getAllByLabelText('Password');
    const stepUpPassword = passwordInputs[passwordInputs.length - 1];
    if (!stepUpPassword) throw new Error('No step-up input');
    fireEvent.change(stepUpPassword, { target: { value: PASSWORD } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

    await waitFor(() => {
      expect(screen.queryByRole('form', { name: 'Confirm your password' })).toBeNull();
    });
    const deletes = fetchMock.mock.calls.filter((c) => c[1]?.method === 'DELETE');
    expect(deletes).toHaveLength(2);
    // State-changing requests carry the CSRF token from GET /auth/session.
    expect((deletes[1]?.[1]?.headers as Record<string, string>)['x-csrf-token']).toBe(CSRF);
  });
});
