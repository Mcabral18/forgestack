import { createProjectBodySchema, type ProjectStatus } from '@forgestack/shared';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Archive, FolderKanban, FolderOpen, Plus } from 'lucide-react';
import { useId, useState, type SubmitEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { ErrorAlert } from '../../components/Alert';
import { FormField } from '../../components/FormField';
import { LoadMoreButton } from '../../components/LoadMoreButton';
import { TextAreaField } from '../../components/TextAreaField';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { Dialog } from '../../components/ui/Dialog';
import { EmptyState } from '../../components/ui/EmptyState';
import { PageHeader } from '../../components/ui/PageHeader';
import { Skeleton } from '../../components/ui/Skeleton';
import { TabLinks } from '../../components/ui/Tabs';
import { useToast } from '../../components/ui/Toast';
import { queryKeys } from '../../lib/query-keys';
import { serverFieldErrors, zodFieldErrors, type FieldErrors } from '../auth/form-errors';
import { createProject, projectsQuery } from './api';
import { ProjectMark } from './ProjectMark';
import { RoleBadge } from './RoleBadge';

type Field = 'name' | 'description';

function CreateProjectDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const formId = useId();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors<Field>>({});

  const create = useMutation({
    mutationFn: createProject,
    onSuccess: async (project) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.projects.all() });
      toast.success('Project created.');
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
    <Dialog
      open={open}
      onClose={onClose}
      title="New project"
      description="Projects group tasks and the people working on them. You will be its owner."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={formId} variant="primary" loading={create.isPending}>
            Create project
          </Button>
        </>
      }
    >
      <form id={formId} noValidate onSubmit={onSubmit} className="space-y-4">
        {create.error && Object.keys(fieldErrors).length === 0 ? (
          <ErrorAlert error={create.error} />
        ) : null}
        <FormField
          label="Name"
          required
          maxLength={100}
          placeholder="e.g. Website relaunch"
          value={name}
          onChange={setName}
          error={fieldErrors.name}
        />
        <TextAreaField
          label="Description"
          maxLength={2000}
          placeholder="What is it about? (optional)"
          value={description}
          onChange={setDescription}
          error={fieldErrors.description}
        />
      </form>
    </Dialog>
  );
}

function ProjectGridSkeleton() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading projects"
      className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3"
    >
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} className="h-32" />
      ))}
    </div>
  );
}

function ProjectList({ status, onCreate }: { status: ProjectStatus; onCreate: () => void }) {
  const projects = useInfiniteQuery(projectsQuery(status));

  if (projects.isPending) return <ProjectGridSkeleton />;
  if (projects.isError) return <ErrorAlert error={projects.error} />;

  const items = projects.data.pages.flatMap((page) => page.data);
  if (items.length === 0) {
    return status === 'active' ? (
      <EmptyState
        icon={<FolderOpen className="size-5" />}
        title="No projects yet"
        description="You have no active projects yet. Create one to get started."
        action={
          <Button variant="primary" size="sm" icon={<Plus className="size-4" />} onClick={onCreate}>
            New project
          </Button>
        }
      />
    ) : (
      <EmptyState
        icon={<Archive className="size-5" />}
        title="No archived projects."
        description="Projects you archive show up here, read-only."
      />
    );
  }

  return (
    <div className="space-y-4">
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {items.map((project) => (
          <li key={project.id}>
            <Card className="group relative flex h-full flex-col gap-3 p-4 transition-[border-color,box-shadow] hover:border-line-strong hover:shadow-sm">
              <div className="flex items-start justify-between gap-3">
                <ProjectMark name={project.name} />
                <RoleBadge role={project.role} />
              </div>
              <div className="min-w-0 flex-1">
                <Link
                  to={`/projects/${project.id}`}
                  className="block truncate text-sm font-semibold text-fg after:absolute after:inset-0 after:rounded-xl"
                >
                  {project.name}
                </Link>
                <p className="mt-1 line-clamp-2 text-[13px] text-fg-muted">
                  {project.description || 'No description.'}
                </p>
              </div>
              <p className="text-xs text-fg-subtle">
                Updated {new Date(project.updatedAt).toLocaleDateString()}
              </p>
            </Card>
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
  const [searchParams, setSearchParams] = useSearchParams();
  const status: ProjectStatus = searchParams.get('status') === 'archived' ? 'archived' : 'active';
  // `?new=1` (from the command menu or the dashboard) opens the create dialog.
  const creating = searchParams.get('new') === '1';

  function setCreating(open: boolean) {
    setSearchParams(
      (params) => {
        const next = new URLSearchParams(params);
        if (open) next.set('new', '1');
        else next.delete('new');
        return next;
      },
      { replace: true },
    );
  }

  return (
    <div>
      <PageHeader
        title="Projects"
        description="Everything you own or have been added to."
        actions={
          <Button
            variant="primary"
            size="sm"
            icon={<Plus className="size-4" />}
            onClick={() => {
              setCreating(true);
            }}
          >
            New project
          </Button>
        }
      />
      <div className="mb-5">
        <TabLinks
          label="Project status"
          tabs={[
            {
              label: 'Active',
              to: '/projects',
              active: status === 'active',
              icon: <FolderKanban aria-hidden="true" className="size-4" />,
            },
            {
              label: 'Archived',
              to: '/projects?status=archived',
              active: status === 'archived',
              icon: <Archive aria-hidden="true" className="size-4" />,
            },
          ]}
        />
      </div>
      <ProjectList
        status={status}
        onCreate={() => {
          setCreating(true);
        }}
      />
      {creating ? (
        <CreateProjectDialog
          open
          onClose={() => {
            setCreating(false);
          }}
        />
      ) : null}
    </div>
  );
}
