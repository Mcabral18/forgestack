import {
  addMemberBodySchema,
  type AssignableProjectRole,
  type Project,
  type ProjectMember,
} from '@forgestack/shared';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LogOut, UserPlus } from 'lucide-react';
import { useId, useState, type SubmitEvent } from 'react';
import { useNavigate } from 'react-router';
import { ErrorAlert } from '../../components/Alert';
import { ConfirmButton } from '../../components/ConfirmButton';
import { FormField } from '../../components/FormField';
import { LoadMoreButton } from '../../components/LoadMoreButton';
import { Avatar } from '../../components/ui/Avatar';
import { Button } from '../../components/ui/Button';
import { Card, CardHeader } from '../../components/ui/Card';
import { SkeletonRows } from '../../components/ui/Skeleton';
import { inputClass } from '../../components/ui/styles';
import { useToast } from '../../components/ui/Toast';
import { cn } from '../../lib/cn';
import { queryKeys } from '../../lib/query-keys';
import { sessionQuery } from '../auth/api';
import { zodFieldErrors, type FieldErrors } from '../auth/form-errors';
import { addMember, changeMemberRole, membersQuery, removeMember, transferOwnership } from './api';
import { canManageMember, canManageMembers, grantableRoles, isOwner } from './permissions';
import { RoleBadge } from './RoleBadge';

const selectClass = cn(inputClass, 'h-8 w-auto py-0 pr-7 text-[13px]');

function AddMemberForm({ project }: { project: Project }) {
  const queryClient = useQueryClient();
  const roleId = useId();
  const toast = useToast();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<AssignableProjectRole>('member');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors<'email'>>({});

  const add = useMutation({
    mutationFn: (body: { email: string; role: AssignableProjectRole }) =>
      addMember(project.id, body),
    onSuccess: async () => {
      setEmail('');
      toast.success('Member added.');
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
    <form noValidate onSubmit={onSubmit} aria-labelledby="add-member" className="space-y-3 p-4">
      <div>
        <h3 id="add-member" className="text-[13px] font-semibold text-fg">
          Add a member
        </h3>
        <p className="text-xs text-fg-muted">They need a ForgeStack account with this email.</p>
      </div>
      {add.error ? <ErrorAlert error={add.error} /> : null}
      <div className="grid gap-3 sm:grid-cols-[1fr_auto_auto] sm:items-start">
        <FormField
          label="Email"
          type="email"
          autoComplete="off"
          required
          value={email}
          onChange={setEmail}
          error={fieldErrors.email}
        />
        <div className="space-y-1.5">
          <label htmlFor={roleId} className="block text-[13px] font-medium text-fg">
            Role
          </label>
          <select
            id={roleId}
            value={role}
            onChange={(event) => {
              setRole(event.target.value as AssignableProjectRole);
            }}
            className={cn(inputClass, 'h-9 w-auto')}
          >
            {grantableRoles(project.role).map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </div>
        <Button
          type="submit"
          variant="primary"
          icon={<UserPlus className="size-4" aria-hidden="true" />}
          loading={add.isPending}
          className="sm:mt-[1.6rem]"
        >
          Add member
        </Button>
      </div>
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
      <li
        key={member.userId}
        className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
      >
        <div className="flex min-w-0 items-center gap-3">
          <Avatar name={label} />
          <div className="min-w-0 text-[13px]">
            <p className="truncate font-medium text-fg">
              {label}
              {self ? <span className="ml-1 font-normal text-fg-subtle">(you)</span> : null}
            </p>
            {member.email ? <p className="truncate text-fg-muted">{member.email}</p> : null}
          </div>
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
              variant="ghost"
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
              variant="ghost"
              className="text-danger hover:bg-danger-soft hover:text-danger"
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
              icon={<LogOut className="size-4" aria-hidden="true" />}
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

  const list = members.data?.pages.flatMap((page) => page.data) ?? [];
  return (
    <div className="space-y-4">
      {act.error ? <ErrorAlert error={act.error} /> : null}
      {active && canManageMembers(project.role) ? (
        <Card>
          <AddMemberForm project={project} />
        </Card>
      ) : null}
      <Card as="section" aria-labelledby="members">
        <CardHeader
          id="members"
          title="Members"
          description={
            members.isSuccess
              ? `${String(list.length)}${members.hasNextPage ? '+' : ''} people`
              : undefined
          }
        />
        {members.isPending ? (
          <div className="p-4">
            <SkeletonRows rows={3} label="Loading members" />
          </div>
        ) : members.isError ? (
          <div className="p-4">
            <ErrorAlert error={members.error} />
          </div>
        ) : (
          <>
            <ul className="divide-y divide-line">{list.map(row)}</ul>
            {members.hasNextPage ? (
              <div className="border-t border-line py-2">
                <LoadMoreButton
                  hasNextPage={members.hasNextPage}
                  isFetchingNextPage={members.isFetchingNextPage}
                  onClick={() => {
                    void members.fetchNextPage();
                  }}
                />
              </div>
            ) : null}
          </>
        )}
      </Card>
    </div>
  );
}
