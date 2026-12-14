import { requestEmailChangeBodySchema, type SessionUser } from '@forgestack/shared';
import { useMutation } from '@tanstack/react-query';
import { useState, type SubmitEvent } from 'react';
import { Alert, ErrorAlert } from '../../components/Alert';
import { FormField } from '../../components/FormField';
import { Button } from '../../components/ui/Button';
import { ApiError } from '../../lib/api-client';
import { requestEmailChange } from './api';
import { StepUpForm } from './StepUpForm';

/**
 * Email change (docs/SECURITY.md): needs a recent step-up; a link goes to the new address and
 * the change applies only when it is opened. The answer is the same whether or not the address
 * is taken.
 */
export function EmailChangeForm({ user }: { user: SessionUser }) {
  const [newEmail, setNewEmail] = useState('');
  const [error, setError] = useState<string>();
  const [stepUp, setStepUp] = useState(false);

  const request = useMutation({
    mutationFn: requestEmailChange,
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'REAUTH_REQUIRED') setStepUp(true);
    },
  });

  function submit() {
    const parsed = requestEmailChangeBodySchema.safeParse({ newEmail });
    if (!parsed.success) {
      setError('Enter a valid email address.');
      return;
    }
    setError(undefined);
    request.mutate(parsed.data.newEmail);
  }

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    submit();
  }

  const needsStepUp = request.error instanceof ApiError && request.error.code === 'REAUTH_REQUIRED';

  if (request.isSuccess) {
    return (
      <Alert tone="success">
        <p>{request.data}</p>
        <p className="mt-1 text-fg-muted">
          Open the link we sent to the new address to finish. Your current address ({user.email})
          stays active until then.
        </p>
      </Alert>
    );
  }

  return (
    <div className="space-y-4">
      <p className="text-[13px] text-fg-muted">
        Current address: <span className="font-medium text-fg">{user.email}</span>
      </p>
      {request.error && !needsStepUp ? <ErrorAlert error={request.error} /> : null}
      {stepUp ? (
        <StepUpForm
          onConfirmed={() => {
            setStepUp(false);
            submit();
          }}
          onCancel={() => {
            setStepUp(false);
            request.reset();
          }}
        />
      ) : (
        <form noValidate onSubmit={onSubmit} className="space-y-4">
          <FormField
            label="New email address"
            type="email"
            autoComplete="email"
            required
            value={newEmail}
            onChange={setNewEmail}
            error={error}
          />
          <div className="flex justify-end">
            <Button type="submit" size="sm" loading={request.isPending}>
              Send confirmation link
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
