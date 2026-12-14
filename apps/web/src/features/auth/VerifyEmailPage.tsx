import { useMutation } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { Link } from 'react-router';
import { Alert, ErrorAlert } from '../../components/Alert';
import { verifyEmail } from './api';
import { AuthCard } from './AuthCard';
import { NoReferrer, useFragmentToken } from './fragment-token';

export function VerifyEmailPage() {
  const token = useFragmentToken();
  const verify = useMutation({ mutationFn: verifyEmail });
  const started = useRef(false);

  useEffect(() => {
    // The token is single use: submit it exactly once (StrictMode runs effects twice in dev).
    if (token && !started.current) {
      started.current = true;
      verify.mutate(token);
    }
  }, [token, verify]);

  return (
    <AuthCard title="Confirm your email">
      <NoReferrer />
      {!token ? (
        <Alert tone="error">
          <p>This link is incomplete. Open the link from the email again.</p>
        </Alert>
      ) : verify.isSuccess ? (
        <Alert tone="success">
          <p>{verify.data}</p>
          <Link
            to="/login"
            className="mt-2 inline-block font-medium text-accent-text underline-offset-4 hover:underline"
          >
            Sign in
          </Link>
        </Alert>
      ) : verify.isError ? (
        <>
          <ErrorAlert error={verify.error} />
          <p className="text-[13px] text-fg-muted">
            Links expire after 24 hours and only the newest one works. Sign in to get a new one.
          </p>
          <Link
            to="/login"
            className="text-[13px] font-medium text-accent-text underline-offset-4 hover:underline"
          >
            Go to sign in
          </Link>
        </>
      ) : (
        <p
          role="status"
          aria-busy="true"
          className="flex items-center gap-2 text-[13px] text-fg-muted"
        >
          Confirming your email address…
        </p>
      )}
    </AuthCard>
  );
}
