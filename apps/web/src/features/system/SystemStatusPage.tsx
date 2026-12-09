import { useQuery } from '@tanstack/react-query';
import { ApiError } from '../../lib/api-client';
import { apiMetaQuery } from './api';

export function SystemStatusPage() {
  const { data, error, isPending, refetch, isFetching } = useQuery(apiMetaQuery());

  return (
    <section className="space-y-4">
      <header className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold tracking-tight">System status</h1>
        <button
          type="button"
          onClick={() => void refetch()}
          disabled={isFetching}
          className="rounded-md bg-slate-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50"
        >
          {isFetching ? 'Checking…' : 'Check again'}
        </button>
      </header>

      {isPending ? (
        <div aria-busy="true" className="h-24 animate-pulse rounded-lg bg-slate-200" />
      ) : error ? (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-red-900">
          <p className="font-medium">The API is not reachable.</p>
          <p className="text-sm">{error.message}</p>
          {error instanceof ApiError && error.requestId ? (
            <p className="mt-1 font-mono text-xs">Request ID: {error.requestId}</p>
          ) : null}
        </div>
      ) : (
        <dl className="grid grid-cols-1 gap-3 rounded-lg border border-emerald-200 bg-emerald-50 p-4 sm:grid-cols-3">
          <div>
            <dt className="text-xs uppercase text-emerald-800">API</dt>
            <dd className="font-medium">{data.data.name}</dd>
          </div>
          <div>
            <dt className="text-xs uppercase text-emerald-800">Version</dt>
            <dd className="font-medium">{data.data.apiVersion}</dd>
          </div>
          <div>
            <dt className="text-xs uppercase text-emerald-800">Server time</dt>
            <dd className="font-medium">{new Date(data.data.serverTime).toLocaleString()}</dd>
          </div>
        </dl>
      )}
    </section>
  );
}
