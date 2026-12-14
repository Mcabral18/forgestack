import { updateProjectBodySchema, type Project } from '@forgestack/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type SubmitEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Alert, ErrorAlert } from '../../components/Alert';
import { ConfirmButton } from '../../components/ConfirmButton';
import { FormField } from '../../components/FormField';
import { SubmitButton } from '../../components/SubmitButton';
import { TextAreaField } from '../../components/TextAreaField';
import { ApiError } from '../../lib/api-client';
import { queryKeys } from '../../lib/query-keys';
import { serverFieldErrors, zodFieldErrors, type FieldErrors } from '../auth/form-errors';
import { StepUpForm } from '../auth/StepUpForm';
import { deleteProject, projectQuery, setProjectStatus, updateProject } from './api';
import { TasksSection } from '../tasks/TasksSection';
import { MembersSection } from './MembersSection';
import { canEditProject, isOwner } from './permissions';
import { RoleBadge } from './RoleBadge';

type Field = 'name' | 'description';

const isCode = (error: unknown, code: string) => error instanceof ApiError && error.code === code;

function EditProjectForm({ project }: { project: Project }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(project.name);
  const [description, setDescription] = useState(project.description);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors<Field>>({});

  const save = useMutation({
    mutationFn: (body: { name: string; description: string; version: number }) =>
      updateProject(project.id, body),
    onSuccess: async (updated) => {
      queryClient.setQueryData(queryKeys.projects.detail(project.id), updated);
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
    <section aria-labelledby="edit-project" className="space-y-3">
      <h2 id="edit-project" className="text-lg font-semibold">
        Details
      </h2>
      {save.isSuccess ? (
        <Alert tone="success">
          <p>Saved.</p>
        </Alert>
      ) : null}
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
      <form noValidate onSubmit={onSubmit} className="max-w-md space-y-3">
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
        <SubmitButton pending={save.isPending} pendingLabel="Saving…">
          Save changes
        </SubmitButton>
      </form>
    </section>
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
    <section aria-labelledby="owner-actions" className="space-y-3">
      <h2 id="owner-actions" className="text-lg font-semibold">
        Owner actions
      </h2>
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
        <button
          type="button"
          disabled={toggleStatus.isPending}
          onClick={() => {
            toggleStatus.mutate();
          }}
          className="rounded-md border border-slate-300 px-3 py-1.5 text-sm font-medium hover:bg-slate-100 disabled:opacity-50"
        >
          {project.status === 'active' ? 'Archive project' : 'Restore project'}
        </button>
        <ConfirmButton
          label="Delete project"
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
    </section>
  );
}

export function ProjectDetailPage() {
  const { projectId = '' } = useParams();
  const project = useQuery(projectQuery(projectId));

  if (project.isPending) {
    return <div aria-busy="true" className="h-40 animate-pulse rounded-lg bg-slate-200" />;
  }
  if (project.isError) {
    // A non-member gets 404, the same as a project that does not exist.
    const notFound =
      project.error instanceof ApiError &&
      (project.error.status === 404 || project.error.code === 'VALIDATION_FAILED');
    return (
      <div className="space-y-3">
        <ErrorAlert
          error={project.error}
          message={notFound ? 'This project does not exist or you are not a member.' : undefined}
        />
        <Link to="/projects" className="text-sm font-medium underline">
          ← Back to projects
        </Link>
      </div>
    );
  }

  const data = project.data;
  const active = data.status === 'active';
  return (
    <div className="space-y-10">
      <header className="space-y-2">
        <Link to="/projects" className="text-sm font-medium text-slate-600 underline">
          ← Projects
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-semibold tracking-tight break-words">{data.name}</h1>
          <RoleBadge role={data.role} />
          {active ? null : (
            <span className="rounded bg-slate-200 px-1.5 py-0.5 text-xs font-medium text-slate-700">
              archived
            </span>
          )}
        </div>
        {data.description ? (
          <p className="max-w-prose whitespace-pre-line text-slate-600">{data.description}</p>
        ) : null}
        {active ? null : (
          <Alert tone="info">
            <p>This project is archived and read-only. The owner can restore it.</p>
          </Alert>
        )}
      </header>

      <TasksSection project={data} />
      {active && canEditProject(data.role) ? (
        // Not keyed by version: after a conflict the form keeps the user's unsaved edits.
        <EditProjectForm project={data} />
      ) : null}
      <MembersSection project={data} />
      {isOwner(data.role) ? <OwnerActions project={data} /> : null}
    </div>
  );
}
