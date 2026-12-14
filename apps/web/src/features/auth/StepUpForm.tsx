import { useMutation } from '@tanstack/react-query';
import { ShieldAlert } from 'lucide-react';
import { useState, type SubmitEvent } from 'react';
import { ErrorAlert } from '../../components/Alert';
import { FormField } from '../../components/FormField';
import { Button } from '../../components/ui/Button';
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
      className="max-w-sm animate-pop-in space-y-3 rounded-lg border border-warning/30 bg-warning-soft p-4"
    >
      <p className="flex items-start gap-2 text-[13px] text-fg">
        <ShieldAlert aria-hidden="true" className="mt-px size-4 shrink-0 text-warning" />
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
        <Button type="submit" variant="primary" size="sm" loading={confirm.isPending}>
          {confirm.isPending ? 'Checking…' : 'Confirm'}
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
