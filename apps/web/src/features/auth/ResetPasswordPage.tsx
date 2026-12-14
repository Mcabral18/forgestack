import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type SubmitEvent } from 'react';
import { Link } from 'react-router';
import { Alert, ErrorAlert } from '../../components/Alert';
import { FormField } from '../../components/FormField';
import { SubmitButton } from '../../components/SubmitButton';
import { ApiError } from '../../lib/api-client';
import { confirmPasswordReset } from './api';
import { AuthCard } from './AuthCard';
import { PasswordChecklist } from './PasswordChecklist';
import { newPasswordErrors, serverFieldErrors, type FieldErrors } from './form-errors';
import { NoReferrer, useFragmentToken } from './fragment-token';

type Field = 'password' | 'confirmation';

export function ResetPasswordPage() {
  const token = useFragmentToken();
  const queryClient = useQueryClient();
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors<Field>>({});

  const reset = useMutation({
    mutationFn: (body: { token: string; password: string }) =>
      confirmPasswordReset(queryClient, body),
    onError: (error) => {
      setFieldErrors(serverFieldErrors<Field>(error));
    },
  });

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token) return;
    const errors = newPasswordErrors(password, confirmation);
    setFieldErrors(errors);
    if (Object.keys(errors).length === 0) reset.mutate({ token, password });
  }

  const invalidLink = reset.error instanceof ApiError && reset.error.code === 'INVALID_TOKEN';

  return (
    <AuthCard
      title="Choose a new password"
      description="Pick something you have not used here before."
    >
      <NoReferrer />
      {!token || invalidLink ? (
        <>
          <Alert tone="error">
            <p>
              This link is invalid or has expired. Links work once, for 30 minutes, and only the
              newest one is valid.
            </p>
          </Alert>
          <Link
            to="/forgot-password"
            className="text-[13px] font-medium text-accent-text underline-offset-4 hover:underline"
          >
            Request a new link
          </Link>
        </>
      ) : reset.isSuccess ? (
        <Alert tone="success">
          <p>{reset.data}</p>
          <p className="mt-1">For your safety, every device was signed out.</p>
          <Link
            to="/login"
            className="mt-2 inline-block font-medium text-accent-text underline-offset-4 hover:underline"
          >
            Sign in
          </Link>
        </Alert>
      ) : (
        <>
          {reset.error && Object.keys(fieldErrors).length === 0 ? (
            <ErrorAlert error={reset.error} />
          ) : null}
          <form noValidate onSubmit={onSubmit} className="space-y-4">
            <FormField
              label="New password"
              type="password"
              autoComplete="new-password"
              required
              value={password}
              onChange={setPassword}
              error={fieldErrors.password}
            />
            <FormField
              label="Confirm new password"
              type="password"
              autoComplete="new-password"
              required
              value={confirmation}
              onChange={setConfirmation}
              error={fieldErrors.confirmation}
            />
            <PasswordChecklist password={password} confirmation={confirmation} />
            <SubmitButton pending={reset.isPending} pendingLabel="Saving…">
              Set new password
            </SubmitButton>
          </form>
        </>
      )}
    </AuthCard>
  );
}
