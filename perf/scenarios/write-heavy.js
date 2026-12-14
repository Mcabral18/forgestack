// write-heavy: 30 % reads, 70 % creates and updates (write path, index cost).
import {
  arrivalOptions,
  get,
  newTask,
  pick,
  randomSession,
  send,
  taskListPath,
  updateTaskStatus,
  weighted,
} from '../lib/common.js';

export const options = arrivalOptions(30, [
  'tasks.list',
  'tasks.get',
  'tasks.create',
  'tasks.update',
]);

export default function () {
  const s = randomSession();
  weighted([
    [20, () => get(s, taskListPath(pick(s.projects)), 'tasks.list')],
    [10, () => get(s, `/tasks/${pick(s.tasks)}`, 'tasks.get')],
    [
      35,
      () => {
        if (s.writableProjects.length > 0) {
          send(s, 'POST', `/projects/${pick(s.writableProjects)}/tasks`, newTask(), 'tasks.create');
        }
      },
    ],
    [35, () => updateTaskStatus(s)],
  ]);
}
