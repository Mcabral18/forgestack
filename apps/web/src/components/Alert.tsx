import type { ReactNode } from 'react';
import { ApiError } from '../lib/api-client';

const tones = {
  error: 'border-red-200 bg-red-50 text-red-900',
  success: 'border-emerald-200 bg-emerald-50 text-emerald-900',
  info: 'border-slate-200 bg-slate-50 text-slate-800',
} as const;

export function Alert({ tone, children }: { tone: keyof typeof tones; children: ReactNode }) {
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={`rounded-lg border p-3 text-sm ${tones[tone]}`}
    >
      {children}
    </div>
  );
}

/** Shows a failed request's message, plus the request id for support when there is one. */
export function ErrorAlert({ error, message }: { error: unknown; message?: string | undefined }) {
  return (
    <Alert tone="error">
      <p>{message ?? errorMessage(error)}</p>
      {error instanceof ApiError && error.requestId ? (
        <p className="mt-1 font-mono text-xs">Request ID: {error.requestId}</p>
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
