import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type SubmitEvent } from 'react';
import { Alert, ErrorAlert } from '../../components/Alert';
import { FormField } from '../../components/FormField';
import { SubmitButton } from '../../components/SubmitButton';
import { ApiError } from '../../lib/api-client';
import { changePassword } from './api';
import { newPasswordErrors, serverFieldErrors, type FieldErrors } from './form-errors';

type Field = 'currentPassword' | 'password' | 'confirmation';

export function ChangePasswordForm() {
  const queryClient = useQueryClient();
  const [currentPassword, setCurrentPassword] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors<Field>>({});

  const change = useMutation({
    mutationFn: (body: { currentPassword: string; newPassword: string }) =>
      changePassword(queryClient, body),
    onSuccess: () => {
      setCurrentPassword('');
      setPassword('');
      setConfirmation('');
    },
    onError: (error) => {
      setCurrentPassword('');
      if (error instanceof ApiError && error.code === 'REAUTH_REQUIRED') {
        setFieldErrors({ currentPassword: 'The current password is incorrect.' });
        return;
      }
      const server = serverFieldErrors<'newPassword'>(error);
      setFieldErrors(server.newPassword ? { password: server.newPassword } : {});
    },
  });

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const errors: FieldErrors<Field> = newPasswordErrors(password, confirmation);
    if (!currentPassword) errors.currentPassword = 'Enter your current password.';
    setFieldErrors(errors);
    if (Object.keys(errors).length === 0) change.mutate({ currentPassword, newPassword: password });
  }

  return (
    <section aria-labelledby="change-password" className="space-y-4">
      <h2 id="change-password" className="text-lg font-semibold">
        Change password
      </h2>
      {change.isSuccess ? (
        <Alert tone="success">
          <p>Your password was changed. Your other devices were signed out.</p>
        </Alert>
      ) : null}
      {change.error && Object.keys(fieldErrors).length === 0 ? (
        <ErrorAlert error={change.error} />
      ) : null}
      <form noValidate onSubmit={onSubmit} className="max-w-sm space-y-4">
        <FormField
          label="Current password"
          type="password"
          autoComplete="current-password"
          required
          value={currentPassword}
          onChange={setCurrentPassword}
          error={fieldErrors.currentPassword}
        />
        <FormField
          label="New password"
          type="password"
          autoComplete="new-password"
          required
          hint="At least 12 characters."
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
        <SubmitButton pending={change.isPending} pendingLabel="Saving…">
          Change password
        </SubmitButton>
      </form>
    </section>
  );
}
