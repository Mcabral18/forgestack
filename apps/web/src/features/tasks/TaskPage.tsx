import {
  TASK_STATUSES,
  updateTaskBodySchema,
  type Project,
  type Task,
  type TaskStatus,
} from '@forgestack/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type SubmitEvent } from 'react';
import { ArrowLeft, Trash2 } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router';
import { Alert, ErrorAlert } from '../../components/Alert';
import { ConfirmButton } from '../../components/ConfirmButton';
import { FormField } from '../../components/FormField';
import { SelectField } from '../../components/SelectField';
import { Button } from '../../components/ui/Button';
import { Avatar } from '../../components/ui/Avatar';
import { Card, CardHeader } from '../../components/ui/Card';
import { PageHeader } from '../../components/ui/PageHeader';
import { Skeleton } from '../../components/ui/Skeleton';
import { useToast } from '../../components/ui/Toast';
import { TextAreaField } from '../../components/TextAreaField';
import { ApiError } from '../../lib/api-client';
import { queryKeys } from '../../lib/query-keys';
import { sessionQuery } from '../auth/api';
import { serverFieldErrors, zodFieldErrors, type FieldErrors } from '../auth/form-errors';
import { projectQuery } from '../projects/api';
import { deleteTask, invalidateTasks, taskQuery, updateTask } from './api';
import { formatDueDate, PRIORITY_LABELS, PriorityText, STATUS_LABELS, StatusBadge } from './labels';
import { useProjectMembers } from './use-project-members';

type Field = 'title' | 'description' | 'dueDate';

const isCode = (error: unknown, code: string) => error instanceof ApiError && error.code === code;

function TaskEditor({ task, project }: { task: Task; project: Project }) {
  const queryClient = useQueryClient();
  const members = useProjectMembers(project.id);
  const [title, setTitle] = useState(task.title);
  const [description, setDescription] = useState(task.description);
  const [status, setStatus] = useState<string>(task.status);
  const [priority, setPriority] = useState(String(task.priority));
  const [assigneeId, setAssigneeId] = useState(task.assignee?.id ?? '');
  const [dueDate, setDueDate] = useState(task.dueDate ?? '');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors<Field>>({});
  const toast = useToast();

  const save = useMutation({
    mutationFn: (body: Parameters<typeof updateTask>[1]) => updateTask(task.id, body),
    onSuccess: async (updated) => {
      queryClient.setQueryData(queryKeys.tasks.detail(task.id), updated);
      toast.success('Saved.');
      await invalidateTasks(queryClient);
    },
    onError: async (error) => {
      setFieldErrors(serverFieldErrors<Field>(error));
      // Someone else saved first: load their version. The form keeps this user's edits.
      if (isCode(error, 'VERSION_CONFLICT')) {
        await queryClient.invalidateQueries({ queryKey: queryKeys.tasks.detail(task.id) });
      }
    },
  });

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = updateTaskBodySchema.safeParse({
      title,
      description,
      status,
      priority: Number(priority),
      assigneeId: assigneeId || null,
      dueDate: dueDate || null,
      // The latest version loaded: after a conflict, saving again overwrites.
      version: task.version,
    });
    if (!parsed.success) {
      setFieldErrors(zodFieldErrors<Field>(parsed.error));
      return;
    }
    setFieldErrors({});
    save.mutate(parsed.data);
  }

  // The current assignee stays selectable even when not among the members loaded so far.
  const assigneeOptions = [
    { value: '', label: 'Unassigned' },
    ...members.map((m) => ({ value: m.userId, label: m.displayName })),
  ];
  if (task.assignee && !members.some((m) => m.userId === task.assignee?.id)) {
    assigneeOptions.push({ value: task.assignee.id, label: task.assignee.displayName });
  }

  return (
    <form noValidate onSubmit={onSubmit} aria-labelledby="edit-task" className="space-y-4">
      <h2 id="edit-task" className="sr-only">
        Edit task
      </h2>
      {isCode(save.error, 'VERSION_CONFLICT') ? (
        <Alert tone="error">
          <p>
            Someone else changed this task while you were editing. The latest version is now loaded;
            review your changes and save again to overwrite it.
          </p>
        </Alert>
      ) : save.error && Object.keys(fieldErrors).length === 0 ? (
        <ErrorAlert error={save.error} />
      ) : null}
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <Card className="space-y-4 p-5">
          <FormField
            label="Title"
            required
            maxLength={200}
            value={title}
            onChange={setTitle}
            error={fieldErrors.title}
          />
          <TextAreaField
            label="Description"
            rows={10}
            maxLength={5000}
            placeholder="Add more detail…"
            value={description}
            onChange={setDescription}
            error={fieldErrors.description}
          />
        </Card>
        <Card as="section" aria-labelledby="task-properties" className="lg:sticky lg:top-20">
          <CardHeader id="task-properties" title="Properties" />
          <div className="space-y-4 p-4">
            <SelectField
              label="Status"
              value={status}
              onChange={setStatus}
              options={TASK_STATUSES.map((s: TaskStatus) => ({
                value: s,
                label: STATUS_LABELS[s],
              }))}
            />
            <SelectField
              label="Priority"
              value={priority}
              onChange={setPriority}
              options={PRIORITY_LABELS.map((label, value) => ({ value: String(value), label }))}
            />
            <SelectField
              label="Assignee"
              value={assigneeId}
              onChange={setAssigneeId}
              options={assigneeOptions}
            />
            <FormField
              label="Due date"
              type="date"
              value={dueDate}
              onChange={setDueDate}
              error={fieldErrors.dueDate}
            />
            <Button type="submit" variant="primary" loading={save.isPending} className="w-full">
              Save task
            </Button>
          </div>
        </Card>
      </div>
    </form>
  );
}

function DeleteTask({ task }: { task: Task }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const remove = useMutation({
    mutationFn: () => deleteTask(task.id),
    onSuccess: async () => {
      queryClient.removeQueries({ queryKey: queryKeys.tasks.detail(task.id) });
      await invalidateTasks(queryClient);
      await navigate(`/projects/${task.projectId}`, { replace: true });
    },
  });
  return (
    <div className="space-y-2">
      {remove.error ? <ErrorAlert error={remove.error} /> : null}
      <ConfirmButton
        label="Delete task"
        variant="ghost"
        className="text-danger hover:bg-danger-soft hover:text-danger"
        icon={<Trash2 aria-hidden="true" className="size-4" />}
        question="Delete this task? This cannot be undone."
        confirmLabel="Delete"
        disabled={remove.isPending}
        onConfirm={() => {
          remove.mutate();
        }}
      />
    </div>
  );
}

function TaskView({ task }: { task: Task }) {
  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
      <Card className="p-5">
        <h2 className="mb-2 text-[13px] font-semibold text-fg">Description</h2>
        {task.description ? (
          <p className="text-sm whitespace-pre-wrap text-fg">{task.description}</p>
        ) : (
          <p className="text-sm text-fg-subtle">No description.</p>
        )}
      </Card>
      <Card as="section" aria-labelledby="task-properties">
        <CardHeader id="task-properties" title="Properties" />
        <dl className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-3 p-4 text-[13px]">
          <dt className="text-fg-muted">Status</dt>
          <dd>
            <StatusBadge status={task.status} />
          </dd>
          <dt className="text-fg-muted">Priority</dt>
          <dd>
            <PriorityText priority={task.priority} />
          </dd>
          <dt className="text-fg-muted">Assignee</dt>
          <dd className="flex items-center gap-2 text-fg">
            {task.assignee ? <Avatar name={task.assignee.displayName} size="sm" /> : null}
            <span>{task.assignee ? task.assignee.displayName : 'Unassigned'}</span>
          </dd>
          <dt className="text-fg-muted">Due</dt>
          <dd className="text-fg">{task.dueDate ? formatDueDate(task.dueDate) : 'No due date'}</dd>
        </dl>
      </Card>
    </div>
  );
}

export function TaskPage() {
  const { taskId = '' } = useParams();
  const { data: me } = useQuery(sessionQuery());
  const task = useQuery(taskQuery(taskId));
  const project = useQuery({ ...projectQuery(task.data?.projectId ?? ''), enabled: !!task.data });

  if (task.isPending || (task.isSuccess && project.isPending)) {
    return (
      <div aria-busy="true" aria-label="Loading task" className="space-y-4">
        <Skeleton className="h-4 w-48" />
        <Skeleton className="h-8 w-80" />
        <Skeleton className="h-64" />
      </div>
    );
  }
  const error = task.error ?? project.error;
  if (error) {
    // A non-member gets 404, the same as a task that does not exist.
    const notFound =
      error instanceof ApiError && (error.status === 404 || error.code === 'VALIDATION_FAILED');
    return (
      <div className="max-w-xl space-y-4">
        <ErrorAlert
          error={error}
          message={notFound ? 'This task does not exist or you cannot see it.' : undefined}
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
  if (!task.data || !project.data) return null;

  const data = task.data;
  const proj = project.data;
  const writable = proj.status === 'active' && proj.role !== 'viewer';
  const canDelete =
    writable &&
    (proj.role === 'owner' || proj.role === 'admin' || data.createdBy === (me?.id ?? null));

  return (
    <div>
      <PageHeader
        breadcrumbs={[
          { label: 'Projects', to: '/projects' },
          { label: proj.name, to: `/projects/${proj.id}` },
          { label: data.title },
        ]}
        title={data.title}
        meta={<StatusBadge status={data.status} />}
        actions={canDelete ? <DeleteTask task={data} /> : undefined}
      />
      {proj.status === 'archived' ? (
        <div className="mb-5">
          <Alert tone="info">
            <p>This task's project is archived, so the task is read-only.</p>
          </Alert>
        </div>
      ) : null}
      {writable ? <TaskEditor task={data} project={proj} /> : <TaskView task={data} />}
    </div>
  );
}
