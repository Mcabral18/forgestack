import { dashboardResponseSchema, TASK_STATUSES, type DashboardTask } from '@forgestack/shared';
import { queryOptions, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { Alert, ErrorAlert } from '../../components/Alert';
import { apiRequest } from '../../lib/api-client';
import { queryKeys } from '../../lib/query-keys';
import { RoleBadge } from '../projects/RoleBadge';
import { formatDueDate, PriorityText, STATUS_LABELS, StatusBadge } from '../tasks/labels';

export const dashboardQuery = () =>
  queryOptions({
    queryKey: queryKeys.dashboard(),
    queryFn: async ({ signal }) =>
      (await apiRequest('/dashboard', dashboardResponseSchema, { signal })).data,
  });

function total(count: number, capped: boolean): string {
  return capped ? `${String(count)}+` : String(count);
}

function TaskTable({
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
    <section aria-labelledby={id} className="space-y-3">
      <h2 id={id} className="text-lg font-semibold">
        {title} <span className="text-slate-500">({total(count, capped)})</span>
      </h2>
      {items.length === 0 ? (
        <Alert tone="info">
          <p>{empty}</p>
        </Alert>
      ) : (
        <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
          {items.map((task) => (
            <li key={task.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
              <div className="min-w-0 space-y-1">
                <Link
                  to={`/tasks/${task.id}`}
                  className="block truncate font-medium underline-offset-2 hover:underline"
                >
                  {task.title}
                </Link>
                <span className="flex flex-wrap gap-2 text-xs text-slate-600">
                  <span>{task.projectName}</span>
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
        <p className="text-xs text-slate-500">
          Showing the {items.length} due soonest. Open a project to see the rest.
        </p>
      ) : null}
    </section>
  );
}

export function DashboardPage() {
  const dashboard = useQuery(dashboardQuery());

  if (dashboard.isPending) {
    return <div aria-busy="true" className="h-60 animate-pulse rounded-lg bg-slate-200" />;
  }
  if (dashboard.isError) return <ErrorAlert error={dashboard.error} />;

  const { projects, myOpenTasks, overdue } = dashboard.data;
  return (
    <div className="space-y-10">
      <h1 className="text-2xl font-semibold tracking-tight">Dashboard</h1>

      <TaskTable
        id="overdue"
        title="Overdue"
        items={overdue.items}
        count={overdue.total}
        capped={overdue.capped}
        empty="Nothing overdue."
      />
      <TaskTable
        id="my-open-tasks"
        title="My open tasks"
        items={myOpenTasks.items}
        count={myOpenTasks.total}
        capped={myOpenTasks.capped}
        empty="No open tasks assigned to you."
      />

      <section aria-labelledby="project-counts" className="space-y-3">
        <h2 id="project-counts" className="text-lg font-semibold">
          Projects
        </h2>
        {projects.length === 0 ? (
          <Alert tone="info">
            <p>
              You have no active projects.{' '}
              <Link to="/projects" className="underline">
                Create one
              </Link>{' '}
              to get started.
            </p>
          </Alert>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th scope="col" className="p-2 font-medium">
                    Project
                  </th>
                  {TASK_STATUSES.map((status) => (
                    <th key={status} scope="col" className="p-2 text-right font-medium">
                      {STATUS_LABELS[status]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {projects.map((project) => (
                  <tr key={project.id}>
                    <th scope="row" className="p-2 font-medium">
                      <span className="flex items-center gap-2">
                        <Link
                          to={`/projects/${project.id}`}
                          className="underline-offset-2 hover:underline"
                        >
                          {project.name}
                        </Link>
                        <RoleBadge role={project.role} />
                      </span>
                    </th>
                    {TASK_STATUSES.map((status) => (
                      <td key={status} className="p-2 text-right tabular-nums">
                        {project.tasksByStatus[status]}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
