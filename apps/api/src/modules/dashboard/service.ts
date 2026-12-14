import {
  DASHBOARD_COUNT_CAP,
  DASHBOARD_PROJECT_LIMIT,
  DASHBOARD_TASK_LIMIT,
  TASK_STATUSES,
  type Dashboard,
  type TaskStatus,
} from '@forgestack/shared';
import type { Db } from '../../infrastructure/database/client.js';
import type { Clock } from '../../shared/clock.js';
import {
  countMyOpenTasks,
  countTasksByStatus,
  selectActiveProjects,
  selectMyOpenTasks,
} from './repository.js';

export type DashboardService = ReturnType<typeof createDashboardService>;

/**
 * The caller's dashboard: task counts by status for their recent active projects, their open
 * tasks and the overdue ones. A fixed number of bounded queries, uncached for now
 * (docs/PERFORMANCE.md: cache only after measuring).
 */
export function createDashboardService(deps: { db: Db; clock: Clock }) {
  const { db, clock } = deps;

  return {
    async get(userId: string): Promise<Dashboard> {
      /** "Overdue" means due before today, in UTC. */
      const today = clock().toISOString().slice(0, 10);
      const [projects, open, openTotal, overdue, overdueTotal] = await Promise.all([
        selectActiveProjects(db, userId, DASHBOARD_PROJECT_LIMIT),
        selectMyOpenTasks(db, { userId, limit: DASHBOARD_TASK_LIMIT }),
        countMyOpenTasks(db, { userId, cap: DASHBOARD_COUNT_CAP }),
        selectMyOpenTasks(db, { userId, before: today, limit: DASHBOARD_TASK_LIMIT }),
        countMyOpenTasks(db, { userId, before: today, cap: DASHBOARD_COUNT_CAP }),
      ]);
      const counts = await countTasksByStatus(
        db,
        projects.map((p) => p.id),
      );

      const emptyCounts = () =>
        Object.fromEntries(TASK_STATUSES.map((s) => [s, 0])) as Record<TaskStatus, number>;
      const byProject = new Map(projects.map((p) => [p.id, emptyCounts()]));
      for (const row of counts) {
        const entry = byProject.get(row.projectId);
        if (entry) entry[row.status] = row.n;
      }

      return {
        today,
        projects: projects.map((p) => ({
          id: p.id,
          name: p.name,
          role: p.role,
          tasksByStatus: byProject.get(p.id) ?? emptyCounts(),
        })),
        myOpenTasks: { items: open, total: openTotal, capped: openTotal >= DASHBOARD_COUNT_CAP },
        overdue: {
          items: overdue,
          total: overdueTotal,
          capped: overdueTotal >= DASHBOARD_COUNT_CAP,
        },
      };
    },
  };
}
