import { useMutation } from '@tanstack/react-query';
import { useState, type SubmitEvent } from 'react';
import { ErrorAlert } from '../../components/Alert';
import { FormField } from '../../components/FormField';
import { ApiError } from '../../lib/api-client';
import { reauthenticate } from './api';

/**
 * Step-up (STACK.md §11.2): asks for the password again before a sensitive action, then
 * calls `onConfirmed` so the caller can retry it.
 */
export function StepUpForm({
  onConfirmed,
  onCancel,
}: {
  onConfirmed: () => void;
  onCancel: () => void;
}) {
  const [password, setPassword] = useState('');
  const confirm = useMutation({
    mutationFn: reauthenticate,
    onSuccess: onConfirmed,
    onSettled: () => {
      setPassword('');
    },
  });

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (password) confirm.mutate(password);
  }

  const wrong = confirm.error instanceof ApiError && confirm.error.code === 'REAUTH_REQUIRED';
  return (
    <form
      noValidate
      onSubmit={onSubmit}
      aria-label="Confirm your password"
      className="max-w-sm space-y-3 rounded-lg border border-amber-200 bg-amber-50 p-4"
    >
      <p className="text-sm text-amber-900">
        For your security, enter your password again to continue.
      </p>
      {confirm.error && !wrong ? <ErrorAlert error={confirm.error} /> : null}
      <FormField
        label="Password"
        type="password"
        autoComplete="current-password"
        required
        autoFocus
        value={password}
        onChange={setPassword}
        error={wrong ? 'The password is incorrect.' : undefined}
      />
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={confirm.isPending}
          className="rounded-md bg-slate-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50"
        >
          {confirm.isPending ? 'Checking…' : 'Confirm'}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-md px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-200"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
