import {
  DASHBOARD_PROJECT_LIMIT,
  dashboardResponseSchema,
  TASK_STATUSES,
  type Dashboard,
  type DashboardTask,
  type SessionUser,
  type TaskStatus,
} from '@forgestack/shared';
import { queryOptions, useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlarmClock, Bell, CircleCheckBig, FolderKanban, ListTodo, Plus } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { ErrorAlert } from '../../components/Alert';
import { Card, CardHeader } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import { PageHeader } from '../../components/ui/PageHeader';
import { Skeleton } from '../../components/ui/Skeleton';
import { buttonClass } from '../../components/ui/styles';
import { apiRequest } from '../../lib/api-client';
import { cn } from '../../lib/cn';
import { queryKeys } from '../../lib/query-keys';
import { describeNotification, linkOf } from '../notifications/NotificationsMenu';
import { notificationsQuery } from '../notifications/api';
import { RoleBadge } from '../projects/RoleBadge';
import { formatDueDate, PriorityText, STATUS_LABELS, StatusBadge } from '../tasks/labels';

export const dashboardQuery = () =>
  queryOptions({
    queryKey: queryKeys.dashboard(),
    queryFn: async ({ signal }) =>
      (await apiRequest('/dashboard', dashboardResponseSchema, { signal })).data,
  });

/** Categorical slots for the four statuses (validated palette, docs/DESIGN.md → Charts). */
const STATUS_SWATCH: Record<TaskStatus, string> = {
  todo: 'bg-chart-1',
  in_progress: 'bg-chart-2',
  done: 'bg-chart-3',
  cancelled: 'bg-chart-4',
};

const RECENT_ACTIVITY = 5;

function total(count: number, capped: boolean): string {
  return capped ? `${String(count)}+` : String(count);
}

/** "Mon, 14 December" for the `YYYY-MM-DD` the server measured "overdue" against. */
function longDay(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(year ?? 1970, (month ?? 1) - 1, day ?? 1).toLocaleDateString(undefined, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
}

/** Share of the non-cancelled tasks that are done, or null when there are none. */
function progress(counts: Record<TaskStatus, number>): number | null {
  const relevant = counts.todo + counts.in_progress + counts.done;
  return relevant === 0 ? null : Math.round((counts.done / relevant) * 100);
}

function StatTile({
  label,
  value,
  note,
  icon,
  tone = 'neutral',
}: {
  label: string;
  value: string;
  note?: string | undefined;
  icon: ReactNode;
  tone?: 'neutral' | 'danger';
}) {
  return (
    <Card className="p-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[13px] font-medium text-fg-muted">{label}</p>
        <span
          aria-hidden="true"
          className={cn(
            'grid size-7 place-items-center rounded-md',
            tone === 'danger' ? 'bg-danger-soft text-danger' : 'bg-surface-2 text-fg-muted',
          )}
        >
          {icon}
        </span>
      </div>
      <p className="mt-2 text-2xl font-semibold tracking-tight text-fg tabular-nums">{value}</p>
      {note ? <p className="mt-1 text-xs text-fg-subtle">{note}</p> : null}
    </Card>
  );
}

function Stats({ data }: { data: Dashboard }) {
  const done = data.projects.reduce((sum, p) => sum + p.tasksByStatus.done, 0);
  const atLimit = data.projects.length >= DASHBOARD_PROJECT_LIMIT;
  return (
    <section aria-label="Summary" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <StatTile
        label="Open tasks for me"
        value={total(data.myOpenTasks.total, data.myOpenTasks.capped)}
        note="To do or in progress"
        icon={<ListTodo className="size-4" />}
      />
      <StatTile
        label="Overdue"
        value={total(data.overdue.total, data.overdue.capped)}
        note={`Due before ${formatDueDate(data.today)}`}
        icon={<AlarmClock className="size-4" />}
        tone={data.overdue.total > 0 ? 'danger' : 'neutral'}
      />
      <StatTile
        label="Active projects"
        value={atLimit ? `${String(DASHBOARD_PROJECT_LIMIT)}+` : String(data.projects.length)}
        note={atLimit ? `Showing the ${String(DASHBOARD_PROJECT_LIMIT)} most recent` : undefined}
        icon={<FolderKanban className="size-4" />}
      />
      <StatTile
        label="Tasks done"
        value={String(done)}
        note="Across these projects"
        icon={<CircleCheckBig className="size-4" />}
      />
    </section>
  );
}

function TaskList({
  id,
  title,
  items,
  count,
  capped,
  empty,
}: {
  id: string;
  title: string;
  items: DashboardTask[];
  count: number;
  capped: boolean;
  empty: string;
}) {
  return (
    <Card as="section" aria-labelledby={id} className="flex flex-col">
      <CardHeader
        id={id}
        title={
          <>
            {title}{' '}
            <span className="font-normal text-fg-subtle tabular-nums">
              ({total(count, capped)})
            </span>
          </>
        }
      />
      {items.length === 0 ? (
        <p className="px-4 py-8 text-center text-[13px] text-fg-muted">{empty}</p>
      ) : (
        <ul className="divide-y divide-line">
          {items.map((task) => (
            <li
              key={task.id}
              className="group relative flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-surface-hover"
            >
              <div className="min-w-0 space-y-0.5">
                <Link
                  to={`/tasks/${task.id}`}
                  className="block truncate text-[13px] font-medium text-fg after:absolute after:inset-0"
                >
                  {task.title}
                </Link>
                <span className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-fg-muted">
                  <span className="truncate">{task.projectName}</span>
                  <PriorityText priority={task.priority} />
                  {task.dueDate ? <span>Due {formatDueDate(task.dueDate)}</span> : null}
                </span>
              </div>
              <StatusBadge status={task.status} />
            </li>
          ))}
        </ul>
      )}
      {count > items.length ? (
        <p className="mt-auto border-t border-line px-4 py-2 text-xs text-fg-subtle">
          Showing the {items.length} due soonest. Open a project to see the rest.
        </p>
      ) : null}
    </Card>
  );
}

/** One thin stacked bar per project; the exact counts are in the same row of the table. */
function StatusBar({ counts }: { counts: Record<TaskStatus, number> }) {
  const sum = TASK_STATUSES.reduce((acc, status) => acc + counts[status], 0);
  if (sum === 0) return <div aria-hidden="true" className="h-2 w-full rounded-full bg-surface-2" />;
  return (
    <div aria-hidden="true" className="flex h-2 w-full gap-0.5">
      {TASK_STATUSES.filter((status) => counts[status] > 0).map((status) => (
        <span
          key={status}
          title={`${STATUS_LABELS[status]}: ${String(counts[status])}`}
          className={cn(
            'h-full min-w-1 first:rounded-l-full last:rounded-r-full',
            STATUS_SWATCH[status],
          )}
          style={{ flexGrow: counts[status], flexBasis: 0 }}
        />
      ))}
    </div>
  );
}

function ProjectsOverview({ projects }: { projects: Dashboard['projects'] }) {
  return (
    <Card as="section" aria-labelledby="project-counts">
      <CardHeader
        id="project-counts"
        title="Projects"
        description="Tasks by status in each active project."
        actions={
          <Link to="/projects" className={buttonClass('ghost', 'sm')}>
            All projects
          </Link>
        }
      />
      {projects.length === 0 ? (
        <div className="p-4">
          <EmptyState
            icon={<FolderKanban className="size-5" />}
            title="No active projects"
            description={
              <>
                You have no active projects.{' '}
                <Link to="/projects?new=1" className="font-medium text-accent-text hover:underline">
                  Create one
                </Link>{' '}
                to get started.
              </>
            }
          />
        </div>
      ) : (
        <>
          <ul
            aria-label="Legend"
            className="flex flex-wrap gap-x-4 gap-y-1 px-4 pt-3 text-xs text-fg-muted"
          >
            {TASK_STATUSES.map((status) => (
              <li key={status} className="flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className={cn('size-2 rounded-full', STATUS_SWATCH[status])}
                />
                {STATUS_LABELS[status]}
              </li>
            ))}
          </ul>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead className="text-xs text-fg-muted">
                <tr className="border-b border-line">
                  <th scope="col" className="px-4 py-2 font-medium">
                    Project
                  </th>
                  {TASK_STATUSES.map((status) => (
                    <th
                      key={status}
                      scope="col"
                      className="px-3 py-2 text-right font-medium whitespace-nowrap"
                    >
                      {STATUS_LABELS[status]}
                    </th>
                  ))}
                  <th scope="col" className="px-4 py-2 text-right font-medium">
                    Done
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {projects.map((project) => {
                  const pct = progress(project.tasksByStatus);
                  return (
                    <tr key={project.id} className="hover:bg-surface-hover">
                      <th scope="row" className="w-1/2 min-w-56 px-4 py-3 font-normal">
                        <span className="mb-2 flex items-center gap-2">
                          <Link
                            to={`/projects/${project.id}`}
                            className="truncate font-medium text-fg hover:underline"
                          >
                            {project.name}
                          </Link>
                          <RoleBadge role={project.role} />
                        </span>
                        <StatusBar counts={project.tasksByStatus} />
                      </th>
                      {TASK_STATUSES.map((status) => (
                        <td
                          key={status}
                          className="px-3 py-3 text-right text-fg-muted tabular-nums"
                        >
                          {project.tasksByStatus[status]}
                        </td>
                      ))}
                      <td className="px-4 py-3 text-right font-medium text-fg tabular-nums">
                        {pct === null ? '–' : `${String(pct)}%`}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Card>
  );
}

function RecentActivity() {
  const feed = useInfiniteQuery(notificationsQuery());
  const items = (feed.data?.pages[0]?.data ?? []).slice(0, RECENT_ACTIVITY);
  return (
    <Card as="section" aria-labelledby="recent-activity">
      <CardHeader
        id="recent-activity"
        title="Recent activity"
        description="Your latest notifications."
      />
      {feed.isPending ? (
        <div className="space-y-2 p-4">
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-4 w-1/2" />
        </div>
      ) : feed.isError ? (
        <div className="p-4">
          <ErrorAlert error={feed.error} />
        </div>
      ) : items.length === 0 ? (
        <p className="px-4 py-8 text-center text-[13px] text-fg-muted">Nothing yet.</p>
      ) : (
        <ol className="space-y-0 px-4 py-2">
          {items.map((notification) => (
            <li key={notification.id} className="relative flex gap-3 py-2">
              <span
                aria-hidden="true"
                className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-surface-2 text-fg-muted ring-1 ring-line"
              >
                <Bell className="size-3" />
              </span>
              <div className="min-w-0 text-[13px]">
                <Link to={linkOf(notification)} className="break-words text-fg hover:underline">
                  {describeNotification(notification)}
                </Link>
                <p className="text-xs text-fg-subtle">
                  {new Date(notification.createdAt).toLocaleString()}
                </p>
              </div>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

function DashboardSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading dashboard" className="space-y-6">
      <Skeleton className="h-8 w-64" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-28" />
        ))}
      </div>
      <Skeleton className="h-64" />
    </div>
  );
}

export function DashboardPage() {
  const dashboard = useQuery(dashboardQuery());
  // The shell's loader has the session cached; read it without another request.
  const me = useQueryClient().getQueryData<SessionUser | null>(queryKeys.auth.session());

  if (dashboard.isPending) return <DashboardSkeleton />;
  if (dashboard.isError) return <ErrorAlert error={dashboard.error} />;

  const data = dashboard.data;
  return (
    <div className="space-y-6">
      <PageHeader
        title={me ? `Welcome back, ${me.displayName}` : 'Dashboard'}
        description={longDay(data.today)}
        actions={
          <Link to="/projects?new=1" className={buttonClass('primary', 'sm')}>
            <Plus aria-hidden="true" className="size-4" />
            New project
          </Link>
        }
      />
      <Stats data={data} />
      <div className="grid gap-6 lg:grid-cols-2">
        <TaskList
          id="overdue"
          title="Overdue"
          items={data.overdue.items}
          count={data.overdue.total}
          capped={data.overdue.capped}
          empty="Nothing overdue."
        />
        <TaskList
          id="my-open-tasks"
          title="My open tasks"
          items={data.myOpenTasks.items}
          count={data.myOpenTasks.total}
          capped={data.myOpenTasks.capped}
          empty="No open tasks assigned to you."
        />
      </div>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <ProjectsOverview projects={data.projects} />
        <RecentActivity />
      </div>
    </div>
  );
}
