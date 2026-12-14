import {
  createTaskBodySchema,
  TASK_STATUSES,
  type Project,
  type TaskStatus,
  type TaskSummary,
} from '@forgestack/shared';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type SubmitEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Alert, ErrorAlert } from '../../components/Alert';
import { FormField } from '../../components/FormField';
import { LoadMoreButton } from '../../components/LoadMoreButton';
import { SelectField } from '../../components/SelectField';
import { SubmitButton } from '../../components/SubmitButton';
import { zodFieldErrors, type FieldErrors } from '../auth/form-errors';
import { createTask, invalidateTasks, tasksQuery } from './api';
import {
  readTaskFilters,
  SORT_LABELS,
  SORT_OPTIONS,
  withFilterChanges,
  type TaskFilters,
} from './filters';
import { formatDueDate, PRIORITY_LABELS, PriorityText, STATUS_LABELS, StatusBadge } from './labels';
import { useProjectMembers } from './use-project-members';

const priorityOptions = PRIORITY_LABELS.map((label, value) => ({ value: String(value), label }));

function assigneeOptions(members: { userId: string; displayName: string }[]) {
  return members.map((m) => ({ value: m.userId, label: m.displayName }));
}

function FilterBar({ projectId, filters }: { projectId: string; filters: TaskFilters | null }) {
  const [params, setParams] = useSearchParams();
  const members = useProjectMembers(projectId);
  const [q, setQ] = useState(params.get('q') ?? '');
  const statuses = new Set((params.get('status') ?? '').split(',').filter(Boolean));

  const apply = (changes: TaskFilters) => {
    setParams(withFilterChanges(params, changes), { replace: true });
  };

  function toggleStatus(status: TaskStatus, on: boolean) {
    const next = TASK_STATUSES.filter((s) => (s === status ? on : statuses.has(s)));
    apply({ status: next.join(',') });
  }

  function onSearch(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    apply({ q: q.trim() });
  }

  const hasFilters = filters !== null && Object.keys(filters).some((k) => k !== 'sort');

  return (
    <div className="space-y-3 rounded-lg border border-slate-200 bg-white p-3">
      <form role="search" onSubmit={onSearch} className="flex flex-wrap items-end gap-2">
        <div className="min-w-48 flex-1">
          <FormField label="Search tasks" type="search" maxLength={200} value={q} onChange={setQ} />
        </div>
        <button
          type="submit"
          className="rounded-md bg-slate-900 px-3 py-2 text-sm font-medium text-white hover:bg-slate-700"
        >
          Search
        </button>
      </form>
      <fieldset className="flex flex-wrap gap-3">
        <legend className="mb-1 text-sm font-medium text-slate-800">Status</legend>
        {TASK_STATUSES.map((status) => (
          <label key={status} className="flex items-center gap-1 text-sm">
            <input
              type="checkbox"
              checked={statuses.has(status)}
              onChange={(event) => {
                toggleStatus(status, event.target.checked);
              }}
            />
            {STATUS_LABELS[status]}
          </label>
        ))}
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-3">
        <SelectField
          label="Assignee"
          value={params.get('assigneeId') ?? ''}
          onChange={(value) => {
            apply({ assigneeId: value });
          }}
          options={[
            { value: '', label: 'Anyone' },
            { value: 'none', label: 'Unassigned' },
            ...assigneeOptions(members),
          ]}
        />
        <SelectField
          label="Priority"
          value={params.get('priority') ?? ''}
          onChange={(value) => {
            apply({ priority: value });
          }}
          options={[{ value: '', label: 'Any' }, ...priorityOptions]}
        />
        <SelectField
          label="Sort"
          value={params.get('sort') ?? '-createdAt'}
          onChange={(value) => {
            apply({ sort: value === '-createdAt' ? '' : value });
          }}
          options={SORT_OPTIONS.map((sort) => ({ value: sort, label: SORT_LABELS[sort] }))}
        />
        <FormField
          label="Due from"
          type="date"
          value={params.get('dueFrom') ?? ''}
          onChange={(value) => {
            apply({ dueFrom: value });
          }}
        />
        <FormField
          label="Due to"
          type="date"
          value={params.get('dueTo') ?? ''}
          onChange={(value) => {
            apply({ dueTo: value });
          }}
        />
        {hasFilters ? (
          <div className="flex items-end">
            <button
              type="button"
              onClick={() => {
                setQ('');
                const next = new URLSearchParams(params);
                for (const key of ['status', 'assigneeId', 'priority', 'dueFrom', 'dueTo', 'q']) {
                  next.delete(key);
                }
                setParams(next, { replace: true });
              }}
              className="rounded-md border border-slate-300 px-3 py-2 text-sm font-medium hover:bg-slate-100"
            >
              Clear filters
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function TaskMeta({ task }: { task: TaskSummary }) {
  return (
    <span className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
      <PriorityText priority={task.priority} />
      <span>{task.assignee ? task.assignee.displayName : 'Unassigned'}</span>
      {task.dueDate ? <span>Due {formatDueDate(task.dueDate)}</span> : null}
    </span>
  );
}

function TaskListView({ tasks }: { tasks: TaskSummary[] }) {
  return (
    <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
      {tasks.map((task) => (
        <li key={task.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
          <div className="min-w-0 space-y-1">
            <Link
              to={`/tasks/${task.id}`}
              className="block truncate font-medium underline-offset-2 hover:underline"
            >
              {task.title}
            </Link>
            <TaskMeta task={task} />
          </div>
          <StatusBadge status={task.status} />
        </li>
      ))}
    </ul>
  );
}

/** Board: the loaded tasks grouped by status (same filters and pages as the list). */
function TaskBoardView({ tasks }: { tasks: TaskSummary[] }) {
  return (
    <div className="grid gap-3 md:grid-cols-4">
      {TASK_STATUSES.map((status) => {
        const column = tasks.filter((task) => task.status === status);
        return (
          <section
            key={status}
            aria-label={STATUS_LABELS[status]}
            className="space-y-2 rounded-lg bg-slate-100 p-2"
          >
            <h3 className="px-1 text-sm font-semibold">
              {STATUS_LABELS[status]} <span className="text-slate-500">({column.length})</span>
            </h3>
            <ul className="space-y-2">
              {column.map((task) => (
                <li key={task.id} className="space-y-1 rounded-md bg-white p-2 shadow-sm">
                  <Link
                    to={`/tasks/${task.id}`}
                    className="block font-medium break-words underline-offset-2 hover:underline"
                  >
                    {task.title}
                  </Link>
                  <TaskMeta task={task} />
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

type CreateField = 'title' | 'dueDate';

function CreateTaskForm({ projectId }: { projectId: string }) {
  const queryClient = useQueryClient();
  const members = useProjectMembers(projectId);
  const [title, setTitle] = useState('');
  const [priority, setPriority] = useState('1');
  const [assigneeId, setAssigneeId] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors<CreateField>>({});

  const create = useMutation({
    mutationFn: (body: Parameters<typeof createTask>[1]) => createTask(projectId, body),
    onSuccess: async () => {
      setTitle('');
      setDueDate('');
      await invalidateTasks(queryClient);
    },
  });

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = createTaskBodySchema.safeParse({
      title,
      priority: Number(priority),
      assigneeId: assigneeId || null,
      dueDate: dueDate || null,
    });
    if (!parsed.success) {
      setFieldErrors(zodFieldErrors<CreateField>(parsed.error));
      return;
    }
    setFieldErrors({});
    create.mutate(parsed.data);
  }

  return (
    <form
      noValidate
      onSubmit={onSubmit}
      aria-labelledby="new-task"
      className="space-y-3 rounded-lg border border-slate-200 p-3"
    >
      <h3 id="new-task" className="font-medium">
        New task
      </h3>
      {create.isSuccess ? (
        <Alert tone="success">
          <p>Task created.</p>
        </Alert>
      ) : null}
      {create.error ? <ErrorAlert error={create.error} /> : null}
      <FormField
        label="Title"
        required
        maxLength={200}
        value={title}
        onChange={setTitle}
        error={fieldErrors.title}
      />
      <div className="grid gap-3 sm:grid-cols-3">
        <SelectField
          label="Priority"
          value={priority}
          onChange={setPriority}
          options={priorityOptions}
        />
        <SelectField
          label="Assignee"
          value={assigneeId}
          onChange={setAssigneeId}
          options={[{ value: '', label: 'Unassigned' }, ...assigneeOptions(members)]}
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
        <SubmitButton pending={create.isPending} pendingLabel="Creating…">
          Create task
        </SubmitButton>
      </div>
    </form>
  );
}

function TaskResults({ projectId, filters }: { projectId: string; filters: TaskFilters }) {
  const [params] = useSearchParams();
  const tasks = useInfiniteQuery(tasksQuery(projectId, filters));
  const view = params.get('view') === 'board' ? 'board' : 'list';

  if (tasks.isPending) {
    return <div aria-busy="true" className="h-24 animate-pulse rounded-lg bg-slate-200" />;
  }
  if (tasks.isError) return <ErrorAlert error={tasks.error} />;

  const items = tasks.data.pages.flatMap((page) => page.data);
  if (items.length === 0) {
    const filtered = Object.keys(filters).some((key) => key !== 'sort');
    return (
      <Alert tone="info">
        <p>{filtered ? 'No tasks match these filters.' : 'No tasks yet.'}</p>
      </Alert>
    );
  }

  return (
    <div className="space-y-3">
      {view === 'board' ? <TaskBoardView tasks={items} /> : <TaskListView tasks={items} />}
      <LoadMoreButton
        hasNextPage={tasks.hasNextPage}
        isFetchingNextPage={tasks.isFetchingNextPage}
        onClick={() => {
          void tasks.fetchNextPage();
        }}
      />
    </div>
  );
}

const viewClass = (active: boolean) =>
  `rounded-md px-3 py-1.5 text-sm font-medium ${
    active ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-200'
  }`;

export function TasksSection({ project }: { project: Project }) {
  const [params, setParams] = useSearchParams();
  const { filters, error } = readTaskFilters(params);
  const view = params.get('view') === 'board' ? 'board' : 'list';
  const canCreate = project.status === 'active' && project.role !== 'viewer';

  const setView = (next: 'list' | 'board') => {
    setParams(withFilterChanges(params, { view: next === 'board' ? 'board' : '' }), {
      replace: true,
    });
  };

  return (
    <section aria-labelledby="tasks" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="tasks" className="text-lg font-semibold">
          Tasks
        </h2>
        <div role="group" aria-label="View" className="flex gap-1">
          <button
            type="button"
            aria-pressed={view === 'list'}
            onClick={() => {
              setView('list');
            }}
            className={viewClass(view === 'list')}
          >
            List
          </button>
          <button
            type="button"
            aria-pressed={view === 'board'}
            onClick={() => {
              setView('board');
            }}
            className={viewClass(view === 'board')}
          >
            Board
          </button>
        </div>
      </div>
      <FilterBar projectId={project.id} filters={filters} />
      {error !== null ? (
        <Alert tone="error">
          <p>{error}</p>
        </Alert>
      ) : (
        <TaskResults projectId={project.id} filters={filters} />
      )}
      {canCreate ? <CreateTaskForm projectId={project.id} /> : null}
    </section>
  );
}
