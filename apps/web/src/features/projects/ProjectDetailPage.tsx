import { updateProjectBodySchema, type Project } from '@forgestack/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type SubmitEvent } from 'react';
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  ListTodo,
  Settings,
  Trash2,
  Users,
} from 'lucide-react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { Alert, ErrorAlert } from '../../components/Alert';
import { ConfirmButton } from '../../components/ConfirmButton';
import { FormField } from '../../components/FormField';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';
import { Card, CardHeader } from '../../components/ui/Card';
import { PageHeader } from '../../components/ui/PageHeader';
import { Skeleton } from '../../components/ui/Skeleton';
import { TabLinks } from '../../components/ui/Tabs';
import { useToast } from '../../components/ui/Toast';
import { TextAreaField } from '../../components/TextAreaField';
import { ApiError } from '../../lib/api-client';
import { queryKeys } from '../../lib/query-keys';
import { serverFieldErrors, zodFieldErrors, type FieldErrors } from '../auth/form-errors';
import { StepUpForm } from '../auth/StepUpForm';
import { deleteProject, projectQuery, setProjectStatus, updateProject } from './api';
import { TasksSection } from '../tasks/TasksSection';
import { MembersSection } from './MembersSection';
import { canEditProject, isOwner } from './permissions';
import { ProjectMark } from './ProjectMark';
import { RoleBadge } from './RoleBadge';

type Field = 'name' | 'description';

const isCode = (error: unknown, code: string) => error instanceof ApiError && error.code === code;

function EditProjectForm({ project }: { project: Project }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(project.name);
  const [description, setDescription] = useState(project.description);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors<Field>>({});
  const toast = useToast();

  const save = useMutation({
    mutationFn: (body: { name: string; description: string; version: number }) =>
      updateProject(project.id, body),
    onSuccess: async (updated) => {
      queryClient.setQueryData(queryKeys.projects.detail(project.id), updated);
      toast.success('Saved.');
      await queryClient.invalidateQueries({ queryKey: ['projects', 'list'] });
    },
    onError: async (error) => {
      setFieldErrors(serverFieldErrors<Field>(error));
      // Someone else saved first: load their version. The form keeps this user's edits.
      if (isCode(error, 'VERSION_CONFLICT')) {
        await queryClient.invalidateQueries({ queryKey: queryKeys.projects.detail(project.id) });
      }
    },
  });

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    // `project.version` is the latest one loaded: after a conflict, saving again overwrites.
    const parsed = updateProjectBodySchema.safeParse({
      name,
      description,
      version: project.version,
    });
    if (!parsed.success) {
      setFieldErrors(zodFieldErrors<Field>(parsed.error));
      return;
    }
    setFieldErrors({});
    save.mutate({ name, description, version: project.version });
  }

  return (
    <Card as="section" aria-labelledby="edit-project">
      <CardHeader
        id="edit-project"
        title="Details"
        description="The name and description everyone in the project sees."
      />
      <div className="space-y-4 p-4">
        {isCode(save.error, 'VERSION_CONFLICT') ? (
          <Alert tone="error">
            <p>
              Someone else changed this project while you were editing. The latest version is now
              loaded; review your changes and save again to overwrite it.
            </p>
          </Alert>
        ) : save.error && Object.keys(fieldErrors).length === 0 ? (
          <ErrorAlert error={save.error} />
        ) : null}
        <form noValidate onSubmit={onSubmit} className="max-w-xl space-y-4">
          <FormField
            label="Name"
            required
            maxLength={100}
            value={name}
            onChange={setName}
            error={fieldErrors.name}
          />
          <TextAreaField
            label="Description"
            maxLength={2000}
            value={description}
            onChange={setDescription}
            error={fieldErrors.description}
          />
          <div className="flex justify-end">
            <Button type="submit" variant="primary" size="sm" loading={save.isPending}>
              Save changes
            </Button>
          </div>
        </form>
      </div>
    </Card>
  );
}

function OwnerActions({ project }: { project: Project }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [stepUp, setStepUp] = useState(false);

  const toggleStatus = useMutation({
    mutationFn: () =>
      setProjectStatus(
        project.id,
        project.status === 'active' ? 'archive' : 'restore',
        project.version,
      ),
    onSuccess: async (updated) => {
      queryClient.setQueryData(queryKeys.projects.detail(project.id), updated);
      await queryClient.invalidateQueries({ queryKey: ['projects', 'list'] });
    },
    onError: async (error) => {
      if (isCode(error, 'VERSION_CONFLICT')) {
        await queryClient.invalidateQueries({ queryKey: queryKeys.projects.detail(project.id) });
      }
    },
  });

  const remove = useMutation({
    mutationFn: () => deleteProject(project.id),
    onSuccess: async () => {
      queryClient.removeQueries({ queryKey: queryKeys.projects.detail(project.id) });
      queryClient.removeQueries({ queryKey: queryKeys.projects.members(project.id) });
      await queryClient.invalidateQueries({ queryKey: ['projects', 'list'] });
      await navigate('/projects', { replace: true });
    },
    onError: (error) => {
      if (isCode(error, 'REAUTH_REQUIRED')) setStepUp(true);
    },
  });

  const error =
    toggleStatus.error ?? (isCode(remove.error, 'REAUTH_REQUIRED') ? null : remove.error);

  return (
    <Card as="section" aria-labelledby="owner-actions" className="border-danger/30">
      <CardHeader
        id="owner-actions"
        title="Owner actions"
        description="Archiving makes the project read-only for everyone. Deleting removes it and all its tasks."
      />
      <div className="space-y-3 p-4">
        {error ? (
          <ErrorAlert
            error={error}
            message={
              isCode(error, 'VERSION_CONFLICT')
                ? 'The project changed in the meantime. The latest version is now loaded; try again.'
                : undefined
            }
          />
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            loading={toggleStatus.isPending}
            icon={
              project.status === 'active' ? (
                <Archive className="size-4" aria-hidden="true" />
              ) : (
                <ArchiveRestore className="size-4" aria-hidden="true" />
              )
            }
            onClick={() => {
              toggleStatus.mutate();
            }}
          >
            {project.status === 'active' ? 'Archive project' : 'Restore project'}
          </Button>
          <ConfirmButton
            label="Delete project"
            variant="danger"
            icon={<Trash2 className="size-4" aria-hidden="true" />}
            description="Everyone loses access immediately. You will be asked for your password."
            question="Delete this project and all its tasks? This cannot be undone."
            confirmLabel="Delete"
            disabled={remove.isPending}
            onConfirm={() => {
              remove.mutate();
            }}
          />
        </div>
        {stepUp ? (
          <StepUpForm
            onConfirmed={() => {
              setStepUp(false);
              remove.mutate();
            }}
            onCancel={() => {
              setStepUp(false);
              remove.reset();
            }}
          />
        ) : null}
      </div>
    </Card>
  );
}

type Tab = 'tasks' | 'members' | 'settings';

export function ProjectDetailPage() {
  const { projectId = '' } = useParams();
  const [searchParams] = useSearchParams();
  const project = useQuery(projectQuery(projectId));

  if (project.isPending) {
    return (
      <div aria-busy="true" aria-label="Loading project" className="space-y-4">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-9 w-72" />
        <Skeleton className="h-64" />
      </div>
    );
  }
  if (project.isError) {
    // A non-member gets 404, the same as a project that does not exist.
    const notFound =
      project.error instanceof ApiError &&
      (project.error.status === 404 || project.error.code === 'VALIDATION_FAILED');
    return (
      <div className="max-w-xl space-y-4">
        <ErrorAlert
          error={project.error}
          message={notFound ? 'This project does not exist or you are not a member.' : undefined}
        />
        <Link
          to="/projects"
          className="inline-flex items-center gap-1.5 text-[13px] font-medium text-accent-text hover:underline"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          Back to projects
        </Link>
      </div>
    );
  }

  const data = project.data;
  const active = data.status === 'active';
  const canEdit = active && canEditProject(data.role);
  const hasSettings = canEdit || isOwner(data.role);
  const requested = searchParams.get('tab');
  const tab: Tab =
    requested === 'members' || (requested === 'settings' && hasSettings) ? requested : 'tasks';
  const base = `/projects/${data.id}`;

  return (
    <div>
      <PageHeader
        breadcrumbs={[{ label: 'Projects', to: '/projects' }, { label: data.name }]}
        title={
          <span className="flex items-center gap-3">
            <ProjectMark name={data.name} size="lg" />
            {data.name}
          </span>
        }
        meta={
          <>
            <RoleBadge role={data.role} />
            {active ? null : <Badge>archived</Badge>}
          </>
        }
        description={
          data.description ? <p className="whitespace-pre-line">{data.description}</p> : undefined
        }
      />
      {active ? null : (
        <div className="mb-5">
          <Alert tone="info">
            <p>This project is archived and read-only. The owner can restore it.</p>
          </Alert>
        </div>
      )}
      <div className="mb-6">
        <TabLinks
          label="Project sections"
          tabs={[
            {
              label: 'Tasks',
              to: base,
              active: tab === 'tasks',
              icon: <ListTodo aria-hidden="true" className="size-4" />,
            },
            {
              label: 'Members',
              to: `${base}?tab=members`,
              active: tab === 'members',
              icon: <Users aria-hidden="true" className="size-4" />,
            },
            ...(hasSettings
              ? [
                  {
                    label: 'Settings',
                    to: `${base}?tab=settings`,
                    active: tab === 'settings',
                    icon: <Settings aria-hidden="true" className="size-4" />,
                  },
                ]
              : []),
          ]}
        />
      </div>
      {tab === 'tasks' ? <TasksSection project={data} /> : null}
      {tab === 'members' ? <MembersSection project={data} /> : null}
      {tab === 'settings' ? (
        <div className="max-w-3xl space-y-6">
          {canEdit ? (
            // Not keyed by version: after a conflict the form keeps the user's unsaved edits.
            <EditProjectForm project={data} />
          ) : null}
          {isOwner(data.role) ? <OwnerActions project={data} /> : null}
        </div>
      ) : null}
    </div>
  );
}
