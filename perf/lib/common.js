// Shared k6 helpers (docs/PERFORMANCE.md → Benchmark methodology).
//
// Environment:
//   BASE_URL     API origin (default http://127.0.0.1:3001)
//   APP_ORIGIN   the SPA origin the API expects on writes (CSRF origin check)
//   SESSIONS     sessions file written by `perf:seed` (default ../.data/sessions.json)
//   COOKIE_NAME  session cookie (default __Host-fs_sid, the production name)
//   RATE         requests started per second (open model)
//   WARMUP       warm-up duration, excluded from the results (default 1m)
//   DURATION     steady-state duration (default 5m)
import { check } from 'k6';
import { SharedArray } from 'k6/data';
import http from 'k6/http';

export const BASE_URL = __ENV.BASE_URL || 'http://127.0.0.1:3001';
const API = `${BASE_URL}/api/v1`;
const APP_ORIGIN = __ENV.APP_ORIGIN || 'http://localhost:5173';
const COOKIE_NAME = __ENV.COOKIE_NAME || '__Host-fs_sid';

const data = JSON.parse(open(__ENV.SESSIONS || '../.data/sessions.json'));
export const sessions = new SharedArray('sessions', () => data.sessions);
export const hotProjects = new SharedArray('hot', () => data.hotProjects);

export const WORDS = [
  'api',
  'billing',
  'search',
  'login',
  'export',
  'report',
  'invoice',
  'mobile',
  'cache',
  'deploy',
  'backup',
  'onboarding',
  'pricing',
  'email',
  'queue',
  'dashboard',
  'webhook',
  'audit',
  'payment',
  'profile',
  'upload',
  'import',
  'sync',
  'alert',
  'metrics',
  'migration',
];
export const SORTS = ['-createdAt', 'createdAt', 'dueDate', '-dueDate', 'priority', '-priority'];

export function pick(list) {
  return list[Math.floor(Math.random() * list.length)];
}

/** Open-model options: a warm-up phase, then the measured steady phase. */
export function arrivalOptions(defaultRate, endpointNames) {
  const rate = Number(__ENV.RATE || defaultRate);
  const warmup = __ENV.WARMUP || '1m';
  const duration = __ENV.DURATION || '5m';
  const base = {
    executor: 'constant-arrival-rate',
    rate,
    timeUnit: '1s',
    preAllocatedVUs: Math.max(20, rate),
    maxVUs: Math.max(200, rate * 5),
    exec: 'default',
  };
  const thresholds = {
    // Real gates: correctness under load (a fast wrong answer is a failure).
    'http_req_failed{phase:steady}': ['rate<0.01'],
    'checks{phase:steady}': ['rate>0.99'],
    // Always true: they only make k6 report these sub-metrics in the summary.
    'dropped_iterations{phase:steady}': ['count>=0'],
    'http_reqs{phase:steady}': ['count>=0'],
    'http_req_duration{phase:steady}': ['max>=0'],
  };
  for (const name of endpointNames) {
    thresholds[`http_req_duration{phase:steady,name:${name}}`] = ['max>=0'];
  }
  return {
    scenarios: {
      warmup: { ...base, duration: warmup, tags: { phase: 'warmup' } },
      steady: { ...base, startTime: warmup, duration, tags: { phase: 'steady' } },
    },
    thresholds,
    summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
  };
}

/** Each seeded user looks like its own client behind the trusted proxy (TRUST_PROXY=127.0.0.1). */
function clientIp(index) {
  return `10.${String((index >> 8) & 255)}.${String(index & 255)}.7`;
}

export function randomSession() {
  const index = Math.floor(Math.random() * sessions.length);
  return { index, ...sessions[index] };
}

function headers(session, write) {
  const h = {
    Cookie: `${COOKIE_NAME}=${session.token}`,
    'X-Forwarded-For': clientIp(session.index),
    Accept: 'application/json',
  };
  if (write) {
    h['Content-Type'] = 'application/json';
    h['X-CSRF-Token'] = session.csrfToken;
    h.Origin = APP_ORIGIN;
  }
  return h;
}

const OK = { 200: true, 201: true, 204: true };

/** GET with a `name` tag (per-endpoint stats) and a status + envelope check. */
export function get(session, path, name) {
  const res = http.get(`${API}${path}`, { headers: headers(session, false), tags: { name } });
  check(res, {
    [`${name}: 200`]: (r) => r.status === 200,
    [`${name}: envelope`]: (r) => r.status !== 200 || r.json('success') === true,
  });
  return res;
}

/** Write with CSRF; `expected` lists extra statuses that are a correct outcome (e.g. 409). */
export function send(session, method, path, body, name, expected = []) {
  const res = http.request(
    method,
    `${API}${path}`,
    body === undefined ? null : JSON.stringify(body),
    {
      headers: headers(session, true),
      tags: { name },
      responseCallback: http.expectedStatuses(200, 201, 204, ...expected),
    },
  );
  check(res, { [`${name}: ok`]: (r) => OK[r.status] === true || expected.includes(r.status) });
  return res;
}

export function taskListPath(projectId, extra = '') {
  return `/projects/${projectId}/tasks?limit=25${extra}`;
}

/** A small, valid task body. */
export function newTask() {
  return {
    title: `k6 ${pick(WORDS)} ${pick(WORDS)} ${String(Date.now() % 100000)}`,
    priority: Math.floor(Math.random() * 4),
  };
}

/** Reads a task, then changes its status with the version just read (409 = someone was faster). */
export function updateTaskStatus(session) {
  const taskId = pick(session.tasks);
  if (!taskId) return;
  const res = get(session, `/tasks/${taskId}`, 'tasks.get');
  if (res.status !== 200) return;
  const task = res.json('data');
  const status = pick(['todo', 'in_progress', 'done'].filter((s) => s !== task.status));
  send(
    session,
    'PATCH',
    `/tasks/${taskId}`,
    { status, version: task.version },
    'tasks.update',
    [409],
  );
}

/** Weighted choice: [[weight, fn], ...]. */
export function weighted(table) {
  const total = table.reduce((sum, [w]) => sum + w, 0);
  let r = Math.random() * total;
  for (const [w, fn] of table) {
    r -= w;
    if (r < 0) return fn();
  }
  return table[table.length - 1][1]();
}
