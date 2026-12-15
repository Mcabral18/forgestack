// smoke: every scenario endpoint once per iteration at a low rate. Catches gross breakage.
import { check, sleep } from 'k6';
import {
  get,
  newTask,
  pick,
  randomSession,
  send,
  taskListPath,
  updateTaskStatus,
} from '../lib/common.js';

export const options = {
  vus: 2,
  duration: __ENV.DURATION || '30s',
  thresholds: { http_req_failed: ['rate<0.01'], checks: ['rate>0.99'] },
};

export default function () {
  const s = randomSession();
  const project = pick(s.projects);
  get(s, '/auth/session', 'auth.session');
  get(s, '/projects?status=active&limit=20', 'projects.list');
  get(s, `/projects/${project}`, 'projects.get');
  get(s, taskListPath(project), 'tasks.list');
  get(s, '/dashboard', 'dashboard');
  get(s, '/notifications/unread-count', 'notifications.unread');
  if (s.writableProjects.length > 0) {
    const res = send(
      s,
      'POST',
      `/projects/${pick(s.writableProjects)}/tasks`,
      newTask(),
      'tasks.create',
    );
    check(res, {
      'created task has an id': (r) => r.status !== 201 || typeof r.json('data.id') === 'string',
    });
  }
  updateTaskStatus(s);
  sleep(0.5); // stay well under the per-user write limit
}
