import {
  addMemberBodySchema,
  type AssignableProjectRole,
  type Project,
  type ProjectMember,
} from '@forgestack/shared';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState, type SubmitEvent } from 'react';
import { useNavigate } from 'react-router';
import { Alert, ErrorAlert } from '../../components/Alert';
import { ConfirmButton } from '../../components/ConfirmButton';
import { FormField } from '../../components/FormField';
import { LoadMoreButton } from '../../components/LoadMoreButton';
import { SubmitButton } from '../../components/SubmitButton';
import { queryKeys } from '../../lib/query-keys';
import { sessionQuery } from '../auth/api';
import { zodFieldErrors, type FieldErrors } from '../auth/form-errors';
import { addMember, changeMemberRole, membersQuery, removeMember, transferOwnership } from './api';
import { canManageMember, canManageMembers, grantableRoles, isOwner } from './permissions';
import { RoleBadge } from './RoleBadge';

const selectClass =
  'rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm focus:border-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900';

function AddMemberForm({ project }: { project: Project }) {
  const queryClient = useQueryClient();
  const roleId = useId();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<AssignableProjectRole>('member');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors<'email'>>({});

  const add = useMutation({
    mutationFn: (body: { email: string; role: AssignableProjectRole }) =>
      addMember(project.id, body),
    onSuccess: async () => {
      setEmail('');
      await queryClient.invalidateQueries({ queryKey: queryKeys.projects.members(project.id) });
    },
  });

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = addMemberBodySchema.safeParse({ email, role });
    if (!parsed.success) {
      setFieldErrors(zodFieldErrors<'email'>(parsed.error));
      return;
    }
    setFieldErrors({});
    add.mutate(parsed.data);
  }

  return (
    <form
      noValidate
      onSubmit={onSubmit}
      aria-labelledby="add-member"
      className="max-w-md space-y-3 rounded-lg border border-slate-200 p-4"
    >
      <h3 id="add-member" className="font-medium">
        Add a member
      </h3>
      <p className="text-xs text-slate-500">They need a ForgeStack account with this email.</p>
      {add.isSuccess ? (
        <Alert tone="success">
          <p>Member added.</p>
        </Alert>
      ) : null}
      {add.error ? <ErrorAlert error={add.error} /> : null}
      <FormField
        label="Email"
        type="email"
        autoComplete="off"
        required
        value={email}
        onChange={setEmail}
        error={fieldErrors.email}
      />
      <div className="space-y-1">
        <label htmlFor={roleId} className="block text-sm font-medium text-slate-800">
          Role
        </label>
        <select
          id={roleId}
          value={role}
          onChange={(event) => {
            setRole(event.target.value as AssignableProjectRole);
          }}
          className={selectClass}
        >
          {grantableRoles(project.role).map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </div>
      <SubmitButton pending={add.isPending} pendingLabel="Adding…">
        Add member
      </SubmitButton>
    </form>
  );
}

type MemberAction =
  | { kind: 'role'; userId: string; role: AssignableProjectRole }
  | { kind: 'remove'; userId: string }
  | { kind: 'leave'; userId: string }
  | { kind: 'transfer'; userId: string };

export function MembersSection({ project }: { project: Project }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { data: me } = useQuery(sessionQuery());
  const members = useInfiniteQuery(membersQuery(project.id));
  const active = project.status === 'active';

  const act = useMutation({
    mutationFn: async (action: MemberAction) => {
      if (action.kind === 'role') await changeMemberRole(project.id, action.userId, action.role);
      else if (action.kind === 'transfer') await transferOwnership(project.id, action.userId);
      else await removeMember(project.id, action.userId);
      return action;
    },
    onSuccess: async (action) => {
      if (action.kind === 'leave') {
        queryClient.removeQueries({ queryKey: queryKeys.projects.detail(project.id) });
        queryClient.removeQueries({ queryKey: queryKeys.projects.members(project.id) });
        await queryClient.invalidateQueries({ queryKey: ['projects', 'list'] });
        await navigate('/projects', { replace: true });
        return;
      }
      // A transfer also changes the caller's own role, so refresh the project too.
      await queryClient.invalidateQueries({ queryKey: queryKeys.projects.all() });
    },
  });

  function row(member: ProjectMember) {
    const self = member.userId === me?.id;
    const manageable = active && !self && canManageMember(project.role, member.role);
    const label = member.displayName;
    return (
      <li key={member.userId} className="flex flex-wrap items-center justify-between gap-3 p-3">
        <div className="min-w-0 text-sm">
          <p className="truncate font-medium">
            {label}
            {self ? <span className="ml-1 text-slate-500">(you)</span> : null}
          </p>
          {member.email ? <p className="truncate text-slate-600">{member.email}</p> : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {manageable ? (
            <select
              aria-label={`Role for ${label}`}
              value={member.role}
              disabled={act.isPending}
              onChange={(event) => {
                act.mutate({
                  kind: 'role',
                  userId: member.userId,
                  role: event.target.value as AssignableProjectRole,
                });
              }}
              className={selectClass}
            >
              {grantableRoles(project.role).map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          ) : (
            <RoleBadge role={member.role} />
          )}
          {active && isOwner(project.role) && !self ? (
            <ConfirmButton
              label="Make owner"
              question={`Transfer ownership to ${label}? You will become an admin.`}
              confirmLabel="Transfer"
              disabled={act.isPending}
              onConfirm={() => {
                act.mutate({ kind: 'transfer', userId: member.userId });
              }}
            />
          ) : null}
          {manageable ? (
            <ConfirmButton
              label="Remove"
              question={`Remove ${label} from the project?`}
              confirmLabel="Remove"
              disabled={act.isPending}
              onConfirm={() => {
                act.mutate({ kind: 'remove', userId: member.userId });
              }}
            >
              <span className="sr-only"> {label}</span>
            </ConfirmButton>
          ) : null}
          {self && !isOwner(member.role) ? (
            <ConfirmButton
              label="Leave project"
              question="Leave this project? You will lose access to it."
              confirmLabel="Leave"
              disabled={act.isPending}
              onConfirm={() => {
                act.mutate({ kind: 'leave', userId: member.userId });
              }}
            />
          ) : null}
        </div>
      </li>
    );
  }

  return (
    <section aria-labelledby="members" className="space-y-4">
      <h2 id="members" className="text-lg font-semibold">
        Members
      </h2>
      {act.error ? <ErrorAlert error={act.error} /> : null}
      {members.isPending ? (
        <div aria-busy="true" className="h-24 animate-pulse rounded-lg bg-slate-200" />
      ) : members.isError ? (
        <ErrorAlert error={members.error} />
      ) : (
        <div className="space-y-3">
          <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
            {members.data.pages.flatMap((page) => page.data).map(row)}
          </ul>
          <LoadMoreButton
            hasNextPage={members.hasNextPage}
            isFetchingNextPage={members.isFetchingNextPage}
            onClick={() => {
              void members.fetchNextPage();
            }}
          />
        </div>
      )}
      {active && canManageMembers(project.role) ? <AddMemberForm project={project} /> : null}
    </section>
  );
}
