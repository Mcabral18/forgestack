/**
 * Deterministic performance dataset (docs/PERFORMANCE.md → Test datasets).
 *
 *   pnpm --filter @forgestack/api perf:seed -- --scale M --reset --sessions 300
 *
 * - Generated inside PostgreSQL with `generate_series`, so 1M tasks take minutes, not hours.
 * - Deterministic: ids are md5-derived UUIDs and every random choice is a hash of the row
 *   number, so the same scale always produces the same rows. Only the due dates move with the
 *   day the seed runs (they are spread around "today" so that "overdue" stays meaningful).
 * - Skewed: tasks go to projects with probability ∝ r³, so the first projects get tens of
 *   thousands of tasks (the bad-plan detector the methodology asks for).
 * - Load-test sessions are inserted directly (token hashes only, as the app stores them) and
 *   their raw tokens are written to a git-ignored JSON file for k6. Nobody can sign in with a
 *   seeded password: it is a random one, hashed and thrown away.
 *
 * Safety: runs only against a database on this machine (loopback host), and wipes the `app`
 * schema only with --reset. It connects with MIGRATOR_DATABASE_URL (the tables' owner).
 */
import { hash } from 'argon2';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import pg from 'pg';

type Scale = { users: number; projects: number; membersPerProject: number; tasks: number };

const SCALES: Record<string, Scale> = {
  XS: { users: 600, projects: 100, membersPerProject: 5, tasks: 5_000 },
  S: { users: 1_000, projects: 500, membersPerProject: 5, tasks: 50_000 },
  M: { users: 10_000, projects: 5_000, membersPerProject: 8, tasks: 1_000_000 },
  L: { users: 100_000, projects: 50_000, membersPerProject: 10, tasks: 10_000_000 },
};

/** Member k of project p is user (p mod U + k·STRIDE) mod U: distinct while (M−1)·STRIDE < U. */
const MEMBER_STRIDE = 131;
/** Hot projects (most tasks) that always get a session of their owner, for db-heavy runs. */
const HOT_PROJECTS = 5;
/** Task ids kept per session, for task reads and updates. */
const TASKS_PER_SESSION = 20;

const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const CSRF_DERIVATION_LABEL = 'forgestack-csrf-v1'; // as in modules/auth/sessions.ts

const { values } = parseArgs({
  // pnpm may pass a literal "--" before the script arguments.
  args: process.argv.slice(2).filter((arg) => arg !== '--'),
  options: {
    scale: { type: 'string', default: 'S' },
    sessions: { type: 'string', default: '200' },
    out: { type: 'string', default: '../../perf/.data/sessions.json' },
    reset: { type: 'boolean', default: false },
  },
});

const scaleName = values.scale.toUpperCase();
const scale = SCALES[scaleName];
if (!scale) throw new Error(`Unknown scale "${values.scale}" (XS, S, M or L)`);
const sessionCount = Number(values.sessions);
if (!Number.isInteger(sessionCount) || sessionCount < 1 || sessionCount > 5_000) {
  throw new Error('--sessions must be an integer from 1 to 5000');
}
if ((scale.membersPerProject - 1) * MEMBER_STRIDE >= scale.users) {
  throw new Error('Scale is inconsistent: members per project would repeat users');
}

const url = process.env['MIGRATOR_DATABASE_URL'];
if (!url) throw new Error('MIGRATOR_DATABASE_URL is required');
if (!LOOPBACK.has(new URL(url).hostname)) {
  throw new Error('Refusing to seed a database that is not on this machine (loopback host only)');
}

const sha256 = (value: string) => createHash('sha256').update(value, 'utf8').digest();

/*
 * Deterministic SQL building blocks, inlined into each statement (the migrator role may not
 * create temporary functions). `kind` is a fixed label, `expr` a SQL expression of the row number.
 */
const md5Of = (kind: string, expr: string) => `md5('${kind}:' || (${expr}))`;
/** A valid version-4 UUID derived from md5(kind:i). */
const uuid = (kind: string, expr: string) =>
  `overlay(overlay(${md5Of(kind, expr)} placing '4' from 13) placing '8' from 17)::uuid`;
/** A number in [0, 1) derived from md5(kind:i). */
const rand = (kind: string, expr: string) =>
  `(('x' || lpad(substr(${md5Of(kind, expr)}, 1, 8), 16, '0'))::bit(64)::bigint / 4294967296.0)`;
const WORDS = [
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
  'refactor',
  'design',
  'docs',
  'release',
  'security',
  'tests',
  'pipeline',
  'storage',
  'network',
  'latency',
  'checkout',
  'catalog',
  'inventory',
  'shipping',
];
const word = (kind: string, expr: string) =>
  `(ARRAY[${WORDS.map((w) => `'${w}'`).join(',')}])[1 + floor(${rand(kind, expr)} * ${String(WORDS.length)})::int]`;

function step(label: string) {
  const started = performance.now();
  process.stdout.write(`${label}… `);
  return () => {
    process.stdout.write(`${((performance.now() - started) / 1000).toFixed(1)} s\n`);
  };
}

const client = new pg.Client({ connectionString: url, application_name: 'perf-seed' });
await client.connect();
try {
  await client.query('SET statement_timeout = 0');
  await client.query("SET maintenance_work_mem = '256MB'");

  const { rows: existing } = await client.query<{ n: string }>(
    'SELECT count(*)::text AS n FROM app.users',
  );
  if (Number(existing[0]?.n ?? 0) > 0 && !values.reset) {
    throw new Error('The database already has users. Re-run with --reset to wipe the app schema.');
  }

  let done = step('Wiping the app schema');
  const { rows: tables } = await client.query<{ t: string }>(
    "SELECT format('%I.%I', schemaname, tablename) AS t FROM pg_tables WHERE schemaname = 'app'",
  );
  if (tables.length > 0) {
    await client.query(`TRUNCATE ${tables.map((r) => r.t).join(', ')} RESTART IDENTITY CASCADE`);
  }
  done();

  // Nobody can sign in as a seeded user: the password is random and discarded.
  const passwordHash = await hash(randomBytes(24).toString('base64url'));
  const { users: U, projects: P, membersPerProject: M, tasks: T } = scale;
  const base = '2026-01-01T00:00:00Z';

  done = step(`Users (${String(U)})`);
  await client.query(
    `INSERT INTO app.users (id, email, password_hash, display_name, role, status,
       email_verified_at, created_at, updated_at)
     SELECT ${uuid('user', `i`)}, 'user' || i || '@perf.forgestack.test', $2,
       'Perf User ' || i, 'user', 'active', $3::timestamptz,
       $3::timestamptz + i * interval '1 second', $3::timestamptz + i * interval '1 second'
     FROM generate_series(0, $1::int - 1) i`,
    [U, passwordHash, base],
  );
  done();

  done = step(`Projects (${String(P)})`);
  await client.query(
    `INSERT INTO app.projects (id, name, description, status, version, created_at, updated_at)
     SELECT ${uuid('project', `p`)},
       'Project ' || p || ' ' || ${word('pn', `p`)},
       'Work on ' || ${word('pd', `p`)} || ' and ' || ${word('pd2', `p`)},
       CASE WHEN ${rand('ps', `p`)} < 0.05 THEN 'archived' ELSE 'active' END,
       1, $2::timestamptz + p * interval '1 minute', $2::timestamptz + p * interval '1 minute'
     FROM generate_series(0, $1::int - 1) p`,
    [P, base],
  );
  done();

  done = step(`Members (${String(P * M)})`);
  await client.query(
    `INSERT INTO app.project_members (project_id, user_id, role, created_at)
     SELECT ${uuid('project', `p`)}, ${uuid('user', `(p % $2 + k * $4) % $2`)},
       CASE WHEN k = 0 THEN 'owner' WHEN k = 1 THEN 'admin'
            WHEN k = $3 - 1 THEN 'viewer' ELSE 'member' END,
       $5::timestamptz + p * interval '1 minute'
     FROM generate_series(0, $1::int - 1) p, generate_series(0, $3::int - 1) k`,
    [P, U, M, MEMBER_STRIDE, base],
  );
  done();

  done = step(`Tasks (${String(T)}, skewed)`);
  await client.query(
    `INSERT INTO app.tasks (id, project_id, title, description, status, priority, assignee_id,
       created_by, due_date, version, created_at, updated_at)
     SELECT ${uuid('task', `t`)}, ${uuid('project', `p`)},
       'Task ' || t || ' ' || ${word('tw1', `t`)} || ' ' || ${word('tw2', `t`)},
       CASE WHEN ${rand('tdesc', `t`)} < 0.5 THEN ''
            ELSE 'Details about ' || ${word('tw3', `t`)} || ' and '
                 || ${word('tw4', `t`)} END,
       CASE WHEN rs < 0.40 THEN 'todo' WHEN rs < 0.60 THEN 'in_progress'
            WHEN rs < 0.95 THEN 'done' ELSE 'cancelled' END,
       floor(${rand('tpr', `t`)} * 4)::smallint,
       CASE WHEN ${rand('ta', `t`)} < 0.7 THEN ${uuid('user', `(p % $3 + floor(${rand('tk', `t`)} * $4)::int * $5) % $3`)} END,
       ${uuid('user', `p % $3`)},
       CASE WHEN ${rand('td', `t`)} < 0.6
            THEN current_date + (floor(${rand('tdd', `t`)} * 120)::int - 60) END,
       1, $6::timestamptz + t * interval '1 second', $6::timestamptz + t * interval '1 second'
     FROM (
       SELECT t, floor($2 * power(${rand('tp', `t`)}, 3))::int AS p,
         ${rand('ts', `t`)} AS rs
       FROM generate_series(0, $1::int - 1) t
     ) x`,
    [T, P, U, M, MEMBER_STRIDE, base],
  );
  done();

  done = step('Notifications (one per non-owner membership)');
  await client.query(
    `INSERT INTO app.notifications (id, user_id, type, payload, event_id, read_at, created_at)
     SELECT ${uuid('notification', `p * $3 + k`)},
       ${uuid('user', `(p % $2 + k * $4) % $2`)}, 'project.member_added',
       jsonb_build_object('projectId', ${uuid('project', `p`)},
         'projectName', 'Project ' || p || ' ' || ${word('pn', `p`)},
         'role', CASE WHEN k = 1 THEN 'admin' WHEN k = $3 - 1 THEN 'viewer' ELSE 'member' END,
         'actorName', 'Perf User ' || (p % $2)),
       ${uuid('event', `p * $3 + k`)},
       CASE WHEN ${rand('nr', `p * $3 + k`)} < 0.5
            THEN $5::timestamptz + p * interval '1 minute' END,
       $5::timestamptz + p * interval '1 minute'
     FROM generate_series(0, $1::int - 1) p, generate_series(1, $3::int - 1) k`,
    [P, U, M, MEMBER_STRIDE, base],
  );
  done();

  done = step('VACUUM ANALYZE');
  await client.query('VACUUM ANALYZE');
  done();

  // --- Load-test sessions --------------------------------------------------------------------
  done = step(`Sessions (${String(sessionCount)})`);
  const { rows: hot } = await client.query<{ project_id: string; owner_id: string; n: string }>(
    `SELECT t.project_id, m.user_id AS owner_id, count(*)::text AS n
     FROM app.tasks t JOIN app.project_members m ON m.project_id = t.project_id AND m.role = 'owner'
     JOIN app.projects pr ON pr.id = t.project_id AND pr.status = 'active'
     GROUP BY t.project_id, m.user_id ORDER BY count(*) DESC LIMIT $1`,
    [HOT_PROJECTS],
  );
  // Users with at least one active project and a task they can edit, evenly spread
  // (ordered by seed index), plus the owners of the hot projects.
  const { rows: candidates } = await client.query<{ id: string }>(
    `SELECT m.user_id::text AS id FROM app.project_members m
     JOIN app.projects p ON p.id = m.project_id AND p.status = 'active'
     WHERE m.role <> 'viewer'
       AND EXISTS (SELECT 1 FROM app.tasks t WHERE t.project_id = m.project_id)
     GROUP BY m.user_id ORDER BY min(m.created_at), m.user_id`,
  );
  const every = Math.max(1, Math.floor(candidates.length / sessionCount));
  const spreadIds = candidates.filter((_, i) => i % every === 0).slice(0, sessionCount);
  const userIds = [...new Set([...hot.map((h) => h.owner_id), ...spreadIds.map((r) => r.id)])];

  const sessions = [];
  for (const userId of userIds) {
    const token = randomBytes(32).toString('base64url');
    const csrfToken = createHmac('sha256', token).update(CSRF_DERIVATION_LABEL).digest('base64url');
    await client.query(
      `INSERT INTO app.sessions (user_id, token_hash, csrf_hash, user_agent, ip,
         idle_expires_at, absolute_expires_at)
       VALUES ($1, $2, $3, 'k6 perf', '127.0.0.1', now() + interval '24 hours',
         now() + interval '30 days')`,
      [userId, sha256(token), sha256(csrfToken)],
    );
    const { rows: projects } = await client.query<{ id: string; role: string }>(
      `SELECT m.project_id::text AS id, m.role FROM app.project_members m
       JOIN app.projects p ON p.id = m.project_id AND p.status = 'active'
       WHERE m.user_id = $1 ORDER BY m.project_id`,
      [userId],
    );
    const { rows: tasks } = await client.query<{ id: string }>(
      `SELECT t.id::text AS id FROM app.tasks t
       JOIN app.project_members m ON m.project_id = t.project_id AND m.user_id = $1
         AND m.role <> 'viewer'
       JOIN app.projects p ON p.id = t.project_id AND p.status = 'active'
       ORDER BY t.id LIMIT $2`,
      [userId, TASKS_PER_SESSION],
    );
    sessions.push({
      userId,
      token,
      csrfToken,
      projects: projects.map((p) => p.id),
      writableProjects: projects.filter((p) => p.role !== 'viewer').map((p) => p.id),
      tasks: tasks.map((t) => t.id),
    });
  }
  done();

  const out = resolve(values.out);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(
    out,
    JSON.stringify(
      {
        scale: scaleName,
        counts: scale,
        hotProjects: hot.map((h) => ({
          projectId: h.project_id,
          ownerId: h.owner_id,
          tasks: Number(h.n),
        })),
        sessions,
      },
      null,
      1,
    ),
    { mode: 0o600 },
  );

  const { rows: sizes } = await client.query<{ t: string; rows: string; size: string }>(
    `SELECT relname AS t, n_live_tup::text AS rows,
       pg_size_pretty(pg_total_relation_size(relid)) AS size
     FROM pg_stat_user_tables WHERE schemaname = 'app' ORDER BY pg_total_relation_size(relid) DESC`,
  );
  console.table(sizes);
  console.log(`Hot projects: ${hot.map((h) => h.n).join(', ')} tasks`);
  console.log(
    `Sessions for k6 written to ${out} (git-ignored; tokens of this local database only)`,
  );
} finally {
  await client.end();
}
