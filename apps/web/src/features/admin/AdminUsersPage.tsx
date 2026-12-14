import { USER_ROLES, USER_STATUSES } from '@forgestack/shared';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useState, type SubmitEvent } from 'react';
import { useSearchParams } from 'react-router';
import { Alert, ErrorAlert } from '../../components/Alert';
import { FormField } from '../../components/FormField';
import { LoadMoreButton } from '../../components/LoadMoreButton';
import { SelectField } from '../../components/SelectField';
import { adminUsersQuery, readUserFilters, type Filters } from './api';

function UsersTable({ filters }: { filters: Filters }) {
  const users = useInfiniteQuery(adminUsersQuery(filters));
  if (users.isPending) {
    return <div aria-busy="true" className="h-24 animate-pulse rounded-lg bg-slate-200" />;
  }
  if (users.isError) return <ErrorAlert error={users.error} />;
  const items = users.data.pages.flatMap((page) => page.data);
  if (items.length === 0) {
    return (
      <Alert tone="info">
        <p>No users match these filters.</p>
      </Alert>
    );
  }
  return (
    <div className="space-y-3">
      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              <th scope="col" className="p-2 font-medium">
                Name
              </th>
              <th scope="col" className="p-2 font-medium">
                Email
              </th>
              <th scope="col" className="p-2 font-medium">
                Role
              </th>
              <th scope="col" className="p-2 font-medium">
                Status
              </th>
              <th scope="col" className="p-2 font-medium">
                Verified
              </th>
              <th scope="col" className="p-2 font-medium">
                Created
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {items.map((u) => (
              <tr key={u.id}>
                <td className="p-2 break-words">{u.displayName}</td>
                <td className="p-2 break-all">{u.email}</td>
                <td className="p-2">{u.role}</td>
                <td className="p-2">{u.status}</td>
                <td className="p-2">{u.emailVerifiedAt ? 'Yes' : 'No'}</td>
                <td className="p-2 whitespace-nowrap">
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
      <h2 id="admin-users" className="text-lg font-semibold">
        Users
      </h2>
      <form
        role="search"
        onSubmit={onSubmit}
        className="grid items-end gap-3 rounded-lg border border-slate-200 bg-white p-3 sm:grid-cols-4"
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
        <button
          type="submit"
          className="rounded-md bg-slate-900 px-3 py-2 text-sm font-medium text-white hover:bg-slate-700"
        >
          Apply filters
        </button>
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
