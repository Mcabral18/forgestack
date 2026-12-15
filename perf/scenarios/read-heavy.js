// read-heavy: 90 % reads (task lists, projects, dashboard, notifications), 10 % writes.
import {
  arrivalOptions,
  get,
  newTask,
  pick,
  randomSession,
  send,
  SORTS,
  taskListPath,
  updateTaskStatus,
  weighted,
} from '../lib/common.js';

export const options = arrivalOptions(100, [
  'tasks.list',
  'projects.list',
  'projects.get',
  'tasks.get',
  'dashboard',
  'notifications.unread',
  'notifications.list',
  'auth.session',
  'tasks.create',
  'tasks.update',
]);

export default function () {
  const s = randomSession();
  weighted([
    [
      25,
      () => {
        const extra = pick(['', '', '&status=todo,in_progress', `&sort=${pick(SORTS)}`]);
        get(s, taskListPath(pick(s.projects), extra), 'tasks.list');
      },
    ],
    [15, () => get(s, '/projects?status=active&limit=20', 'projects.list')],
    [10, () => get(s, `/projects/${pick(s.projects)}`, 'projects.get')],
    [10, () => get(s, `/tasks/${pick(s.tasks)}`, 'tasks.get')],
    [10, () => get(s, '/dashboard', 'dashboard')],
    [12, () => get(s, '/notifications/unread-count', 'notifications.unread')],
    [4, () => get(s, '/notifications?limit=10', 'notifications.list')],
    [4, () => get(s, '/auth/session', 'auth.session')],
    [
      5,
      () => {
        if (s.writableProjects.length > 0) {
          send(s, 'POST', `/projects/${pick(s.writableProjects)}/tasks`, newTask(), 'tasks.create');
        }
      },
    ],
    [5, () => updateTaskStatus(s)],
  ]);
}
