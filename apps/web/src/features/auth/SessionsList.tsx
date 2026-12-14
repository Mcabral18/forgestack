import type { SessionListItem } from '@forgestack/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { LogOut, Monitor } from 'lucide-react';
import { Alert, ErrorAlert } from '../../components/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { SkeletonRows } from '../../components/ui/Skeleton';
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
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[13px] text-fg-muted">
          {sessions.data ? `${String(sessions.data.length)} active` : 'Loading…'}
        </p>
        <Button
          size="sm"
          icon={<LogOut className="size-4" aria-hidden="true" />}
          disabled={revoke.isPending || (sessions.data?.length ?? 0) < 2}
          onClick={() => {
            revoke.mutate({ kind: 'others' });
          }}
        >
          Sign out everywhere else
        </Button>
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
        <SkeletonRows rows={2} label="Loading sessions" />
      ) : sessions.isError ? (
        <ErrorAlert error={sessions.error} />
      ) : sessions.data.length === 0 ? (
        <Alert tone="info">
          <p>No active sessions.</p>
        </Alert>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line">
          {sessions.data.map((session) => (
            <li key={session.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
              <div className="flex min-w-0 items-center gap-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-md bg-surface-2 text-fg-muted">
                  <Monitor className="size-4" aria-hidden="true" />
                </span>
                <div className="min-w-0 text-[13px]">
                  <p className="flex items-center gap-2 font-medium text-fg">
                    <span className="truncate">{describeDevice(session)}</span>
                    {session.current ? <Badge tone="success">This device</Badge> : null}
                  </p>
                  <p className="text-fg-muted">
                    {session.ip ?? 'Unknown IP'} · last active{' '}
                    {new Date(session.lastSeenAt).toLocaleString()}
                  </p>
                </div>
              </div>
              <Button
                size="sm"
                variant="ghost"
                className="text-danger hover:bg-danger-soft"
                disabled={revoke.isPending}
                onClick={() => {
                  revoke.mutate({ kind: 'one', id: session.id });
                }}
              >
                {session.current ? 'Sign out' : 'Revoke'}
                <span className="sr-only"> session {describeDevice(session)}</span>
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
