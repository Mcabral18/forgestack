import type { SessionListItem } from '@forgestack/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Alert, ErrorAlert } from '../../components/Alert';
import { ApiError } from '../../lib/api-client';
import { queryKeys } from '../../lib/query-keys';
import { revokeOtherSessions, revokeSession, sessionsQuery } from './api';
import { StepUpForm } from './StepUpForm';

/** What is waiting for a step-up: one session or "all the others". */
type PendingAction = { kind: 'one'; id: string } | { kind: 'others' };

function describeDevice(session: SessionListItem): string {
  return session.userAgent?.trim() || 'Unknown device';
}

export function SessionsList() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const sessions = useQuery(sessionsQuery());
  const [stepUpFor, setStepUpFor] = useState<PendingAction | null>(null);

  const revoke = useMutation({
    mutationFn: async (action: PendingAction) => {
      if (action.kind === 'others') await revokeOtherSessions();
      else await revokeSession(action.id);
      return action;
    },
    onSuccess: async (action) => {
      const current = sessions.data?.find((s) => s.current);
      if (action.kind === 'one' && action.id === current?.id) {
        // Revoking this device is a sign-out.
        queryClient.clear();
        queryClient.setQueryData(queryKeys.auth.session(), null);
        await navigate('/login', { replace: true });
        return;
      }
      await queryClient.invalidateQueries({ queryKey: queryKeys.auth.sessions() });
    },
    onError: (error, action) => {
      if (error instanceof ApiError && error.code === 'REAUTH_REQUIRED') setStepUpFor(action);
    },
  });

  const needsStepUp = revoke.error instanceof ApiError && revoke.error.code === 'REAUTH_REQUIRED';

  return (
    <section aria-labelledby="sessions" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="sessions" className="text-lg font-semibold">
          Where you are signed in
        </h2>
        <button
          type="button"
          disabled={revoke.isPending || (sessions.data?.length ?? 0) < 2}
          onClick={() => {
            revoke.mutate({ kind: 'others' });
          }}
          className="rounded-md border border-slate-300 px-3 py-1.5 text-sm font-medium hover:bg-slate-100 disabled:opacity-50"
        >
          Sign out everywhere else
        </button>
      </div>

      {stepUpFor ? (
        <StepUpForm
          onConfirmed={() => {
            const action = stepUpFor;
            setStepUpFor(null);
            revoke.mutate(action);
          }}
          onCancel={() => {
            setStepUpFor(null);
            revoke.reset();
          }}
        />
      ) : null}
      {revoke.error && !needsStepUp ? <ErrorAlert error={revoke.error} /> : null}

      {sessions.isPending ? (
        <div aria-busy="true" className="h-24 animate-pulse rounded-lg bg-slate-200" />
      ) : sessions.isError ? (
        <ErrorAlert error={sessions.error} />
      ) : sessions.data.length === 0 ? (
        <Alert tone="info">
          <p>No active sessions.</p>
        </Alert>
      ) : (
        <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200">
          {sessions.data.map((session) => (
            <li key={session.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
              <div className="min-w-0 text-sm">
                <p className="truncate font-medium">
                  {describeDevice(session)}
                  {session.current ? (
                    <span className="ml-2 rounded bg-emerald-100 px-1.5 py-0.5 text-xs text-emerald-800">
                      This device
                    </span>
                  ) : null}
                </p>
                <p className="text-slate-600">
                  {session.ip ?? 'Unknown IP'} · last active{' '}
                  {new Date(session.lastSeenAt).toLocaleString()}
                </p>
              </div>
              <button
                type="button"
                disabled={revoke.isPending}
                onClick={() => {
                  revoke.mutate({ kind: 'one', id: session.id });
                }}
                className="rounded-md px-3 py-1.5 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
              >
                {session.current ? 'Sign out' : 'Revoke'}
                <span className="sr-only"> session {describeDevice(session)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
