import { registerBodySchema } from '@forgestack/shared';
import { useMutation } from '@tanstack/react-query';
import { useState, type SubmitEvent } from 'react';
import { Link } from 'react-router';
import { Alert, ErrorAlert } from '../../components/Alert';
import { FormField } from '../../components/FormField';
import { SubmitButton } from '../../components/SubmitButton';
import { register } from './api';
import { AuthCard } from './AuthCard';
import { PasswordChecklist } from './PasswordChecklist';
import {
  newPasswordErrors,
  serverFieldErrors,
  zodFieldErrors,
  type FieldErrors,
} from './form-errors';

type Field = 'displayName' | 'email' | 'password' | 'confirmation';

export function RegisterPage() {
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors<Field>>({});

  const signUp = useMutation({
    mutationFn: register,
    onError: (error) => {
      setFieldErrors(serverFieldErrors<Field>(error));
    },
  });

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = registerBodySchema.safeParse({ displayName, email, password });
    const errors: FieldErrors<Field> = {
      ...newPasswordErrors(password, confirmation),
      ...(parsed.success ? {} : zodFieldErrors<Field>(parsed.error)),
    };
    setFieldErrors(errors);
    if (!parsed.success || Object.keys(errors).length > 0) return;
    signUp.mutate(parsed.data);
  }

  if (signUp.isSuccess) {
    return (
      <AuthCard title="Check your email">
        <Alert tone="success">
          <p>{signUp.data}</p>
          <p className="mt-2">The link expires in 24 hours.</p>
        </Alert>
        <Link
          to="/login"
          className="text-[13px] font-medium text-accent-text underline-offset-4 hover:underline"
        >
          Go to sign in
        </Link>
      </AuthCard>
    );
  }

  const hasFieldErrors = Object.keys(fieldErrors).length > 0;
  return (
    <AuthCard
      title="Create your account"
      description="Start organising projects and tasks with your team."
      footer={
        <p>
          Already have an account?{' '}
          <Link
            to="/login"
            className="font-medium text-accent-text underline-offset-4 hover:underline"
          >
            Sign in
          </Link>
        </p>
      }
    >
      {signUp.error && !hasFieldErrors ? <ErrorAlert error={signUp.error} /> : null}
      <form noValidate onSubmit={onSubmit} className="space-y-4">
        <FormField
          label="Name"
          autoComplete="name"
          required
          value={displayName}
          onChange={setDisplayName}
          error={fieldErrors.displayName}
        />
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
          autoComplete="new-password"
          required
          value={password}
          onChange={setPassword}
          error={fieldErrors.password}
        />
        <FormField
          label="Confirm password"
          type="password"
          autoComplete="new-password"
          required
          value={confirmation}
          onChange={setConfirmation}
          error={fieldErrors.confirmation}
        />
        <PasswordChecklist password={password} confirmation={confirmation} />
        <SubmitButton pending={signUp.isPending} pendingLabel="Creating account…">
          Create account
        </SubmitButton>
      </form>
    </AuthCard>
  );
}
