import { loginBodySchema } from '@forgestack/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type SubmitEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { Alert, ErrorAlert } from '../../components/Alert';
import { FormField } from '../../components/FormField';
import { SubmitButton } from '../../components/SubmitButton';
import { ApiError } from '../../lib/api-client';
import { safeNextPath } from '../../lib/safe-next';
import { login, resendVerification } from './api';
import { AuthCard } from './AuthCard';
import { zodFieldErrors, type FieldErrors } from './form-errors';

type Field = 'email' | 'password';

export function LoginPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors<Field>>({});

  const signIn = useMutation({
    mutationFn: (body: { email: string; password: string }) => login(queryClient, body),
    onSuccess: () => {
      // Only same-origin relative paths: no open redirect through ?next=.
      void navigate(safeNextPath(searchParams.get('next'), '/dashboard'), { replace: true });
    },
    onError: () => {
      setPassword('');
    },
  });
  const resend = useMutation({ mutationFn: resendVerification });

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = loginBodySchema.safeParse({ email, password });
    if (!parsed.success) {
      setFieldErrors(zodFieldErrors<Field>(parsed.error));
      return;
    }
    setFieldErrors({});
    resend.reset();
    signIn.mutate(parsed.data);
  }

  const expired = searchParams.get('expired') === '1';
  const notVerified =
    signIn.error instanceof ApiError && signIn.error.code === 'EMAIL_NOT_VERIFIED';

  return (
    <AuthCard
      title="Sign in"
      description="Welcome back. Sign in to continue to ForgeStack."
      footer={
        <>
          <p>
            <Link
              to="/forgot-password"
              className="font-medium text-accent-text underline-offset-4 hover:underline"
            >
              Forgot your password?
            </Link>
          </p>
          <p>
            No account yet?{' '}
            <Link
              to="/register"
              className="font-medium text-accent-text underline-offset-4 hover:underline"
            >
              Create one
            </Link>
          </p>
        </>
      }
    >
      {expired && !signIn.error ? (
        <Alert tone="info">
          <p>Your session has ended. Sign in again to continue.</p>
        </Alert>
      ) : null}
      {signIn.error && !notVerified ? <ErrorAlert error={signIn.error} /> : null}
      {notVerified ? (
        <Alert tone="info">
          <p>Please confirm your email address before signing in.</p>
          {resend.isSuccess ? (
            <p className="mt-2 font-medium">{resend.data}</p>
          ) : (
            <button
              type="button"
              className="mt-2 font-medium text-accent-text underline-offset-4 hover:underline"
              disabled={resend.isPending}
              onClick={() => {
                resend.mutate(email.trim().toLowerCase());
              }}
            >
              Send the confirmation email again
            </button>
          )}
        </Alert>
      ) : null}
      <form noValidate onSubmit={onSubmit} className="space-y-4">
        <FormField
          label="Email"
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={setEmail}
          error={fieldErrors.email}
        />
        <FormField
          label="Password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={setPassword}
          error={fieldErrors.password}
        />
        <SubmitButton pending={signIn.isPending} pendingLabel="Signing in…">
          Sign in
        </SubmitButton>
      </form>
    </AuthCard>
  );
}
