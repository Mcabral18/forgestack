#!/usr/bin/env bash
# Runs k6 scenarios against a running API and records everything a result needs
# (docs/PERFORMANCE.md → Benchmark methodology). Used by .github/workflows/perf.yml.
#
#   SCENARIOS="read-heavy db-heavy" RUNS=3 perf/scripts/run.sh
#
# Needs: docker compose services `postgres` and `redis` up, the API on BASE_URL, and the
# sessions file from `perf:seed`. Output goes to perf/out/ (raw JSON, git-ignored).
set -euo pipefail

SCENARIOS="${SCENARIOS:-read-heavy write-heavy db-heavy}"
RUNS="${RUNS:-3}"
K6_IMAGE="${K6_IMAGE:-grafana/k6:1.8.3}"
OUT="perf/out"
mkdir -p "$OUT"

psql_owner() {
  docker compose exec -T postgres psql -U forgestack_owner -d forgestack -v ON_ERROR_STOP=1 "$@"
}

psql_owner -q -c 'CREATE EXTENSION IF NOT EXISTS pg_stat_statements'

# Interleave the runs (A1 B1 C1 A2 B2 C2 …) so slow drift on the runner spreads over scenarios.
for run in $(seq 1 "$RUNS"); do
  for scenario in $SCENARIOS; do
    dir="$OUT/$scenario/run-$run"
    mkdir -p "$dir"
    echo "::group::$scenario run $run"
    psql_owner -q -c 'SELECT pg_stat_statements_reset()' > /dev/null
    docker compose exec -T redis sh -c \
      'redis-cli --no-auth-warning --user forgestack --pass "$REDIS_PASSWORD" CONFIG RESETSTAT' > /dev/null
    # CPU and memory of every container, sampled every 15 s while k6 runs.
    ( while true; do
        docker stats --no-stream --format "$(date -u +%T) {{.Name}} {{.CPUPerc}} {{.MemUsage}}" >> "$dir/docker-stats.txt"
        sleep 15
      done ) &
    sampler=$!

    docker run --rm --network host --user "$(id -u):$(id -g)" \
      -v "$PWD/perf:/perf" \
      -e BASE_URL -e APP_ORIGIN -e RATE -e WARMUP -e DURATION \
      -e SESSIONS=/perf/.data/sessions.json \
      "$K6_IMAGE" run --quiet --summary-export "/perf/out/$scenario/run-$run/summary.json" \
      "/perf/scenarios/$scenario.js" || echo "k6 exited with $? (thresholds); results kept" >&2

    kill "$sampler" 2> /dev/null || true
    # Top statements of this run only (reset above). Query text truncated; no parameters are stored.
    psql_owner -A -F $'\t' -c "
      SELECT queryid, calls, round(mean_exec_time::numeric, 3) AS mean_ms,
             round(total_exec_time::numeric, 1) AS total_ms, rows,
             round(100.0 * shared_blks_hit / nullif(shared_blks_hit + shared_blks_read, 0), 1) AS hit_pct,
             left(regexp_replace(query, '\s+', ' ', 'g'), 160) AS query
      FROM pg_stat_statements
      WHERE dbid = (SELECT oid FROM pg_database WHERE datname = 'forgestack')
      ORDER BY total_exec_time DESC LIMIT 15" > "$dir/pg-top.tsv"
    docker compose exec -T redis sh -c \
      'redis-cli --no-auth-warning --user forgestack --pass "$REDIS_PASSWORD" INFO stats' \
      | tr -d '\r' | grep -E '^(total_commands_processed|keyspace_hits|keyspace_misses|instantaneous_ops_per_sec):' \
      > "$dir/redis-stats.txt"
    echo "::endgroup::"
  done
done

{
  echo "git_sha=$(git rev-parse HEAD)"
  echo "cpu=$(lscpu | sed -n 's/^Model name: *//p' | head -1)"
  echo "nproc=$(nproc)"
  echo "mem_mib=$(free -m | awk '/^Mem:/ {print $2}')"
  echo "os=$(. /etc/os-release && echo "$PRETTY_NAME")"
  echo "node=$(docker exec api node --version)"
  echo "postgres=$(docker compose exec -T postgres postgres --version | tr -d '\r')"
  echo "redis=$(docker compose exec -T redis redis-server --version | tr -d '\r' | cut -d' ' -f3)"
  echo "k6=$K6_IMAGE"
  echo "api_limits=$(docker inspect api --format 'cpus={{.HostConfig.NanoCpus}} mem={{.HostConfig.Memory}}')"
} > "$OUT/env.txt"
