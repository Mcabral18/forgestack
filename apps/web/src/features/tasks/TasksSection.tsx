import {
  createTaskBodySchema,
  TASK_STATUSES,
  type Project,
  type TaskStatus,
  type TaskSummary,
} from '@forgestack/shared';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  CalendarDays,
  Columns3,
  GripVertical,
  List,
  ListTodo,
  MoveRight,
  Plus,
  Search,
  SearchX,
  X,
} from 'lucide-react';
import { useId, useState, type DragEvent, type SubmitEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Alert, ErrorAlert, errorMessage } from '../../components/Alert';
import { FormField } from '../../components/FormField';
import { LoadMoreButton } from '../../components/LoadMoreButton';
import { SelectField } from '../../components/SelectField';
import { Avatar } from '../../components/ui/Avatar';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { Dialog } from '../../components/ui/Dialog';
import { EmptyState } from '../../components/ui/EmptyState';
import { Menu } from '../../components/ui/Menu';
import { SkeletonRows } from '../../components/ui/Skeleton';
import { SegmentedControl } from '../../components/ui/Tabs';
import { buttonClass } from '../../components/ui/styles';
import { useToast } from '../../components/ui/Toast';
import { ApiError } from '../../lib/api-client';
import { cn } from '../../lib/cn';
import { zodFieldErrors, type FieldErrors } from '../auth/form-errors';
import { createTask, invalidateTasks, tasksQuery, updateTask } from './api';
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
const FILTER_KEYS = ['status', 'assigneeId', 'priority', 'dueFrom', 'dueTo', 'q'];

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
    <Card className="space-y-3 p-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <form role="search" onSubmit={onSearch} className="flex min-w-60 flex-1 items-center gap-2">
          <div className="relative flex-1">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-2.5 z-10 size-4 -translate-y-1/2 text-fg-subtle"
            />
            <FormField
              label="Search tasks"
              hideLabel
              type="search"
              placeholder="Search tasks…"
              maxLength={200}
              value={q}
              onChange={setQ}
              className="[&_input]:h-9 [&_input]:pl-8"
            />
          </div>
          <Button type="submit">Search</Button>
        </form>
        <fieldset className="flex flex-wrap items-center gap-1.5">
          <legend className="sr-only">Status</legend>
          {TASK_STATUSES.map((status) => (
            <label key={status} className="cursor-pointer">
              <input
                type="checkbox"
                className="peer sr-only"
                checked={statuses.has(status)}
                onChange={(event) => {
                  toggleStatus(status, event.target.checked);
                }}
              />
              <span className="inline-flex h-7 items-center rounded-full border border-line px-2.5 text-xs font-medium text-fg-muted transition-colors peer-checked:border-accent peer-checked:bg-accent-soft peer-checked:text-accent-text peer-focus-visible:ring-3 peer-focus-visible:ring-accent/30 hover:border-line-strong hover:text-fg">
                {STATUS_LABELS[status]}
              </span>
            </label>
          ))}
        </fieldset>
      </div>
      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-[repeat(5,minmax(0,1fr))_auto]">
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
            <Button
              variant="ghost"
              icon={<X aria-hidden="true" className="size-4" />}
              onClick={() => {
                setQ('');
                const next = new URLSearchParams(params);
                for (const key of FILTER_KEYS) next.delete(key);
                setParams(next, { replace: true });
              }}
            >
              Clear filters
            </Button>
          </div>
        ) : null}
      </div>
    </Card>
  );
}

function TaskMeta({ task }: { task: TaskSummary }) {
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-fg-muted">
      <PriorityText priority={task.priority} />
      {task.dueDate ? (
        <span className="inline-flex items-center gap-1">
          <CalendarDays aria-hidden="true" className="size-3.5" />
          Due {formatDueDate(task.dueDate)}
        </span>
      ) : null}
      <span className="inline-flex items-center gap-1.5">
        {task.assignee ? <Avatar name={task.assignee.displayName} size="sm" /> : null}
        {task.assignee ? task.assignee.displayName : 'Unassigned'}
      </span>
    </span>
  );
}

function TaskListView({ tasks }: { tasks: TaskSummary[] }) {
  return (
    <Card>
      <ul className="divide-y divide-line">
        {tasks.map((task) => (
          <li
            key={task.id}
            className="relative flex flex-wrap items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-surface-hover"
          >
            <div className="min-w-0 space-y-1">
              <Link
                to={`/tasks/${task.id}`}
                className="block truncate text-[13px] font-medium text-fg after:absolute after:inset-0"
              >
                {task.title}
              </Link>
              <TaskMeta task={task} />
            </div>
            <StatusBadge status={task.status} />
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Moving a card changes only its status, guarded by its version (409 on a stale card). */
function useMoveTask() {
  const queryClient = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: ({ task, status }: { task: TaskSummary; status: TaskStatus }) =>
      updateTask(task.id, { status, version: task.version }),
    onSuccess: (updated) => {
      toast.success(`Moved to ${STATUS_LABELS[updated.status]}.`);
    },
    onError: (error) => {
      toast.error(
        error instanceof ApiError && error.code === 'VERSION_CONFLICT'
          ? 'Someone else changed this task. The board was refreshed; try again.'
          : errorMessage(error),
      );
    },
    onSettled: () => invalidateTasks(queryClient),
  });
}

function BoardCard({
  task,
  canMove,
  onMove,
  onDragStart,
  onDragEnd,
  dragging,
}: {
  task: TaskSummary;
  canMove: boolean;
  onMove: (status: TaskStatus) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  dragging: boolean;
}) {
  return (
    <li
      draggable={canMove}
      onDragStart={(event) => {
        event.dataTransfer.setData('text/plain', task.id);
        event.dataTransfer.effectAllowed = 'move';
        onDragStart();
      }}
      onDragEnd={onDragEnd}
      className={cn(
        'group relative space-y-2 rounded-lg border border-line bg-surface p-3 shadow-xs transition-[box-shadow,border-color,opacity] hover:border-line-strong hover:shadow-sm',
        canMove && 'cursor-grab active:cursor-grabbing',
        dragging && 'opacity-50',
      )}
    >
      <div className="flex items-start gap-1.5">
        {canMove ? (
          <GripVertical
            aria-hidden="true"
            className="mt-0.5 -ml-1 size-4 shrink-0 text-fg-subtle opacity-0 transition-opacity group-hover:opacity-100"
          />
        ) : null}
        <Link
          to={`/tasks/${task.id}`}
          className="min-w-0 flex-1 text-[13px] font-medium break-words text-fg hover:underline"
        >
          {task.title}
        </Link>
        {canMove ? (
          <Menu
            label={`Move ${task.title}`}
            trigger={<MoveRight aria-hidden="true" className="size-4" />}
            triggerClassName={cn(
              buttonClass('ghost', 'sm'),
              '-mt-1 -mr-1 size-7 px-0 opacity-60 group-hover:opacity-100 focus-visible:opacity-100',
            )}
            items={TASK_STATUSES.filter((status) => status !== task.status).map((status) => ({
              label: `Move to ${STATUS_LABELS[status]}`,
              onSelect: () => {
                onMove(status);
              },
            }))}
          />
        ) : null}
      </div>
      <TaskMeta task={task} />
    </li>
  );
}

/**
 * Board: the loaded tasks grouped by status (same filters and pages as the list). Cards can
 * be dragged between columns, or moved with the per-card "Move" menu from the keyboard.
 */
function TaskBoardView({ tasks, canMove }: { tasks: TaskSummary[]; canMove: boolean }) {
  const move = useMoveTask();
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [over, setOver] = useState<TaskStatus | null>(null);

  function moveTo(task: TaskSummary, status: TaskStatus) {
    if (task.status !== status) move.mutate({ task, status });
  }

  function onDrop(event: DragEvent, status: TaskStatus) {
    event.preventDefault();
    setOver(null);
    setDraggingId(null);
    const task = tasks.find((t) => t.id === event.dataTransfer.getData('text/plain'));
    if (task) moveTo(task, status);
  }

  return (
    <div className="-mx-1 overflow-x-auto px-1 pb-2">
      <div className="grid min-w-[56rem] grid-cols-4 gap-3">
        {TASK_STATUSES.map((status) => {
          const column = tasks.filter((task) => task.status === status);
          return (
            <section
              key={status}
              aria-label={STATUS_LABELS[status]}
              onDragOver={(event) => {
                if (!canMove || draggingId === null) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = 'move';
                setOver(status);
              }}
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null))
                  setOver(null);
              }}
              onDrop={(event) => {
                onDrop(event, status);
              }}
              className={cn(
                'flex min-h-40 flex-col gap-2 rounded-xl border border-transparent bg-surface-2 p-2 transition-colors',
                over === status && 'border-dashed border-accent bg-accent-soft',
              )}
            >
              <h3 className="flex items-center justify-between px-1.5 pt-1 text-xs font-semibold text-fg-muted">
                <StatusBadge status={status} />
                <span className="tabular-nums">{column.length}</span>
              </h3>
              <ul className="flex flex-1 flex-col gap-2">
                {column.map((task) => (
                  <BoardCard
                    key={task.id}
                    task={task}
                    canMove={canMove && !move.isPending}
                    dragging={draggingId === task.id}
                    onDragStart={() => {
                      setDraggingId(task.id);
                    }}
                    onDragEnd={() => {
                      setDraggingId(null);
                      setOver(null);
                    }}
                    onMove={(next) => {
                      moveTo(task, next);
                    }}
                  />
                ))}
              </ul>
              {column.length === 0 ? (
                <p className="px-1.5 pb-2 text-xs text-fg-subtle">
                  {canMove ? 'Drop tasks here' : 'No tasks'}
                </p>
              ) : null}
            </section>
          );
        })}
      </div>
    </div>
  );
}

type CreateField = 'title' | 'dueDate';

function CreateTaskDialog({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const formId = useId();
  const members = useProjectMembers(projectId);
  const [title, setTitle] = useState('');
  const [priority, setPriority] = useState('1');
  const [assigneeId, setAssigneeId] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors<CreateField>>({});

  const create = useMutation({
    mutationFn: (body: Parameters<typeof createTask>[1]) => createTask(projectId, body),
    onSuccess: async () => {
      toast.success('Task created.');
      onClose();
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
    <Dialog
      open
      onClose={onClose}
      title="New task"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={formId} variant="primary" loading={create.isPending}>
            Create task
          </Button>
        </>
      }
    >
      <form id={formId} noValidate onSubmit={onSubmit} aria-label="New task" className="space-y-4">
        {create.error ? <ErrorAlert error={create.error} /> : null}
        <FormField
          label="Title"
          required
          maxLength={200}
          placeholder="What needs to be done?"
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
      </form>
    </Dialog>
  );
}

function TaskResults({
  projectId,
  filters,
  canMove,
  onCreate,
}: {
  projectId: string;
  filters: TaskFilters;
  canMove: boolean;
  onCreate: (() => void) | null;
}) {
  const [params] = useSearchParams();
  const tasks = useInfiniteQuery(tasksQuery(projectId, filters));
  const view = params.get('view') === 'board' ? 'board' : 'list';

  if (tasks.isPending) return <SkeletonRows rows={4} label="Loading tasks" />;
  if (tasks.isError) return <ErrorAlert error={tasks.error} />;

  const items = tasks.data.pages.flatMap((page) => page.data);
  if (items.length === 0) {
    const filtered = Object.keys(filters).some((key) => key !== 'sort');
    return filtered ? (
      <EmptyState
        icon={<SearchX className="size-5" />}
        title="No tasks match these filters."
        description="Try another search or clear the filters."
      />
    ) : (
      <EmptyState
        icon={<ListTodo className="size-5" />}
        title="No tasks yet."
        description={onCreate ? 'Create the first one to get going.' : undefined}
        action={
          onCreate ? (
            <Button
              variant="primary"
              size="sm"
              icon={<Plus className="size-4" />}
              onClick={onCreate}
            >
              New task
            </Button>
          ) : undefined
        }
      />
    );
  }

  return (
    <div className="space-y-3">
      {view === 'board' ? (
        <TaskBoardView tasks={items} canMove={canMove} />
      ) : (
        <TaskListView tasks={items} />
      )}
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

export function TasksSection({ project }: { project: Project }) {
  const [params, setParams] = useSearchParams();
  const { filters, error } = readTaskFilters(params);
  const view = params.get('view') === 'board' ? 'board' : 'list';
  const writable = project.status === 'active' && project.role !== 'viewer';
  const [creating, setCreating] = useState(false);
  const openCreate = writable
    ? () => {
        setCreating(true);
      }
    : null;

  return (
    <section aria-labelledby="tasks" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="tasks" className="text-sm font-semibold text-fg">
          Tasks
        </h2>
        <div className="flex items-center gap-2">
          <SegmentedControl
            label="View"
            value={view}
            onChange={(next) => {
              setParams(withFilterChanges(params, { view: next === 'board' ? 'board' : '' }), {
                replace: true,
              });
            }}
            options={[
              {
                value: 'list',
                label: 'List',
                icon: <List aria-hidden="true" className="size-3.5" />,
              },
              {
                value: 'board',
                label: 'Board',
                icon: <Columns3 aria-hidden="true" className="size-3.5" />,
              },
            ]}
          />
          {openCreate ? (
            <Button
              variant="primary"
              size="sm"
              icon={<Plus aria-hidden="true" className="size-4" />}
              onClick={openCreate}
            >
              New task
            </Button>
          ) : null}
        </div>
      </div>
      <FilterBar projectId={project.id} filters={filters} />
      {error !== null ? (
        <Alert tone="error">
          <p>{error}</p>
        </Alert>
      ) : (
        <TaskResults
          projectId={project.id}
          filters={filters}
          canMove={writable}
          onCreate={openCreate}
        />
      )}
      {creating ? (
        <CreateTaskDialog
          projectId={project.id}
          onClose={() => {
            setCreating(false);
          }}
        />
      ) : null}
    </section>
  );
}
