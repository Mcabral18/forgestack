import { useQuery } from '@tanstack/react-query';
import { CircleCheck, CircleX, RefreshCw } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { PageHeader } from '../../components/ui/PageHeader';
import { Skeleton } from '../../components/ui/Skeleton';
import { ApiError } from '../../lib/api-client';
import { apiMetaQuery } from './api';

export function SystemStatusPage() {
  const { data, error, isPending, refetch, isFetching } = useQuery(apiMetaQuery());

  return (
    <section className="mx-auto max-w-3xl">
      <PageHeader
        title="System status"
        description="A live check against the API."
        actions={
          <Button
            size="sm"
            loading={isFetching}
            icon={<RefreshCw aria-hidden="true" className="size-4" />}
            onClick={() => void refetch()}
          >
            {isFetching ? 'Checking…' : 'Check again'}
          </Button>
        }
      />

      {isPending ? (
        <Skeleton className="h-32" />
      ) : error ? (
        <div role="alert" className="rounded-xl border border-danger/30 bg-danger-soft p-5">
          <p className="flex items-center gap-2 font-medium text-danger">
            <CircleX aria-hidden="true" className="size-5" />
            The API is not reachable.
          </p>
          <p className="mt-1 text-sm text-fg">{error.message}</p>
          {error instanceof ApiError && error.requestId ? (
            <p className="mt-2 font-mono text-xs text-fg-muted">Request ID: {error.requestId}</p>
          ) : null}
        </div>
      ) : (
        <Card className="overflow-hidden">
          <p className="flex items-center gap-2 border-b border-line bg-success-soft px-5 py-3 text-sm font-medium text-success">
            <CircleCheck aria-hidden="true" className="size-5" />
            All systems operational
          </p>
          <dl className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-3">
            <div>
              <dt className="text-xs font-medium text-fg-muted">API</dt>
              <dd className="mt-1 font-medium text-fg">{data.data.name}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-fg-muted">Version</dt>
              <dd className="mt-1 font-mono text-sm text-fg">{data.data.apiVersion}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-fg-muted">Server time</dt>
              <dd className="mt-1 font-medium text-fg tabular-nums">
                {new Date(data.data.serverTime).toLocaleString()}
              </dd>
            </div>
          </dl>
        </Card>
      )}
    </section>
  );
}
