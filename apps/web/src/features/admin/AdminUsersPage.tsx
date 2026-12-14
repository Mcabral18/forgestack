import { USER_ROLES, USER_STATUSES } from '@forgestack/shared';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useState, type SubmitEvent } from 'react';
import { useSearchParams } from 'react-router';
import { Alert, ErrorAlert } from '../../components/Alert';
import { Filter, SearchX } from 'lucide-react';
import { FormField } from '../../components/FormField';
import { Avatar } from '../../components/ui/Avatar';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { SkeletonRows } from '../../components/ui/Skeleton';
import { LoadMoreButton } from '../../components/LoadMoreButton';
import { SelectField } from '../../components/SelectField';
import { adminUsersQuery, readUserFilters, type Filters } from './api';

function UsersTable({ filters }: { filters: Filters }) {
  const users = useInfiniteQuery(adminUsersQuery(filters));
  if (users.isPending) {
    return <SkeletonRows rows={5} label="Loading" />;
  }
  if (users.isError) return <ErrorAlert error={users.error} />;
  const items = users.data.pages.flatMap((page) => page.data);
  if (items.length === 0) {
    return (
      <EmptyState icon={<SearchX className="size-5" />} title="No users match these filters." />
    );
  }
  return (
    <div className="space-y-3">
      <div className="overflow-x-auto rounded-xl border border-line bg-surface shadow-xs">
        <table className="w-full text-left text-[13px]">
          <thead className="border-b border-line bg-surface-2 text-xs text-fg-muted">
            <tr>
              <th scope="col" className="px-3 py-2.5 font-medium whitespace-nowrap">
                Name
              </th>
              <th scope="col" className="px-3 py-2.5 font-medium whitespace-nowrap">
                Email
              </th>
              <th scope="col" className="px-3 py-2.5 font-medium whitespace-nowrap">
                Role
              </th>
              <th scope="col" className="px-3 py-2.5 font-medium whitespace-nowrap">
                Status
              </th>
              <th scope="col" className="px-3 py-2.5 font-medium whitespace-nowrap">
                Verified
              </th>
              <th scope="col" className="px-3 py-2.5 font-medium whitespace-nowrap">
                Created
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {items.map((u) => (
              <tr key={u.id} className="hover:bg-surface-hover">
                <td className="px-3 py-2.5">
                  <span className="flex items-center gap-2 font-medium break-words text-fg">
                    <Avatar name={u.displayName} size="sm" />
                    {u.displayName}
                  </span>
                </td>
                <td className="px-3 py-2.5 break-all text-fg-muted">{u.email}</td>
                <td className="px-3 py-2.5">
                  <Badge tone={u.role === 'user' ? 'neutral' : 'accent'}>{u.role}</Badge>
                </td>
                <td className="px-3 py-2.5">
                  <Badge tone={u.status === 'active' ? 'success' : 'danger'} dot>
                    {u.status}
                  </Badge>
                </td>
                <td className="px-3 py-2.5">{u.emailVerifiedAt ? 'Yes' : 'No'}</td>
                <td className="px-3 py-2.5 whitespace-nowrap">
                  {new Date(u.createdAt).toLocaleDateString()}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <LoadMoreButton
        hasNextPage={users.hasNextPage}
        isFetchingNextPage={users.isFetchingNextPage}
        onClick={() => {
          void users.fetchNextPage();
        }}
      />
    </div>
  );
}

export function AdminUsersPage() {
  const [params, setParams] = useSearchParams();
  const { filters, error } = readUserFilters(params);
  const [q, setQ] = useState(params.get('q') ?? '');
  const [role, setRole] = useState(params.get('role') ?? '');
  const [status, setStatus] = useState(params.get('status') ?? '');

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = new URLSearchParams();
    if (q.trim()) next.set('q', q.trim());
    if (role) next.set('role', role);
    if (status) next.set('status', status);
    setParams(next, { replace: true });
  }

  return (
    <section aria-labelledby="admin-users" className="space-y-4">
      <h2 id="admin-users" className="sr-only">
        Users
      </h2>
      <form
        role="search"
        onSubmit={onSubmit}
        className="grid items-end gap-3 rounded-xl border border-line bg-surface p-3 shadow-xs sm:grid-cols-4"
      >
        <FormField label="Email or name" type="search" maxLength={100} value={q} onChange={setQ} />
        <SelectField
          label="Role"
          value={role}
          onChange={setRole}
          options={[
            { value: '', label: 'Any' },
            ...USER_ROLES.map((r) => ({ value: r, label: r })),
          ]}
        />
        <SelectField
          label="Status"
          value={status}
          onChange={setStatus}
          options={[
            { value: '', label: 'Any' },
            ...USER_STATUSES.map((s) => ({ value: s, label: s })),
          ]}
        />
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
        <UsersTable filters={filters} />
      )}
    </section>
  );
}
