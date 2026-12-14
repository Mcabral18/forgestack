import { CircleAlert, CircleCheck, Info } from 'lucide-react';
import type { ReactNode } from 'react';
import { ApiError } from '../lib/api-client';

const tones = {
  error: {
    box: 'border-danger/25 bg-danger-soft',
    icon: <CircleAlert className="size-4 text-danger" />,
  },
  success: {
    box: 'border-success/25 bg-success-soft',
    icon: <CircleCheck className="size-4 text-success" />,
  },
  info: { box: 'border-line bg-surface-2', icon: <Info className="size-4 text-fg-muted" /> },
} as const;

export function Alert({ tone, children }: { tone: keyof typeof tones; children: ReactNode }) {
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={`flex gap-2.5 rounded-lg border p-3 text-[13px] text-fg ${tones[tone].box}`}
    >
      <span aria-hidden="true" className="mt-px shrink-0">
        {tones[tone].icon}
      </span>
      <div className="min-w-0 flex-1 break-words">{children}</div>
    </div>
  );
}

/** Shows a failed request's message, plus the request id for support when there is one. */
export function ErrorAlert({ error, message }: { error: unknown; message?: string | undefined }) {
  return (
    <Alert tone="error">
      <p>{message ?? errorMessage(error)}</p>
      {error instanceof ApiError && error.requestId ? (
        <p className="mt-1 font-mono text-[11px] text-fg-muted">Request ID: {error.requestId}</p>
      ) : null}
    </Alert>
  );
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'NETWORK_ERROR') return 'Could not reach the server. Check your connection.';
    if (error.code === 'RATE_LIMITED') return 'Too many attempts. Please wait and try again.';
    if (error.status >= 500 || error.code === 'INVALID_RESPONSE') {
      return 'Something went wrong on our side. Please try again.';
    }
    return error.message;
  }
  return 'Something went wrong. Please try again.';
}
