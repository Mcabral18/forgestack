// db-heavy: search and filtered lists on the projects with the most tasks (plan quality).
// Uses the owners' sessions of the hot projects the seed reported.
import {
  arrivalOptions,
  get,
  pick,
  SORTS,
  taskListPath,
  weighted,
  WORDS,
  sessions,
  hotProjects,
} from '../lib/common.js';

export const options = arrivalOptions(20, ['tasks.search', 'tasks.filter', 'tasks.sort']);

const owners = hotProjects.map((h) => {
  const index = sessions.findIndex((s) => s.userId === h.ownerId);
  return { index, projectId: h.projectId, ...sessions[index] };
});

export default function () {
  const o = pick(owners);
  weighted([
    [40, () => get(o, taskListPath(o.projectId, `&q=${pick(WORDS)}`), 'tasks.search')],
    [
      30,
      () =>
        get(
          o,
          taskListPath(
            o.projectId,
            `&status=todo,in_progress&priority=${String(Math.floor(Math.random() * 4))}`,
          ),
          'tasks.filter',
        ),
    ],
    [30, () => get(o, taskListPath(o.projectId, `&sort=${pick(SORTS)}`), 'tasks.sort')],
  ]);
}
