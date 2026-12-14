import { useInfiniteQuery } from '@tanstack/react-query';
import { useState, type SubmitEvent } from 'react';
import { useSearchParams } from 'react-router';
import { Alert, ErrorAlert } from '../../components/Alert';
import { Filter, SearchX } from 'lucide-react';
import { FormField } from '../../components/FormField';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { SkeletonRows } from '../../components/ui/Skeleton';
import { LoadMoreButton } from '../../components/LoadMoreButton';
import { auditLogsQuery, readAuditFilters, type Filters } from './api';

/** `YYYY-MM-DD` (a UTC day) → the ISO instant the API takes; `addDays` moves the bound. */
function dayToIso(day: string, addDays = 0): string {
  const date = new Date(`${day}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + addDays);
  return date.toISOString();
}

/** The UTC day of an ISO instant, for the date inputs. */
function isoToDay(iso: string | null, addDays = 0): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  date.setUTCDate(date.getUTCDate() + addDays);
  return date.toISOString().slice(0, 10);
}

function AuditTable({ filters }: { filters: Filters }) {
  const logs = useInfiniteQuery(auditLogsQuery(filters));
  if (logs.isPending) {
    return <SkeletonRows rows={5} label="Loading" />;
  }
  if (logs.isError) return <ErrorAlert error={logs.error} />;
  const items = logs.data.pages.flatMap((page) => page.data);
  if (items.length === 0) {
    return (
      <EmptyState
        icon={<SearchX className="size-5" />}
        title="No audit entries match these filters."
      />
    );
  }
  return (
    <div className="space-y-3">
      <div className="overflow-x-auto rounded-xl border border-line bg-surface shadow-xs">
        <table className="w-full text-left text-[13px]">
          <thead className="border-b border-line bg-surface-2 text-xs text-fg-muted">
            <tr>
              <th scope="col" className="px-3 py-2.5 font-medium whitespace-nowrap">
                When (UTC)
              </th>
              <th scope="col" className="px-3 py-2.5 font-medium whitespace-nowrap">
                Action
              </th>
              <th scope="col" className="px-3 py-2.5 font-medium whitespace-nowrap">
                Actor
              </th>
              <th scope="col" className="px-3 py-2.5 font-medium whitespace-nowrap">
                Resource
              </th>
              <th scope="col" className="px-3 py-2.5 font-medium whitespace-nowrap">
                Details
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line align-top">
            {items.map((entry) => (
              <tr key={entry.id} className="hover:bg-surface-hover">
                <td className="px-3 py-2.5 font-mono text-xs whitespace-nowrap">
                  {entry.createdAt}
                </td>
                <td className="px-3 py-2.5">
                  <code className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-xs text-fg ring-1 ring-line">
                    {entry.action}
                  </code>
                </td>
                <td className="px-3 py-2.5">
                  {entry.actor ? (
                    <>
                      <span className="block">{entry.actor.displayName}</span>
                      <span className="block text-xs break-all text-fg-subtle">
                        {entry.actor.email}
                      </span>
                    </>
                  ) : (
                    <span className="text-fg-subtle">—</span>
                  )}
                </td>
                <td className="px-3 py-2.5 text-xs">
                  {entry.resourceType ? (
                    <>
                      <span className="block font-mono">{entry.resourceType}</span>
                      <span className="block font-mono break-all text-fg-subtle">
                        {entry.resourceId}
                      </span>
                    </>
                  ) : (
                    <span className="text-fg-subtle">—</span>
                  )}
                </td>
                <td className="px-3 py-2.5 text-xs">
                  {/* Metadata is shown as JSON text, never interpreted. */}
                  {Object.keys(entry.metadata).length > 0 ? (
                    <pre className="mb-1 max-w-xs rounded-md bg-surface-2 p-2 font-mono text-[11px] overflow-x-auto whitespace-pre-wrap break-all">
                      {JSON.stringify(entry.metadata, null, 1)}
                    </pre>
                  ) : null}
                  <span className="block text-fg-subtle">
                    {entry.ip ?? 'no IP'} · {entry.requestId ?? 'no request id'}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <LoadMoreButton
        hasNextPage={logs.hasNextPage}
        isFetchingNextPage={logs.isFetchingNextPage}
        onClick={() => {
          void logs.fetchNextPage();
        }}
      />
    </div>
  );
}

export function AuditLogPage() {
  const [params, setParams] = useSearchParams();
  const { filters, error } = readAuditFilters(params);
  const [actorId, setActorId] = useState(params.get('actorId') ?? '');
  const [action, setAction] = useState(params.get('action') ?? '');
  const [resourceType, setResourceType] = useState(params.get('resourceType') ?? '');
  const [resourceId, setResourceId] = useState(params.get('resourceId') ?? '');
  const [fromDay, setFromDay] = useState(isoToDay(params.get('from')));
  // `to` is exclusive in the API; the form shows the last day included.
  const [toDay, setToDay] = useState(isoToDay(params.get('to'), -1));

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = new URLSearchParams();
    const set = (key: string, value: string) => {
      if (value.trim()) next.set(key, value.trim());
    };
    set('actorId', actorId);
    set('action', action);
    set('resourceType', resourceType);
    set('resourceId', resourceId);
    if (fromDay) next.set('from', dayToIso(fromDay));
    if (toDay) next.set('to', dayToIso(toDay, 1));
    setParams(next, { replace: true });
  }

  return (
    <section aria-labelledby="audit-log" className="space-y-4">
      <h2 id="audit-log" className="sr-only">
        Audit log
      </h2>
      <form
        role="search"
        onSubmit={onSubmit}
        className="grid items-start gap-3 rounded-xl border border-line bg-surface p-3 shadow-xs sm:grid-cols-3"
      >
        <FormField
          label="Action"
          hint='Exact ("auth.login.failure") or a prefix ending in a dot ("auth.").'
          maxLength={100}
          value={action}
          onChange={setAction}
        />
        <FormField label="Actor id" maxLength={36} value={actorId} onChange={setActorId} />
        <FormField
          label="Resource type"
          maxLength={50}
          value={resourceType}
          onChange={setResourceType}
        />
        <FormField label="Resource id" maxLength={36} value={resourceId} onChange={setResourceId} />
        <FormField label="From (UTC day)" type="date" value={fromDay} onChange={setFromDay} />
        <FormField label="To (UTC day, included)" type="date" value={toDay} onChange={setToDay} />
        <div className="flex items-end self-stretch">
          <Button
            type="submit"
            variant="primary"
            icon={<Filter aria-hidden="true" className="size-4" />}
          >
            Apply filters
          </Button>
        </div>
      </form>
      {error !== null ? (
        <Alert tone="error">
          <p>{error}</p>
        </Alert>
      ) : (
        <AuditTable filters={filters} />
      )}
    </section>
  );
}
