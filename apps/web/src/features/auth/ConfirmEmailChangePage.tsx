import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { Link } from 'react-router';
import { Alert, ErrorAlert } from '../../components/Alert';
import { Spinner } from '../../components/ui/Spinner';
import { confirmEmailChange } from './api';
import { AuthCard } from './AuthCard';
import { NoReferrer, useFragmentToken } from './fragment-token';

const linkClass = 'font-medium text-accent-text underline-offset-4 hover:underline';

/** Opened from the link sent to the new address; the change applies only here. */
export function ConfirmEmailChangePage() {
  const queryClient = useQueryClient();
  const token = useFragmentToken();
  const confirm = useMutation({ mutationFn: (t: string) => confirmEmailChange(queryClient, t) });
  const started = useRef(false);

  useEffect(() => {
    // Single-use token: submit exactly once (StrictMode runs effects twice in dev).
    if (token && !started.current) {
      started.current = true;
      confirm.mutate(token);
    }
  }, [token, confirm]);

  return (
    <AuthCard title="Confirm your new email">
      <NoReferrer />
      {!token ? (
        <Alert tone="error">
          <p>This link is incomplete. Open the link from the email again.</p>
        </Alert>
      ) : confirm.isSuccess ? (
        <Alert tone="success">
          <p>{confirm.data}</p>
          <Link to="/account" className={`mt-2 inline-block ${linkClass}`}>
            Go to settings
          </Link>
        </Alert>
      ) : confirm.isError ? (
        <>
          <ErrorAlert error={confirm.error} />
          <p className="text-[13px] text-fg-muted">
            Links work once and expire. Request the change again from your settings.
          </p>
          <Link to="/account" className={`text-[13px] ${linkClass}`}>
            Go to settings
          </Link>
        </>
      ) : (
        <p
          role="status"
          aria-busy="true"
          className="flex items-center gap-2 text-[13px] text-fg-muted"
        >
          <Spinner /> Confirming your new email address…
        </p>
      )}
    </AuthCard>
  );
}
