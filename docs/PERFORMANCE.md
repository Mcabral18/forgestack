# ForgeStack — Performance

|                   |                                                                                                                                                                                                                                                 |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | 🟡 Phase 5 in progress. Measured so far: Argon2 parameters ([record](../perf/results/argon2-params.md)) and the **uncached baseline** ([record](../perf/results/2026-12-14-baseline.md)). The targets table below is still a set of hypotheses. |
| **Last reviewed** | 2026-12-14                                                                                                                                                                                                                                      |
| **Parent**        | [STACK.md §14](../STACK.md#14-performance-standards)                                                                                                                                                                                            |

> **Golden rule:** never claim ForgeStack is fast without a recorded measurement in `perf/results/`. Targets are hypotheses to validate against the actual hardware, hosting environment and workload.

## Contents

1. [Performance architecture](#performance-architecture)
2. [Fastify and Node.js practices](#fastify-and-nodejs-practices)
3. [Argon2id cost and concurrency](#argon2id-cost-and-concurrency)
4. [Database optimization](#database-optimization)
5. [Cache strategy](#cache-strategy)
6. [API optimization](#api-optimization)
7. [Frontend performance](#frontend-performance)
8. [Benchmark methodology](#benchmark-methodology)
9. [Performance targets (provisional)](#performance-targets-provisional)
10. [Monitoring](#monitoring)
11. [Profiling playbook](#profiling-playbook)

---

## Performance architecture

Latency budget for a typical authenticated read (cache miss), used to reason about where time goes:

```text
proxy hop                    ~0.5–1 ms
Fastify routing+hooks        <0.5 ms
session lookup (Redis hit)   ~0.3–1 ms     (Postgres fallback ~1–3 ms)
permission check (Redis hit) ~0.3–1 ms
validation (Zod)             <0.2 ms for typical bodies
DB query (indexed, ≤100 rows) ~1–5 ms
serialization                <0.5 ms
                             ─────────
expected server time         ~3–12 ms   ← hypothesis to verify, not a result
```

The design levers, in order of expected impact:

1. **Avoid work:** caching hot reads, avoiding N+1, keyset pagination, `fast-json-stringify` on hot responses.
2. **Fewer round trips:** combine session + permission lookups into Redis pipelines, use single-query joins, and `RETURNING` instead of follow-up selects.
3. **Keep the event loop free:** async everything, Argon2 on the threadpool, no sync crypto/fs in handlers.
4. **Bounded resources:** connection pools, concurrency limits, timeouts. Predictable tail latency matters more than the best case.

---

## Fastify and Node.js practices

| Practice             | Rule                                                                                                                                                                                             |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Schemas              | Every route declares request **and** response schemas. Response schemas filter fields and enable fast serialization (see [STACK.md §7.4](../STACK.md#74-validation-and-serialization-decision)). |
| Middleware           | No Express-compat middleware (`@fastify/express`, `middie`). Use Fastify hooks only. Register plugins only where needed (encapsulation keeps hooks off unrelated routes).                        |
| Handlers             | Thin. Avoid spreading/cloning large objects. Return the DB row shape the schema expects (Drizzle select with explicit columns) instead of re-mapping.                                            |
| Logging              | One log line per request (Fastify default). No `debug` logs in hot paths in production. Pino writes asynchronously to stdout.                                                                    |
| Async                | No `*Sync` calls in request paths. `await` in loops only when sequential dependency exists. Otherwise batch.                                                                                     |
| Concurrency          | Fan-out over user-supplied collections uses a bounded helper (for example a limit of 5).                                                                                                         |
| CPU work             | Move to `worker_threads` (`piscina`-style pool ❓) only when a profile shows > 10 ms sync work per request.                                                                                      |
| Event loop           | `@fastify/under-pressure` with `maxEventLoopDelay: 1000` ms (shed load) and metrics via `monitorEventLoopDelay`.                                                                                 |
| Timeouts             | See [STACK.md §7.2](../STACK.md#72-fastify-configuration-baseline).                                                                                                                              |
| Shutdown             | Graceful (drain in-flight requests).                                                                                                                                                             |
| Process model        | One Node process per container. Scale with replicas (not `cluster`). Set container CPU limits and size `UV_THREADPOOL_SIZE` accordingly.                                                         |
| `UV_THREADPOOL_SIZE` | Default 4. Set it explicitly (for example 8) after benchmarking Argon2 + DNS + fs contention.                                                                                                    |

---

## Argon2id cost and concurrency

Argon2id is intentionally expensive, which makes it the most important performance/security trade-off in the system.

- **Memory:** each hash uses `memoryCost` KiB (baseline 19 MiB). With 8 concurrent hashes that is ~152 MiB of transient memory. Size the container accordingly.
- **Threadpool:** `argon2` runs on libuv's threadpool. Concurrent logins compete with `dns.lookup` and `fs` work.
- **Controls:**
  1. Rate limit **before** hashing.
  2. A **semaphore** bounding concurrent hash/verify operations per process (for example equal to `UV_THREADPOOL_SIZE - 2`). Excess requests queue briefly, then return 503 after a timeout (for example 2 s).
  3. Password length cap of 128 characters.
- **Parameter selection exercise (Phase 2):** benchmark `hash` time for candidate `(m, t, p)` on the target hardware. Pick the strongest parameters where single-hash p95 ≤ ~250 ms **and** the login endpoint holds its target throughput within the memory budget. Record the result in `perf/results/argon2-params.md`.
- Integration tests use reduced parameters from **test config only**.

---

## Database optimization

### Index plan (initial, derived from known query patterns)

| Table             | Index                                                                                                                          | Serves query                                 |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------- |
| `users`           | `UNIQUE (email)`                                                                                                               | Login, registration                          |
| `sessions`        | `UNIQUE (token_hash)`                                                                                                          | Session lookup                               |
| `sessions`        | `(user_id)`                                                                                                                    | List / revoke user sessions                  |
| `sessions`        | `(absolute_expires_at)`                                                                                                        | Cleanup job                                  |
| `*_tokens`        | `UNIQUE (token_hash)`, `(user_id) WHERE used_at IS NULL`                                                                       | Token consumption, supersession              |
| `project_members` | `PRIMARY KEY (project_id, user_id)`                                                                                            | Permission check                             |
| `project_members` | `(user_id, project_id) INCLUDE (role)`                                                                                         | "My projects" list, covering                 |
| `project_members` | `UNIQUE (project_id) WHERE role = 'owner'`                                                                                     | Single-owner invariant                       |
| `tasks`           | `(project_id, status, created_at DESC, id DESC)`                                                                               | Project task list filtered by status, keyset |
| `tasks`           | `(project_id, created_at DESC, id DESC)`                                                                                       | Project task list without status filter      |
| `tasks`           | `(assignee_id, status, due_date) WHERE assignee_id IS NOT NULL`                                                                | "My tasks", dashboard                        |
| `tasks`           | `GIN (search)` where `search` = `to_tsvector('simple', title                                                                   |                                              | ' ' |     | coalesce(description,''))` stored generated column | Full-text search |
| `notifications`   | `(user_id, created_at DESC, id DESC)`                                                                                          | Notification feed                            |
| `notifications`   | `(user_id) WHERE read_at IS NULL`                                                                                              | Unread count                                 |
| `audit_logs`      | `(actor_id, created_at DESC, id DESC)`, `(resource_type, resource_id, created_at DESC, id DESC)`, `(created_at DESC, id DESC)` | Admin viewer (keyset per filter)             |
| `outbox`          | `(available_at, id) WHERE status = 'pending'`                                                                                  | Worker claim                                 |

**Rules**

- Every new query pattern on a large table needs an `EXPLAIN (ANALYZE, BUFFERS)` against **seeded realistic data** (see [seeds](#test-datasets)), pasted in the PR description.
- Do not add indexes speculatively. Each index slows writes and uses memory. Remove unused indexes (check `pg_stat_user_indexes.idx_scan`).
- Use `CREATE INDEX CONCURRENTLY` for large tables in production migrations.
- Enable **`pg_stat_statements`** in all environments. It is the primary tool for finding slow or frequent queries.
- Enable `auto_explain` (`log_min_duration = 250ms`) in dev and staging.

### Query rules

| Rule                | How                                                                                                                                                                                                               |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No `SELECT *`       | Drizzle `db.select({ id: tasks.id, title: tasks.title, … })` with explicit columns per use case                                                                                                                   |
| No N+1              | Joins, `inArray` batch loading (`getUsersByIds`), or Drizzle relational queries (single SQL with JSON aggregation). Integration tests can assert a query count via a pg instrumentation hook.                     |
| Pagination          | **Keyset**: `WHERE (created_at, id) < ($cursorCreatedAt, $cursorId) ORDER BY created_at DESC, id DESC LIMIT $limit + 1` (fetch one extra row to compute `hasMore`). `OFFSET` only for small admin tables.         |
| Counts              | Avoid `COUNT(*)` on big lists. Dashboard aggregates use grouped counts over indexed columns and are cached.                                                                                                       |
| Round trips         | Use `INSERT … RETURNING`, `UPDATE … RETURNING`, CTEs for multi-step reads, Redis pipelining.                                                                                                                      |
| Transactions        | Short. No network calls (SMTP, HTTP) inside a transaction. Use the outbox.                                                                                                                                        |
| Locks               | `SELECT … FOR UPDATE` only on rows being modified. Optimistic concurrency (`version`) for user edits.                                                                                                             |
| Prepared statements | `pg` reuses named statements only when a `name` is provided. Evaluate named prepared statements for the hottest queries after measurement (note: incompatible with PgBouncer transaction mode in older versions). |

### Connection pooling

- Pool size per process starts at **10**. Little's law: needed connections ≈ throughput × average DB time (for example 1,000 req/s × 3 ms ≈ 3 busy connections). Larger pools usually _hurt_ (contention, memory).
- Monitor `pool.totalCount`, `idleCount` and `waitingCount`. A sustained `waitingCount > 0` means the pool is undersized or queries are too slow. Investigate queries first.
- `connectionTimeoutMillis: 2000`, so the app fails fast instead of queueing forever.
- PgBouncer only when replicas × pool size approaches `max_connections`.

### Test datasets

`pnpm --filter @forgestack/api perf:seed -- --scale M --reset` ([`apps/api/scripts/perf-seed.ts`](../apps/api/scripts/perf-seed.ts)) generates deterministic data. It lives in the API package because it needs `pg` and `argon2`.

| Scale | Users | Projects | Members/project | Tasks                           |
| ----- | ----- | -------- | --------------- | ------------------------------- |
| XS    | 600   | 100      | 5               | 5k (CI smoke only)              |
| S     | 1k    | 500      | 5               | 50k                             |
| M     | 10k   | 5k       | 8               | 1M                              |
| L     | 100k  | 50k      | 10              | 10M (optional, disk permitting) |

Skewed distributions (some projects with 50k+ tasks) expose bad plans.

How it works:

- **In the database:** every table is filled with one `INSERT … SELECT … FROM generate_series`, so the M dataset takes minutes.
- **Deterministic:** ids are UUIDs derived from `md5(kind:n)` and every random choice is a hash of the row number. The same scale gives the same rows. Only due dates move with the day of the run (spread over today ± 60 days, so "overdue" stays meaningful).
- **Skew:** a task goes to project `floor(P · r³)`, so the first projects get tens of thousands of tasks. Members are spread with a fixed stride; statuses are 40 % to do, 20 % in progress, 35 % done, 5 % cancelled; 70 % of tasks have an assignee; 5 % of projects are archived.
- **Load-test sessions:** the seed inserts sessions directly (token and CSRF hashes only, as the API stores them) for users that have an active project with tasks, plus the owners of the five biggest projects. Their raw tokens go to `perf/.data/sessions.json`, which is git-ignored and never uploaded. Nobody can sign in with a seeded password: it is random and discarded.
- **Safety:** it refuses any database that is not on a loopback host, and wipes the `app` schema only with `--reset`.

---

## Cache strategy

Policy reference: [STACK.md §10](../STACK.md#10-redis-strategy).

### Pattern: cache-aside with version keys

```text
read(projectId, query):
  v   = GET ver:proj:{projectId}            (missing → 0)
  key = cache:proj:{projectId}:v{v}:tasks:{sha1(canonical(query))}
  hit = GET key → return
  miss:
    singleflight(key):                      (in-process dedupe of concurrent misses)
      data = db.query(...)
      SET key data EX ttl(30s) * (0.9..1.1 jitter)
      return data

write(projectId):
  db transaction COMMIT
  INCR ver:proj:{projectId}                 (old keys become unreachable, expire by TTL)
```

- **Why version keys:** list queries have many filter combinations. Deleting them individually would require `SCAN`/`KEYS` (forbidden in production paths). Incrementing one counter invalidates all of them in O(1).
- **Stampede protection:** (1) in-process single-flight per key, (2) TTL jitter, (3) for expensive aggregates only, a Redis `SET lock:{key} NX PX 5000` so only one replica recomputes while the others briefly serve stale data or wait. Add (3) only when measurements show stampedes.
- **What to cache (initial candidates, confirm by measurement):** session lookups, permission lookups, dashboard aggregates, project task lists for large projects. Do **not** cache small, cheap primary-key lookups by default: Redis is a network hop too.
- **Hit/miss metrics:** counter `cache_requests_total{cache="tasks_list", result="hit|miss|error"}`. Target hit ratio is set per cache after observing real traffic. A low ratio means the cache costs more than it saves: remove it.
- **Fallback:** any Redis error or timeout (200 ms) → log at `warn` (rate-limited), count `result="error"`, go to Postgres. A Redis outage must not become an API outage, except for fail-closed auth rate limits.
- **Serialization:** JSON. Store the exact response `data` to avoid re-serialization costs on hit. Cap cached value size (for example 256 KiB).

### HTTP caching

| Resource                                     | Header                                                                       |
| -------------------------------------------- | ---------------------------------------------------------------------------- |
| Hashed static assets (`/assets/*-[hash].js`) | `Cache-Control: public, max-age=31536000, immutable`                         |
| `index.html`                                 | `Cache-Control: no-cache`                                                    |
| Authenticated API JSON                       | `Cache-Control: private, no-store` (default)                                 |
| Selected safe reads (later)                  | `private, no-cache` + `ETag` (weak, based on `version`/`updated_at`) → `304` |
| `/auth/*`                                    | `no-store` always                                                            |

---

## API optimization

- **Payload size:** response schemas expose only the fields the UI needs. List items use a summary shape (for example no `description` in task lists). Default `limit` is 20.
- **Pagination** is mandatory (max 100).
- **Compression:** the reverse proxy compresses static assets (brotli/gzip). For API JSON, compression is **off by default**: most responses are small (< 1–2 KiB), where compression costs CPU for little gain, and there is a BREACH concern for secret-bearing responses. Benchmark `@fastify/compress` with `threshold: 1024` on list endpoints in Phase 5 and enable it only if p95 or bandwidth improves, excluding `/auth/*`.
- **Streaming:** for large exports (for example CSV of all tasks, a later feature), stream rows from a Postgres cursor through Fastify's stream reply with backpressure. Never buffer the whole result.
- **HTTP/2:** terminate at the proxy (multiplexing for the SPA). Proxy → API stays HTTP/1.1 keep-alive.
- **Avoiding redundant calls:** the SPA uses TanStack Query `staleTime`, request deduplication and prefetching in route loaders.

---

## Frontend performance

| Practice                                                                                            | Target                                                   |
| --------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| Route-level code splitting (`lazy`)                                                                 | Initial JS ≤ 200 KiB gzipped (provisional)               |
| Prefetch on hover/intent for main navigation                                                        | —                                                        |
| TanStack Query `staleTime` tuned per query; `placeholderData: keepPreviousData` for paginated lists | No loading flashes when paging                           |
| Virtualize lists > 200 rows (❓ `@tanstack/react-virtual`)                                          | Only if needed                                           |
| Web Vitals (LCP ≤ 2.5 s, INP ≤ 200 ms, CLS ≤ 0.1 on mid-range mobile)                               | Measured with Lighthouse CI ❓ or the web-vitals library |
| Bundle analysis (`vite build` + `rollup-plugin-visualizer` ❓) in CI artifact                       | Watch for regressions                                    |

---

## Benchmark methodology

### Principles

1. **Reproducible environment:** record CPU model and cores, RAM, OS, Node version, Postgres/Redis versions and config, container limits, git SHA, dataset scale, and whether the load generator shares the host.
2. **Separate the load generator** from the system under test where possible. If it must share a host, say so in the result.
3. **Open-model load** (k6 `constant-arrival-rate` / `ramping-arrival-rate`), which avoids coordinated omission. Closed-model (`constant-vus`) only for max-throughput discovery.
4. **Warm-up** of 1–2 min (JIT, pools, caches), excluded from results.
5. **Steady state** of at least 5 min per scenario. Repeat **3 runs** and report the median run plus the spread.
6. **Change one variable at a time** (for example cache on vs off).
7. **Correctness under load:** checks on status codes and response shape. A fast wrong answer is a failure.
8. **Measure both sides:** k6 client metrics + server metrics (OTel) + `pg_stat_statements` + Redis `INFO stats`.

### Scenarios (`perf/scenarios/*.js`)

| Scenario                    | Mix                                                                                    | Purpose                                                       |
| --------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `smoke`                     | 1–2 VUs, 1 min, all endpoints                                                          | CI sanity, thresholds catch gross regressions                 |
| `read-heavy`                | 90 % reads (task lists, project list, dashboard), 10 % writes                          | Typical usage                                                 |
| `write-heavy`               | 30 % reads, 70 % creates/updates                                                       | Write path, index cost, cache invalidation churn              |
| `db-heavy`                  | Search + filtered lists on the L dataset with cache disabled                           | Index and query plan quality                                  |
| `cache-hit` vs `cache-miss` | Same read mix, with warm cache vs `FLUSHDB` + cache disabled                           | Quantify cache benefit and fallback cost                      |
| `auth`                      | Login at increasing arrival rates (rate limits disabled for the test environment only) | Argon2 capacity, semaphore behaviour                          |
| `stress` / `spike`          | Ramp to 2–3× target, then sudden spikes                                                | Find the knee, verify load shedding (503) instead of collapse |
| `soak`                      | Target load for 1–2 h                                                                  | Memory leaks, pool exhaustion, latency drift                  |

### Metrics recorded per run

| Metric                                             | Source                                                              |
| -------------------------------------------------- | ------------------------------------------------------------------- |
| Avg, p50, p95, p99, max latency per endpoint group | k6 `http_req_duration` (tagged by `name`)                           |
| Requests per second (achieved vs offered)          | k6 `http_reqs`, `dropped_iterations`                                |
| Error rate (non-2xx excluding expected 429)        | k6 checks                                                           |
| Server-side request duration                       | OTel `http.server.request.duration`                                 |
| DB query latency (mean/p95 per statement), calls   | `pg_stat_statements` (reset before run)                             |
| Redis latency                                      | OTel ioredis spans/metrics, `redis-cli --latency`                   |
| CPU and memory (RSS, heap)                         | `docker stats` / cAdvisor / OTel runtime metrics                    |
| Event-loop delay p50/p99/max                       | `runtime-node` instrumentation (`perf_hooks.monitorEventLoopDelay`) |
| DB pool waiting count                              | Custom gauge                                                        |
| Cache hit ratio                                    | `cache_requests_total`                                              |

### Running the load tests

| Piece                        | What it does                                                                                                                                                                                                                                                                                                                             |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `perf/scenarios/*.js`        | k6 scenarios. `smoke` (2 VUs, every endpoint), `read-heavy`, `write-heavy`, `db-heavy`. The others in the table above come later.                                                                                                                                                                                                        |
| `perf/lib/common.js`         | Open-model options (`constant-arrival-rate`): a warm-up phase, then the measured `steady` phase. Requests are tagged by endpoint (`name`), checked for status and envelope; a `409` on a concurrent update counts as a correct answer.                                                                                                   |
| `perf/scripts/run.sh`        | Interleaves the runs (A1 B1 C1 A2 …), resets `pg_stat_statements` and Redis stats before each run, and saves the k6 summary, the top statements, Redis stats and `docker stats`.                                                                                                                                                         |
| `perf/scripts/summarize.mjs` | Median run by steady-state p95, the spread over all runs, per-endpoint latency and top statements, as Markdown.                                                                                                                                                                                                                          |
| `.github/workflows/perf.yml` | The environment: a GitHub runner, Postgres and Redis from `docker-compose.yml`, the **production API image limited to 1 CPU and 1 GiB**, k6 in its official image on the same host. Started by hand (inputs: scale, scenarios, runs, durations) or by pushing to a `perf-run/*` branch. Raw results are a workflow artifact for 30 days. |
| CI                           | After the integration tests, seeds XS and runs `smoke` for 30 s against the production image (`http_req_failed < 1 %`, `checks > 99 %`).                                                                                                                                                                                                 |

**Client identity.** All traffic comes from one machine, so a per-IP rate limit would throttle the test, not the API. The API runs with `TRUST_PROXY=127.0.0.1` and k6 gives each seeded user its own `X-Forwarded-For` address: rate limiting stays on and applies per simulated client, as it does behind the real proxy.

**Limits of this environment.** A shared runner is noisy, and k6, Postgres and Redis share its CPUs with the API. Compare runs only within one workflow run (same machine), read the spread, and confirm important conclusions on dedicated hardware.

### Result record

Each run produces `perf/results/YYYY-MM-DD-<scenario>.md` from a template: environment, commit, dataset, k6 summary (JSON attached), server metrics snapshots, observations, and conclusion/action. **Do not edit numbers after the fact. Rerun instead.**

### k6 thresholds (smoke, in CI)

```js
export const options = {
  thresholds: {
    http_req_failed: ['rate<0.01'],
    'http_req_duration{group:::reads}': ['p(95)<200'], // deliberately loose on shared CI runners
  },
};
```

CI runners are noisy. CI thresholds catch only gross regressions. Real targets are validated on dedicated hardware.

---

## Performance targets (provisional)

**Reference environment (to be confirmed):** a single API container limited to 2 vCPU / 1 GiB RAM, Postgres and Redis on the same private network, dataset scale **M**, warm cache unless stated. These targets are **hypotheses**. Validate them in Phase 6 and revise this table with links to the result records.

| Endpoint class                                       | p50               | p95      | p99      | Throughput goal                                    |
| ---------------------------------------------------- | ----------------- | -------- | -------- | -------------------------------------------------- |
| `GET /health/live`                                   | ≤ 1 ms            | ≤ 3 ms   | ≤ 5 ms   | —                                                  |
| Authenticated read, cache hit                        | ≤ 8 ms            | ≤ 25 ms  | ≤ 50 ms  | ≥ 2,000 req/s per replica                          |
| Authenticated read, cache miss (indexed, ≤ 100 rows) | ≤ 15 ms           | ≤ 50 ms  | ≤ 100 ms | ≥ 800 req/s per replica                            |
| Search (full-text, L dataset)                        | ≤ 30 ms           | ≤ 100 ms | ≤ 200 ms | —                                                  |
| Write (create/update task)                           | ≤ 20 ms           | ≤ 75 ms  | ≤ 150 ms | ≥ 400 req/s per replica                            |
| Login (Argon2-bound)                                 | ≤ param-dependent | ≤ 400 ms | ≤ 800 ms | Bounded by design (document the measured capacity) |

| System metric                                                   | Target                       |
| --------------------------------------------------------------- | ---------------------------- |
| Error rate at target load (excluding intended 429/503 shedding) | < 0.1 %                      |
| Event-loop delay p99 at target load                             | ≤ 50 ms                      |
| DB statement mean for indexed lookups                           | ≤ 2 ms; p95 ≤ 10 ms          |
| Redis command p99 (same network)                                | ≤ 2 ms                       |
| API container RSS at target load                                | ≤ 512 MiB                    |
| CPU at target load                                              | ≤ 70 % (headroom for spikes) |

---

## Monitoring

Dashboards (Grafana via `grafana/otel-lgtm` ❓ locally):

1. **API overview:** RPS, error rate, p50/p95/p99 by route, 429/503 counts.
2. **Runtime:** event-loop delay, CPU, RSS/heap, GC pauses, active handles.
3. **Database:** pool total/idle/waiting, query duration by operation (from spans), top statements (`pg_stat_statements`), connections, cache hit ratio of Postgres buffers.
4. **Redis:** command latency, hit/miss per cache, evicted keys, memory usage, connected clients.
5. **Outbox:** pending count, oldest pending age, dead-letter count.

Alerts (provisional): p95 > 2× target for 5 min; error rate > 1 % for 5 min; event-loop p99 > 200 ms; pool waiting > 0 for 2 min; Redis evicted keys > 0; outbox oldest pending > 5 min.

---

## Profiling playbook

1. Reproduce with a k6 scenario at a fixed arrival rate.
2. CPU: `node --cpu-prof` (or `--inspect` + Chrome DevTools) → look for sync hot spots (serialization, validation, crypto, logging).
3. Flamegraph: `0x` ❓ for a quick visual.
4. Event-loop blocking: check delay histograms, then CPU profile around spikes.
5. DB: `pg_stat_statements` top by `total_exec_time` → `EXPLAIN (ANALYZE, BUFFERS)` → index/query change → re-measure.
6. Memory: heap snapshots before and after a soak, compare retained sizes.
7. Record before/after numbers in the PR. **No numbers, no "perf" label.**
