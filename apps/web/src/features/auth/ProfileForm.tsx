import {
  DISPLAY_NAME_MAX_LENGTH,
  updateProfileBodySchema,
  type SessionUser,
} from '@forgestack/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type SubmitEvent } from 'react';
import { ErrorAlert } from '../../components/Alert';
import { FormField } from '../../components/FormField';
import { Avatar } from '../../components/ui/Avatar';
import { Button } from '../../components/ui/Button';
import { useToast } from '../../components/ui/Toast';
import { updateProfile } from './api';
import { zodFieldErrors } from './form-errors';

export function ProfileForm({ user }: { user: SessionUser }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [displayName, setDisplayName] = useState(user.displayName);
  const [error, setError] = useState<string>();

  const save = useMutation({
    mutationFn: (name: string) => updateProfile(queryClient, name),
    onSuccess: () => {
      toast.success('Profile updated.');
    },
  });

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = updateProfileBodySchema.safeParse({ displayName });
    if (!parsed.success) {
      setError(zodFieldErrors<'displayName'>(parsed.error).displayName);
      return;
    }
    setError(undefined);
    save.mutate(parsed.data.displayName);
  }

  const unchanged = displayName.trim() === user.displayName;
  return (
    <form noValidate onSubmit={onSubmit} className="space-y-4">
      <div className="flex items-center gap-3">
        <Avatar name={displayName || user.displayName} size="lg" />
        <div className="min-w-0 text-[13px]">
          <p className="truncate font-medium text-fg">{user.displayName}</p>
          <p className="truncate text-fg-muted">{user.email}</p>
        </div>
      </div>
      {save.error ? <ErrorAlert error={save.error} /> : null}
      <FormField
        label="Display name"
        autoComplete="name"
        required
        maxLength={DISPLAY_NAME_MAX_LENGTH}
        hint="Shown to the people you work with."
        value={displayName}
        onChange={setDisplayName}
        error={error}
      />
      <div className="flex justify-end">
        <Button
          type="submit"
          variant="primary"
          size="sm"
          loading={save.isPending}
          disabled={unchanged}
        >
          Save profile
        </Button>
      </div>
    </form>
  );
}
