// Turns perf/out/ (k6 summaries, pg_stat_statements, Redis stats) into one Markdown report:
// per scenario, the median run by steady-state p95, the spread over all runs, per-endpoint
// latency and the top statements. Numbers are copied, never adjusted.
//
//   node perf/scripts/summarize.mjs perf/out > report.md
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2] ?? 'perf/out';
const durationSec = parseDuration(process.env.DURATION || '5m');

function parseDuration(text) {
  const m = /^(\d+)(s|m)$/.exec(text);
  if (!m) throw new Error(`Unsupported DURATION "${text}" (use e.g. 300s or 5m)`);
  return Number(m[1]) * (m[2] === 'm' ? 60 : 1);
}

const fmt = (n, digits = 1) => (n === undefined || n === null ? '–' : Number(n).toFixed(digits));
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor((s.length - 1) / 2)];
};

function readRun(dir) {
  const summary = JSON.parse(readFileSync(join(dir, 'summary.json'), 'utf8'));
  const m = summary.metrics;
  const all = m['http_req_duration{phase:steady}'] ?? {};
  const reqs = m['http_reqs{phase:steady}']?.count ?? 0;
  const endpoints = Object.entries(m)
    .map(([key, v]) => [/^http_req_duration\{phase:steady,name:(.+)\}$/.exec(key)?.[1], v])
    .filter(([name, v]) => name && v.max > 0)
    .sort(([a], [b]) => a.localeCompare(b));
  return {
    dir,
    p95: all['p(95)'],
    all,
    rps: reqs / durationSec,
    reqs,
    failed: m['http_req_failed{phase:steady}']?.value ?? 0,
    checks: m['checks{phase:steady}']?.value ?? 0,
    dropped: m['dropped_iterations{phase:steady}']?.count ?? 0,
    endpoints,
    pgTop: existsSync(join(dir, 'pg-top.tsv')) ? readFileSync(join(dir, 'pg-top.tsv'), 'utf8') : '',
    redis: existsSync(join(dir, 'redis-stats.txt'))
      ? readFileSync(join(dir, 'redis-stats.txt'), 'utf8').trim()
      : '',
  };
}

const out = [];
if (existsSync(join(root, 'env.txt'))) {
  out.push('## Environment', '', '| | |', '| --- | --- |');
  for (const line of readFileSync(join(root, 'env.txt'), 'utf8').trim().split('\n')) {
    const i = line.indexOf('=');
    out.push(`| ${line.slice(0, i)} | ${line.slice(i + 1).replaceAll('|', '/')} |`);
  }
  out.push('');
}

for (const scenario of readdirSync(root, { withFileTypes: true })) {
  if (!scenario.isDirectory()) continue;
  const runs = readdirSync(join(root, scenario.name))
    .map((r) => join(root, scenario.name, r))
    .filter((d) => existsSync(join(d, 'summary.json')))
    .map(readRun);
  if (runs.length === 0) continue;

  const p95s = runs.map((r) => r.p95);
  const mid = runs.find((r) => r.p95 === median(p95s));
  out.push(`## ${scenario.name}`, '');
  out.push(
    `${String(runs.length)} runs, ${String(durationSec)} s steady state each. ` +
      `Median run by p95: \`${mid.dir.split(/[\\/]/).at(-1)}\`. ` +
      `p95 across runs: ${p95s.map((p) => fmt(p)).join(' / ')} ms.`,
    '',
  );
  out.push(
    '| Run | Achieved req/s | p50 ms | p95 ms | p99 ms | max ms | Failed | Checks | Dropped |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  );
  for (const r of runs) {
    out.push(
      `| ${r.dir.split(/[\\/]/).at(-1)} | ${fmt(r.rps)} | ${fmt(r.all.med)} | ${fmt(r.p95)} | ` +
        `${fmt(r.all['p(99)'])} | ${fmt(r.all.max)} | ${fmt(r.failed * 100, 2)} % | ` +
        `${fmt(r.checks * 100, 2)} % | ${String(r.dropped)} |`,
    );
  }
  out.push('', `Per endpoint (median run):`, '');
  out.push(
    '| Endpoint | avg ms | p50 ms | p90 ms | p95 ms | p99 ms | max ms |',
    '| --- | --- | --- | --- | --- | --- | --- |',
  );
  for (const [name, v] of mid.endpoints) {
    out.push(
      `| \`${name}\` | ${fmt(v.avg)} | ${fmt(v.med)} | ${fmt(v['p(90)'])} | ${fmt(v['p(95)'])} | ` +
        `${fmt(v['p(99)'])} | ${fmt(v.max)} |`,
    );
  }
  const rows = mid.pgTop
    .trim()
    .split('\n')
    .filter((l) => l && !/^\(\d+ rows?\)$/.test(l));
  if (rows.length > 1) {
    out.push('', 'Top statements by total time (median run, `pg_stat_statements`):', '');
    out.push(
      '| Calls | Mean ms | Total ms | Rows | Buffer hit % | Statement |',
      '| --- | --- | --- | --- | --- | --- |',
    );
    for (const line of rows.slice(1, 11)) {
      // Older records have no queryid column.
      const cells = line.split('\t');
      const [calls, mean, total, rowCount, hit, query] = cells.length > 6 ? cells.slice(1) : cells;
      out.push(
        `| ${calls} | ${mean} | ${total} | ${rowCount} | ${hit || '–'} | \`${(query ?? '').replaceAll('|', '\\|').replaceAll('`', "'")}\` |`,
      );
    }
  }
  if (mid.redis) out.push('', `Redis (median run): ${mid.redis.split('\n').join(', ')}`);
  out.push('');
}

process.stdout.write(out.join('\n'));
