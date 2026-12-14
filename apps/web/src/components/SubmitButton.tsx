import type { ReactNode } from 'react';
import { Button } from './ui/Button';

/** The form's main action: full width, disabled and busy while the request runs. */
export function SubmitButton({
  pending,
  pendingLabel,
  children,
}: {
  pending: boolean;
  pendingLabel: string;
  children: ReactNode;
}) {
  return (
    <Button type="submit" variant="primary" loading={pending} className="w-full">
      {pending ? pendingLabel : children}
    </Button>
  );
}
