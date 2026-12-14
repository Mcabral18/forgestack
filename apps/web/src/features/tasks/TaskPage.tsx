import {
  TASK_STATUSES,
  updateTaskBodySchema,
  type Project,
  type Task,
  type TaskStatus,
} from '@forgestack/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type SubmitEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Alert, ErrorAlert } from '../../components/Alert';
import { ConfirmButton } from '../../components/ConfirmButton';
import { FormField } from '../../components/FormField';
import { SelectField } from '../../components/SelectField';
import { SubmitButton } from '../../components/SubmitButton';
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

  const save = useMutation({
    mutationFn: (body: Parameters<typeof updateTask>[1]) => updateTask(task.id, body),
    onSuccess: async (updated) => {
      queryClient.setQueryData(queryKeys.tasks.detail(task.id), updated);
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
    <section aria-labelledby="edit-task" className="space-y-3">
      <h2 id="edit-task" className="text-lg font-semibold">
        Edit task
      </h2>
      {save.isSuccess ? (
        <Alert tone="success">
          <p>Saved.</p>
        </Alert>
      ) : null}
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
      <form noValidate onSubmit={onSubmit} className="max-w-xl space-y-3">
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
          rows={6}
          maxLength={5000}
          value={description}
          onChange={setDescription}
          error={fieldErrors.description}
        />
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectField
            label="Status"
            value={status}
            onChange={setStatus}
            options={TASK_STATUSES.map((s: TaskStatus) => ({ value: s, label: STATUS_LABELS[s] }))}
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
        </div>
        <div className="max-w-48">
          <SubmitButton pending={save.isPending} pendingLabel="Saving…">
            Save task
          </SubmitButton>
        </div>
      </form>
    </section>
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
    <dl className="grid max-w-xl grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
      <dt className="text-slate-500">Status</dt>
      <dd>
        <StatusBadge status={task.status} />
      </dd>
      <dt className="text-slate-500">Priority</dt>
      <dd>
        <PriorityText priority={task.priority} />
      </dd>
      <dt className="text-slate-500">Assignee</dt>
      <dd>{task.assignee ? task.assignee.displayName : 'Unassigned'}</dd>
      <dt className="text-slate-500">Due</dt>
      <dd>{task.dueDate ? formatDueDate(task.dueDate) : 'No due date'}</dd>
    </dl>
  );
}

export function TaskPage() {
  const { taskId = '' } = useParams();
  const { data: me } = useQuery(sessionQuery());
  const task = useQuery(taskQuery(taskId));
  const project = useQuery({ ...projectQuery(task.data?.projectId ?? ''), enabled: !!task.data });

  if (task.isPending || (task.isSuccess && project.isPending)) {
    return <div aria-busy="true" className="h-40 animate-pulse rounded-lg bg-slate-200" />;
  }
  const error = task.error ?? project.error;
  if (error) {
    // A non-member gets 404, the same as a task that does not exist.
    const notFound =
      error instanceof ApiError && (error.status === 404 || error.code === 'VALIDATION_FAILED');
    return (
      <div className="space-y-3">
        <ErrorAlert
          error={error}
          message={notFound ? 'This task does not exist or you cannot see it.' : undefined}
        />
        <Link to="/projects" className="text-sm font-medium underline">
          ← Back to projects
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
    <div className="space-y-8">
      <header className="space-y-2">
        <Link to={`/projects/${proj.id}`} className="text-sm font-medium text-slate-600 underline">
          ← {proj.name}
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight break-words">{data.title}</h1>
        {data.description ? (
          <p className="max-w-prose whitespace-pre-wrap text-slate-700">{data.description}</p>
        ) : null}
        {proj.status === 'archived' ? (
          <Alert tone="info">
            <p>This task's project is archived, so the task is read-only.</p>
          </Alert>
        ) : null}
      </header>
      {writable ? <TaskEditor task={data} project={proj} /> : <TaskView task={data} />}
      {canDelete ? <DeleteTask task={data} /> : null}
    </div>
  );
}
