import { PASSWORD_MIN_LENGTH } from '@forgestack/shared';
import { Check, Circle } from 'lucide-react';
import { cn } from '../../lib/cn';
import { codePointLength } from './form-errors';

/**
 * The password rules the client can check, as they are met. Not a "strength" score: the server
 * also rejects common passwords, and says so if it does.
 */
export function PasswordChecklist({
  password,
  confirmation,
}: {
  password: string;
  confirmation?: string;
}) {
  const rules = [
    {
      label: `At least ${String(PASSWORD_MIN_LENGTH)} characters`,
      met: codePointLength(password) >= PASSWORD_MIN_LENGTH,
    },
    ...(confirmation === undefined
      ? []
      : [{ label: 'Both passwords match', met: password.length > 0 && password === confirmation }]),
  ];
  return (
    <ul aria-label="Password requirements" className="space-y-1 text-xs">
      {rules.map((rule) => (
        <li
          key={rule.label}
          className={cn('flex items-center gap-1.5', rule.met ? 'text-success' : 'text-fg-muted')}
        >
          {rule.met ? (
            <Check aria-hidden="true" className="size-3.5" />
          ) : (
            <Circle aria-hidden="true" className="size-3" />
          )}
          {rule.label}
          <span className="sr-only">{rule.met ? '(met)' : '(not met yet)'}</span>
        </li>
      ))}
      <li className="text-fg-subtle">A few unrelated words make a strong, memorable password.</li>
    </ul>
  );
}
