import { createProjectBodySchema, type ProjectStatus } from '@forgestack/shared';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type SubmitEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { Alert, ErrorAlert } from '../../components/Alert';
import { FormField } from '../../components/FormField';
import { LoadMoreButton } from '../../components/LoadMoreButton';
import { SubmitButton } from '../../components/SubmitButton';
import { TextAreaField } from '../../components/TextAreaField';
import { queryKeys } from '../../lib/query-keys';
import { serverFieldErrors, zodFieldErrors, type FieldErrors } from '../auth/form-errors';
import { createProject, projectsQuery } from './api';
import { RoleBadge } from './RoleBadge';

type Field = 'name' | 'description';

function CreateProjectForm() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors<Field>>({});

  const create = useMutation({
    mutationFn: createProject,
    onSuccess: async (project) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.projects.all() });
      await navigate(`/projects/${project.id}`);
    },
    onError: (error) => {
      setFieldErrors(serverFieldErrors<Field>(error));
    },
  });

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = createProjectBodySchema.safeParse({ name, description });
    if (!parsed.success) {
      setFieldErrors(zodFieldErrors<Field>(parsed.error));
      return;
    }
    setFieldErrors({});
    create.mutate(parsed.data);
  }

  return (
    <section aria-labelledby="new-project" className="space-y-3">
      <h2 id="new-project" className="text-lg font-semibold">
        New project
      </h2>
      {create.error && Object.keys(fieldErrors).length === 0 ? (
        <ErrorAlert error={create.error} />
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
        <SubmitButton pending={create.isPending} pendingLabel="Creating…">
          Create project
        </SubmitButton>
      </form>
    </section>
  );
}

const tabClass = (active: boolean) =>
  `rounded-md px-3 py-1.5 text-sm font-medium ${
    active ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-200'
  }`;

function ProjectList({ status }: { status: ProjectStatus }) {
  const projects = useInfiniteQuery(projectsQuery(status));

  if (projects.isPending) {
    return <div aria-busy="true" className="h-24 animate-pulse rounded-lg bg-slate-200" />;
  }
  if (projects.isError) return <ErrorAlert error={projects.error} />;

  const items = projects.data.pages.flatMap((page) => page.data);
  if (items.length === 0) {
    return (
      <Alert tone="info">
        <p>
          {status === 'active'
            ? 'You have no active projects yet. Create one to get started.'
            : 'No archived projects.'}
        </p>
      </Alert>
    );
  }

  return (
    <div className="space-y-3">
      <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
        {items.map((project) => (
          <li key={project.id} className="p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Link
                to={`/projects/${project.id}`}
                className="truncate font-medium underline-offset-2 hover:underline"
              >
                {project.name}
              </Link>
              <RoleBadge role={project.role} />
            </div>
            {project.description ? (
              <p className="mt-1 line-clamp-2 text-sm text-slate-600">{project.description}</p>
            ) : null}
          </li>
        ))}
      </ul>
      <LoadMoreButton
        hasNextPage={projects.hasNextPage}
        isFetchingNextPage={projects.isFetchingNextPage}
        onClick={() => {
          void projects.fetchNextPage();
        }}
      />
    </div>
  );
}

export function ProjectsPage() {
  const [searchParams] = useSearchParams();
  const status: ProjectStatus = searchParams.get('status') === 'archived' ? 'archived' : 'active';

  return (
    <div className="space-y-10">
      <section aria-labelledby="projects" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 id="projects" className="text-2xl font-semibold tracking-tight">
            Projects
          </h1>
          <nav aria-label="Project status" className="flex gap-1">
            <Link
              to="/projects"
              aria-current={status === 'active' ? 'page' : undefined}
              className={tabClass(status === 'active')}
            >
              Active
            </Link>
            <Link
              to="/projects?status=archived"
              aria-current={status === 'archived' ? 'page' : undefined}
              className={tabClass(status === 'archived')}
            >
              Archived
            </Link>
          </nav>
        </div>
        <ProjectList status={status} />
      </section>
      {status === 'active' ? <CreateProjectForm /> : null}
    </div>
  );
}
