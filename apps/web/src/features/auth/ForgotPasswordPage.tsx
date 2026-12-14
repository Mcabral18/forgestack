import { passwordResetRequestBodySchema } from '@forgestack/shared';
import { useMutation } from '@tanstack/react-query';
import { useState, type SubmitEvent } from 'react';
import { Link } from 'react-router';
import { Alert, ErrorAlert } from '../../components/Alert';
import { FormField } from '../../components/FormField';
import { SubmitButton } from '../../components/SubmitButton';
import { requestPasswordReset } from './api';
import { AuthCard } from './AuthCard';

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [emailError, setEmailError] = useState<string>();
  const request = useMutation({ mutationFn: requestPasswordReset });

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = passwordResetRequestBodySchema.safeParse({ email });
    setEmailError(parsed.success ? undefined : parsed.error.issues[0]?.message);
    if (parsed.success) request.mutate(parsed.data.email);
  }

  return (
    <AuthCard
      title="Reset your password"
      description="We will email you a link to choose a new password."
      footer={
        <p>
          <Link
            to="/login"
            className="font-medium text-accent-text underline-offset-4 hover:underline"
          >
            Back to sign in
          </Link>
        </p>
      }
    >
      {request.isSuccess ? (
        <Alert tone="success">
          <p>{request.data}</p>
          <p className="mt-2">The link expires in 30 minutes.</p>
        </Alert>
      ) : (
        <>
          {request.error ? <ErrorAlert error={request.error} /> : null}
          <form noValidate onSubmit={onSubmit} className="space-y-4">
            <FormField
              label="Email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={setEmail}
              error={emailError}
            />
            <SubmitButton pending={request.isPending} pendingLabel="Sending…">
              Send reset link
            </SubmitButton>
          </form>
        </>
      )}
    </AuthCard>
  );
}
