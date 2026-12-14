# ForgeStack — Learning & Implementation Roadmap

|                   |                                                                                                                                                                                      |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Status**        | Phase 0 ✅. Phase 1 🟡 (code complete, local Docker check pending). Phase 2 ✅. Phase 3 ✅ (closed by the owner; 3c and 3d skipped). Phase 4 🟡 in progress. Phases 5–8 📋 Proposed. |
| **Last reviewed** | 2026-12-14                                                                                                                                                                           |
| **Parent**        | [STACK.md](../STACK.md)                                                                                                                                                              |

## How to use this roadmap

- Work **one phase at a time**. A phase is done only when **all** its acceptance criteria are met and verified. Update the status here and in [STACK.md §20](../STACK.md#20-implementation-status-tracker).
- Each phase is split into small PRs (≈ one deliverable each). Each PR passes CI and updates the docs.
- "Exercises" are optional learning tasks. They deepen understanding but do not block the phase.
- If a phase reveals a flaw in the architecture, **stop, write an ADR, update the docs, then continue**.

## Phase dependency graph

```mermaid
flowchart LR
  P0[0 · Docs ✅] --> P1[1 · Foundation]
  P1 --> P2[2 · Authentication]
  P2 --> P3[3 · Security hardening]
  P3 --> P4[4 · Core application]
  P4 --> P5[5 · Performance]
  P4 --> P6[6 · Quality & observability]
  P5 --> P6
  P6 --> P7[7 · Production readiness]
  P7 --> P8[8 · MFA, optional]
```

Testing is **not** deferred to Phase 6. Every phase ships with its own unit and integration tests. Phase 6 adds load testing, full observability and coverage hardening.

---

## Phase 0 — Architecture & documentation ✅

**Delivered:** `STACK.md`, `docs/ARCHITECTURE.md`, `docs/SECURITY.md`, `docs/PERFORMANCE.md`, `docs/ROADMAP.md`, `README.md`, `CLAUDE.md`.

**Open decisions before Phase 1** (need owner approval, see [STACK.md §2.3](../STACK.md#23-additions-that-need-approval-)):

- [x] pnpm workspaces: approved 2026-12-09
- [ ] Nodemailer + Mailpit (needed by Phase 2)
- [x] Testing Library + jsdom (frontend tests)
- [ ] Caddy vs nginx (needed by Phase 7)
- [ ] CI scanners (OSV-Scanner, gitleaks, Trivy, Dependabot)
- [ ] `grafana/otel-lgtm` for local observability

---

## Phase 1 — Foundation 🟡

> **Status:** code complete. CI is green on [PR #1](https://github.com/Mcabral18/forgestack/pull/1). Two criteria remain, and both need a manual run on a developer machine with Docker: the clean-clone setup and `docker compose ps`.

**Goal:** a running, linted, type-checked, tested skeleton with the database and Redis wired, and **no business features**.

**Depends on:** Phase 0 and the approval of pnpm (or the npm fallback).

**Deliverables**

1. Monorepo: `pnpm-workspace.yaml`, `tsconfig.base.json` (strict flags from [STACK.md §18](../STACK.md#18-development-standards)), `.nvmrc` (26), `.editorconfig`, `.gitignore`, `.env.example`.
2. Tooling: ESLint flat config (typescript-eslint strict-type-checked, module-boundary rules), Prettier, root scripts (`lint`, `typecheck`, `test`, `build`, `format:check`).
3. `packages/shared`: Zod 4, error-code enum, response envelope schemas, pagination schemas.
4. `apps/api`: Fastify 5 with `buildApp()`/`server.ts` split, Zod env config (fail fast), Pino with redaction, request IDs, centralized error handler + `AppError`, Zod type provider, `/health/live` and `/health/ready`, graceful shutdown, Swagger UI in dev.
5. Infrastructure: `pg` Pool + Drizzle instance, `drizzle.config.ts`, first migration (`users` table only, to prove the pipeline), ioredis client with timeouts.
6. `apps/web`: Vite 8 + React 19 + Tailwind 4 + React Router 8 (data mode) + TanStack Query provider, `/api` dev proxy, app shell, a "health" page calling the API, error boundary.
7. `docker-compose.yml`: Postgres 18 and Redis 8 bound to `127.0.0.1`, named volumes, init script creating `forgestack_migrator`, `forgestack_app` and `forgestack_readonly` roles with grants, Redis with ACL user + password.
8. GitHub Actions `ci.yml`: install (frozen lockfile) → lint → typecheck → unit tests → integration tests (Postgres/Redis service containers) → build.
9. Vitest set up in both apps (projects config), with one unit test and one `app.inject()` integration test.

**Acceptance criteria**

- [ ] `pnpm install && docker compose up -d && pnpm dev` starts API and web from a clean clone, following README instructions only.
- [x] `GET /health/ready` returns 200 when Postgres and Redis are up and 503 within 1 s when either is stopped. _Evidence: `test/integration/readiness.int.test.ts` (CI), `test/unit/app.test.ts`._
- [x] Invalid/missing env variable → process exits at startup with a clear message (not a stack trace containing values). _Evidence: `test/unit/env.test.ts`, `test/unit/server-process.test.ts`._
- [x] An unknown route returns the standard error envelope with `requestId`. A thrown unexpected error returns a generic 500 and logs the stack server-side only. _Evidence: `test/unit/app.test.ts`._
- [x] `SIGTERM` during an in-flight request: the request completes, then the process exits 0. _Evidence: `app.test.ts` (in-flight drain), `server-process.test.ts` (exit 0 on SIGTERM; runs on Linux CI)._
- [x] The app connects to Postgres as `forgestack_app`, which **cannot** run `CREATE TABLE` (asserted by a test). _Evidence: `test/integration/least-privilege.int.test.ts` (CI), which also checks that the Redis user gets NOPERM on FLUSHALL/CONFIG/KEYS._
- [ ] `docker compose ps` shows DB/Redis ports bound to `127.0.0.1` only.
- [x] `any` lint rule active. Importing another module's repository fails lint (verified with a temporary violating file).
- [x] CI is green (PR #1).

**Exercises**

- Read Fastify's lifecycle and encapsulation docs. Draw the hook order from memory and compare it with [ARCHITECTURE.md](ARCHITECTURE.md#request-lifecycle).
- Break the env file deliberately and see how the validation error reads.
- Use `EXPLAIN` on a trivial query to get familiar with plan output.

---

## Phase 2 — Authentication ✅

> **Status:** ✅ complete (2026-12-10), closed by the project owner. Work was split into five PRs, reviewed one at a time:
>
> | PR  | Scope                                                                                                                                                                | Status                  |
> | --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
> | 2a  | Foundations: tables + migration, Argon2id hasher + policy + benchmark, Nodemailer + Mailpit, outbox writer/worker, audit writer, ADRs 0001–0002                      | ✅ Merged (PR #5)       |
> | 2b  | Auth API, part 1: register, verify email (+ resend), login, logout, `GET /auth/session` + CSRF token, `authenticate` hook, Redis session cache, idle/absolute expiry | ✅ Merged (PR #6)       |
> | 2c  | Auth API, part 2: password reset, password change (step-up), sessions list/revoke, cleanup of expired sessions and tokens                                            | ✅ Merged (PR #7)       |
> | 2d  | Frontend: auth pages, `requireSession` loader, api-client CSRF header, Testing Library                                                                               | ✅ Merged (PR #8)       |
> | 2e  | Staging: Resend SMTP, in-process worker on Render, Argon2 measured on staging, acceptance criteria closed                                                            | ✅ Merged (PR #10, #11) |

**Goal:** secure registration, verification, login, logout, password recovery and session management.

**Depends on:** Phase 1, Nodemailer + Mailpit approval (✅ approved 2026-12-10, with Resend for staging email (changed from Brevo) and Testing Library for UI tests).

**Deliverables**

1. Tables: `sessions`, `email_verification_tokens`, `password_reset_tokens`, `outbox`, `audit_logs` (with append-only grants).
2. Argon2id hashing service with config-driven params, `needsRehash`, a concurrency semaphore and a dummy-hash path.
3. Session service: create/lookup/rotate/revoke, cookie handling (`@fastify/cookie`), `authenticate` hook, idle and absolute expiry.
4. Endpoints: register, verify-email, resend, login, logout, session (GET, with CSRF token), password-reset request/confirm, password change (step-up), list/revoke sessions.
5. Outbox writer + worker + email transport + plain-text/HTML templates (escaped).
6. Frontend: register, login, verify-email, forgot/reset password, account/sessions pages, `requireSession` loader, api-client with CSRF header, safe `next` redirect.
7. Audit events for all auth actions.

**Acceptance criteria**

- [x] DB inspection shows no plaintext passwords or tokens: `password_hash` starts with `$argon2id$`, and token columns hold SHA-256 hashes.
- [x] Register/resend/reset-request return identical status and body for existing vs new emails (test).
- [x] Login with a wrong password and with an unknown email returns the same 401 body (test).
- [x] Session cookie has `HttpOnly`, `SameSite=Lax`, `Path=/` (and `Secure` + `__Host-` in prod config) (test).
- [x] Login creates a new session token each time. Password change rotates the session and revokes the others. Reset revokes all (tests).
- [x] Reset token: single use, 30 min expiry, superseded by a newer request (tests).
- [x] Idle and absolute expiry enforced (tests with controlled clock).
- [x] No token or password appears in logs (log-capture test).
- [x] Emails are delivered to Mailpit only after the transaction commits. A forced rollback sends no email (test).

  Evidence for the items above: `apps/api/test/integration/auth.int.test.ts` (register, verification, login, session expiry, logout, audit and logging, production cookie, password reset, `/me/password`, `/me/sessions`), `outbox.int.test.ts` (writer commit/rollback) and `email.int.test.ts`.

- [ ] `localStorage`/`sessionStorage` contain nothing auth-related after login (manual check + lint rule banning their use in `features/auth`). Lint rule ✅ (also bans `globalThis.*Storage` and `document.cookie`). The manual browser check was not run: the owner closed the phase on the lint rule and code review (no storage API is used anywhere in `apps/web`).
- [x] **Argon2 parameters benchmarked** and recorded in `perf/results/argon2-params.md` (developer machine and staging).

**Exercises**

- Measure Argon2 hash time for several `(m, t, p)` combinations and plot time vs memory.
- Explain in your own words why the session token is hashed in the DB, and what an attacker with a DB dump can and cannot do.
- Implement and then _break_ the timing equalization. Measure the difference with a script.

---

## Phase 3 — Security hardening ✅

> **Status:** ✅ closed by the project owner (2026-12-14) after 3b. The owner chose to skip the rest of the hardening for this learning project. Deny-by-default route authorization moved into PR 4a, where it shipped.
>
> | PR  | Scope                                                                                                   | Status                  |
> | --- | ------------------------------------------------------------------------------------------------------- | ----------------------- |
> | 3a  | CSRF: Origin / Fetch Metadata on every write, synchronizer token on authenticated writes; JSON-only     | ✅ Merged (PR #12)      |
> | 3b  | Rate limiting (`@fastify/rate-limit`, Redis store, fail-closed on auth routes), `TRUST_PROXY` on Render | ✅ Merged (PR #13, #14) |
> | 3c  | `@fastify/helmet`, SPA CSP for the production build (deny-by-default authorization moved to 4a)         | ⏭️ Skipped by the owner |
> | 3d  | `test/security/**`, ASVS 5.0 L2 checklist, dependency audit in CI                                       | ⏭️ Skipped by the owner |
>
> **Known issue (3b):** on staging, the per-IP limits do not trigger for requests that come through the Vercel rewrite: the client IP Fastify derives still varies between requests. The per-account limits work. Not investigated further, by the owner's choice.

**Goal:** the layered defences from [SECURITY.md](SECURITY.md), with tests proving them.

**Depends on:** Phase 2.

**Deliverables**

1. CSRF plugin (Fetch Metadata + Origin + synchronizer token + JSON-only).
2. `@fastify/rate-limit` with Redis store and the policy table (fail-closed on auth routes).
3. `@fastify/helmet` headers. SPA CSP defined for the production build (`vite preview` config + proxy config draft).
4. `@fastify/under-pressure` configured. Body limits and timeouts verified.
5. Authorization framework: route `config.auth` declaration, deny-by-default check (a test enumerates all routes and asserts unauthenticated → 401 unless explicitly public), `policies.ts` pattern.
6. Security test suite skeleton (`test/security/**`) with the cases from [SECURITY.md → Security testing](SECURITY.md#security-testing) applicable so far.
7. `docs/asvs-checklist.md`: ASVS 5.0 L2 items relevant to implemented features, each marked met/not met/N/A with evidence.
8. CI: dependency audit + secret scanning (pending approval).

**Acceptance criteria**

- [x] All CSRF test cases pass (missing token, wrong token, foreign Origin, cross-site Fetch-Metadata, text/plain). Evidence: `apps/api/test/unit/csrf.test.ts`, `auth.int.test.ts` → "CSRF defence on real sessions".
- [x] Rate-limit tests pass, including Redis-down fail-closed behaviour for auth routes. Evidence: `apps/api/test/unit/rate-limit.test.ts`, `test/integration/rate-limit.int.test.ts`.
- [x] Every non-public route returns 401 without a session (auto-enumerated test). Evidence: `apps/api/test/integration/route-auth.int.test.ts`, `test/unit/authenticate.test.ts` (shipped in 4a).
- [ ] ⏭️ Skipped (3c): production SPA build loads with the strict CSP and **zero** CSP violations in the browser console.
- [x] A 200 KiB JSON body → 413. A malformed JSON body → 400 envelope. `text/plain` → 415 (also form-urlencoded and multipart). Evidence: `apps/api/test/unit/app.test.ts` → "request validation", `csrf.test.ts`.
- [ ] ⏭️ Skipped (3d): ASVS checklist exists, with evidence links for each "met" item.

**Exercises**

- Build a tiny attacker page on another port that tries a CSRF POST. Observe each defence layer block it by disabling the layers one at a time in a branch.
- Read the OWASP Top 10 (2025) and map each category to a ForgeStack control or a documented gap.

---

## Phase 4 — Core application ✅

> **Status:** ✅ complete (2026-12-14). Split into PRs:
>
> | PR  | Scope                                                                                                                                                   | Status             |
> | --- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
> | 4a  | `projects` and `project_members`, deny-by-default route authentication, `policies.ts`, projects CRUD + archive, members, ownership transfer, IDOR tests | ✅ Merged (PR #15) |
> | 4b  | `tasks`: CRUD, optimistic concurrency, assignee validation, filters, sort, full-text search, keyset pagination                                          | ✅ Merged (PR #16) |
> | 4c  | Notifications (via outbox), dashboard, profile (display name, email change with step-up)                                                                | ✅ Merged (PR #17) |
> | 4d  | Admin: user list, audit log viewer                                                                                                                      | ✅ Merged (PR #18) |
> | 4e  | Frontend: projects, members                                                                                                                             | ✅ Merged (PR #19) |
> | 4f  | Frontend: tasks, notifications, dashboard, admin                                                                                                        | ✅ Merged (PR #20) |
> | 4g  | Close-out: mass assignment on every body, OpenAPI auth requirements and error responses                                                                 | ✅ Merged (PR #21) |

**Goal:** projects, members, tasks, notifications and dashboard with correct RBAC.

**Depends on:** Phase 3 (authorization framework, CSRF, rate limits).

**Deliverables**

1. Tables + indexes: `projects`, `project_members`, `tasks` (with generated `search` tsvector), `notifications` ([ARCHITECTURE.md → Database relationships](ARCHITECTURE.md#database-relationships)).
2. Projects CRUD + archive. Member management (invite an existing user by email; role ≤ own; single-owner invariant; ownership transfer).
3. Tasks CRUD with optimistic concurrency, assignee validation, filters (status, assignee, priority, due range), sort enum, full-text search, keyset pagination.
4. Notifications: created via outbox (task assigned, added to project). List, mark read, mark all read, unread count.
5. Dashboard: counts by status per project, my open tasks, overdue tasks (uncached at first).
6. Admin: user list (paginated), audit log viewer (filters by actor/resource/time).
7. Profile: update display name. Email change with step-up + double confirmation.
8. Frontend: project list/detail, task board/list with filters + infinite/cursor pagination, task editor, members screen, notifications dropdown, dashboard, admin pages. Loading, error and empty states everywhere.

**Acceptance criteria**

- [x] **IDOR matrix test** passes for every project/task/member/notification endpoint × every role (including non-member → 404). Evidence: `test/integration/projects.int.test.ts`, `tasks.int.test.ts`, `notifications.int.test.ts` (another user's notification → 404), `policies.test.ts` in projects and tasks. Admin endpoints (4d) are covered by their own role check.
- [x] Mass assignment attempts rejected (strict schemas) (tests). Evidence: every request body schema is strict, including the auth ones made strict in 4g: `packages/shared/src/request-bodies.test.ts` tries privilege, ownership, identity and bookkeeping fields on all 19 bodies; `apps/api/test/unit/openapi.test.ts` checks that every documented body has `additionalProperties: false`; `apps/api/test/integration/mass-assignment.int.test.ts` attacks register, login, profile, projects and members through the real routes and proves nothing changed; `tasks.int.test.ts` → "mass assignment".
- [x] The last owner cannot be removed or demoted. Admins cannot grant `owner` (tests). Evidence: `projects.int.test.ts` → "roles", "members", "keeps exactly one owner when two transfers race".
- [x] Concurrent edits: a stale `version` → 409 (test). Evidence: `projects.int.test.ts`, `tasks.int.test.ts` → "optimistic concurrency".
- [x] Every list endpoint enforces `limit ≤ 100` and returns `nextCursor`/`hasMore`. Paging through a seeded list returns every row exactly once, with no duplicates or gaps, even with inserts between pages (test). Evidence: `projects.int.test.ts`, `tasks.int.test.ts` (every sort order at page sizes 1, 2, 3 and 100, and an insert between pages), `notifications.int.test.ts`, `admin.int.test.ts` (users and audit log, page size 1 vs 100).
- [x] No N+1: task list with assignee names executes a bounded number of queries regardless of page size (query-count test). Evidence: `tasks.int.test.ts` → "no N+1" (2 queries for 2 or 30 rows).
- [x] Stored XSS payloads render as text in the UI (component test). Evidence: an `<img onerror>` payload in project names and descriptions, member names, task titles and descriptions, notification snapshots, dashboard items, admin user names and audit metadata renders as text with no element created: `projects-pages.test.tsx`, `tasks-pages.test.tsx`, `notifications.test.tsx`, `dashboard.test.tsx`, `admin-pages.test.tsx` in `apps/web/src/features`.
- [x] OpenAPI documents every endpoint with auth requirements and error responses. Evidence: `apps/api/test/unit/openapi.test.ts` builds the full route table and checks that the document lists exactly the routes of `app.routeAuth`, that each `security` matches the enforced requirement (session cookie, plus the CSRF header on writes; none or optional on the reviewed public routes), and that each operation documents 429, 401 when authenticated, 400 and 403 on writes, 400 with parameters, all with the error envelope.

**Exercises**

- Write the task-list query by hand in SQL first, `EXPLAIN` it, then express it in Drizzle and compare the generated SQL.
- Implement offset pagination too, benchmark deep pages vs keyset on the M dataset, and record the results.
- (Advanced) Prototype Postgres Row-Level Security for `tasks` in a branch and write an ADR on whether to adopt it.

---

## UI redesign (between Phases 4 and 5) ✅

> **Status:** ✅ merged (PR #22, 2026-12-14). Requested by the owner before Phase 5. Frontend only: **no new API, no backend change**, and no feature the API cannot back (no workspaces, activity feed, global search or invented metrics).

**Goal:** a consistent, accessible, responsive interface on a small design system, using the existing API.

**Deliverables**

1. Design tokens (CSS variables) for surfaces, text, borders, accent, status and chart colours, in light and dark themes. A theme menu (light / dark / system) applied before the first paint by an external script (CSP). See [DESIGN.md](DESIGN.md).
2. Base components in `apps/web/src/components/ui/`: Button, Badge, Card, Dialog (focus trap), Menu (WAI-ARIA menu button), Tabs, Toast, Skeleton, EmptyState, Avatar, PageHeader.
3. App shell: collapsible sidebar (remembered), mobile drawer, top bar with notifications, theme and search; a command menu (Ctrl/⌘+K) for navigation and actions only.
4. Redesigned auth pages with a live password checklist, a "session ended" notice after a 401, and 404 and 403 pages.
5. Dashboard with stat tiles from real data, per-project status bars (validated palette, legend, table) and recent notifications.
6. Projects as cards with a create dialog; project detail with tabs (tasks, members, settings).
7. Task board with drag and drop between columns (`PATCH {status, version}`, 409 handled) and a keyboard "Move" menu; task page with a properties panel.
8. Settings: profile (display name), email change with step-up, and the missing `/confirm-email-change` page for the link the API already sends.

**Acceptance criteria**

- [x] No API or backend file changes; no new endpoint is called. Evidence: the PR diff touches only `apps/web`, docs and lint config.
- [x] New dependencies limited to the approved `lucide-react` and `@fontsource-variable/inter` (STACK.md §2.3).
- [x] CSP unchanged (`script-src 'self'; style-src 'self'; font-src 'self'`): no inline script, fonts self-hosted.
- [x] Text colour pairs meet WCAG 2.2 AA (4.5:1) in both themes; the chart palette is checked for colour-vision deficiency and always comes with labels and a table. Evidence: [DESIGN.md → Colour](DESIGN.md#colour).
- [x] Keyboard: dialogs trap focus and restore it, Escape closes menus and dialogs, the board has a keyboard alternative to dragging. Evidence: `app-shell.test.tsx`, `tasks-pages.test.tsx` → "moves a card from the keyboard menu".
- [x] Drag and drop sends the card's `version`; a 409 is reported and the board refreshed (tests in `tasks-pages.test.tsx`).
- [x] Profile update, email change with step-up, the email-change confirmation and the session-expired handling are tested (`settings.test.tsx`, `auth-pages.test.tsx`).
- [x] Bundle measured before and after: [perf/results/ui-redesign-bundle.md](../perf/results/ui-redesign-bundle.md).
- [x] Every existing test still passes, updated only where the markup moved (dialogs, tabs).

---

## Phase 5 — Performance 🟡

> **Status:** in progress. Split into PRs:
>
> | PR  | Scope                                                                                            | Status       |
> | --- | ------------------------------------------------------------------------------------------------ | ------------ |
> | 5a  | Deterministic seed (XS/S/M/L), k6 scenarios, load-test workflow, CI smoke, **uncached baseline** | 🟡 In review |
> | 5b  | `pg_stat_statements` review, indexes with `EXPLAIN (ANALYZE, BUFFERS)` evidence                  | 📋           |
> | 5c  | Redis caches (permissions, task lists, dashboard), single-flight, fail-open, invalidation tests  | 📋           |
> | 5d  | Pool sizing, `fast-json-stringify` on hot routes, compression                                    | 📋           |
> | 5e  | Re-run the same scenarios, before/after comparison                                               | 📋           |
>
> Environment: GitHub Actions runner (owner's decision, 2026-12-14), dataset M, three runs per scenario. See [PERFORMANCE.md → Running the load tests](PERFORMANCE.md#running-the-load-tests).

**Goal:** measured, evidence-based optimization.

**Depends on:** Phase 4 (realistic endpoints). The seed + k6 smoke from Phase 6 can be started here.

**Deliverables**

1. Seed (XS/S/M/L datasets, deterministic): `apps/api/scripts/perf-seed.ts` ✅ (5a).
2. **Baseline** k6 runs (read-heavy, write-heavy, db-heavy) **before** any caching, recorded in `perf/results/` ✅ (5a, [record](../perf/results/2026-12-14-baseline.md)).
3. `pg_stat_statements` review. Index adjustments with `EXPLAIN (ANALYZE, BUFFERS)` evidence.
4. Redis caching: session lookup cache, permission cache, version-keyed task-list cache, dashboard cache. Single-flight, TTL jitter, hit/miss metrics, fail-open fallback.
5. Invalidation correctness tests (write → next read reflects the change. Membership removal → access lost immediately).
6. Pool sizing experiment (pool sizes 5/10/20/40 vs p95) recorded.
7. `fast-json-stringify` path for the 2–3 hottest responses. Compression experiment. Results recorded.
8. Re-run the scenarios after the changes. Write a before/after comparison.

**Acceptance criteria**

- [ ] Baseline and post-optimization results exist for the same scenarios, environment and dataset.
- [ ] Every cache added has a measured benefit (hit ratio and latency delta) recorded. Caches without benefit are removed.
- [ ] Redis stopped mid-test → API keeps serving reads from Postgres (latency rises, error rate stays < 1 %, excluding fail-closed auth).
- [ ] Removing a project member revokes access on the very next request despite caching (test).
- [ ] Each added index is justified by a recorded plan. No unused indexes remain on hot tables.

**Exercises**

- Cause a cache stampede deliberately (expire a hot key under load) and observe DB load with and without single-flight.
- Compare Zod serializer vs `fast-json-stringify` for a 100-item list with autocannon.
- Read about Little's law and predict the pool size, then verify experimentally.

---

## Phase 6 — Quality & observability

**Goal:** confidence through comprehensive tests, load tests and visibility.

**Depends on:** Phases 4–5.

**Deliverables**

1. Coverage gaps closed (targets in [STACK.md §15](../STACK.md#15-testing-strategy)). Security test suite complete per [SECURITY.md](SECURITY.md#security-testing).
2. Full k6 suite: smoke (CI with thresholds), read-heavy, write-heavy, db-heavy, cache hit/miss, auth, stress/spike, soak.
3. OpenTelemetry: NodeSDK bootstrap, `@fastify/otel`, pg/ioredis/http/pino/runtime instrumentations, OTLP exporter, trace IDs in logs, custom metrics (cache, pool, outbox, rate limits).
4. Local observability stack (Compose profile `observability`), dashboards and alert rules from [PERFORMANCE.md → Monitoring](PERFORMANCE.md#monitoring).
5. Optional: Playwright E2E for critical journeys. ZAP baseline scan.
6. Performance targets table updated with **measured** values and links.

**Acceptance criteria**

- [ ] One trace for a task update shows proxy/API → pg → redis spans with correct parent/child relations, and the log line carries the same `traceId`.
- [ ] Dashboards show RPS, p95/p99, error rate, event-loop delay, pool waiting and cache hit ratio during a k6 run.
- [ ] Soak test (≥ 1 h) shows no unbounded memory growth (RSS trend documented).
- [ ] Stress test shows graceful degradation (429/503 shedding) rather than timeouts/crashes, and recovery after the spike.
- [ ] PERFORMANCE.md targets are either met (with evidence) or revised with a written explanation.

**Exercises**

- Introduce a deliberate N+1 in a branch and find it using only traces.
- Block the event loop for 200 ms in a handler and observe it in the event-loop delay histogram.

---

## Phase 7 — Production readiness

**Goal:** a deployable, hardened, HTTPS-enabled release on a single host (or a small cloud setup).

**Depends on:** Phase 6, reverse-proxy approval.

**Deliverables**

1. Production Dockerfiles: multi-stage, same libc build→runtime, non-root, read-only FS, minimal runtime image, pinned digests, image scanning in CI.
2. `docker-compose.prod.yml`: proxy (TLS, static SPA, CSP, HSTS), api ×2, worker, migrate job, postgres, redis on an internal network with **no published DB/Redis ports**, resource limits, restart policies, healthchecks.
3. Secrets via Docker secrets / `*_FILE`. Separate prod credentials. Rotation runbook rehearsed.
4. Postgres TLS (if remote), `scram-sha-256`, backups + **restore drill**, WAL/PITR plan.
5. Redis ACLs, `maxmemory` + `volatile-lru`, eviction alert.
6. CD workflow: build → scan → push image (SHA tag) → run migrations → deploy → smoke test → rollback on failure.
7. Incident runbooks from [SECURITY.md](SECURITY.md#incident-response-basics) tested.

**Acceptance criteria**

- [ ] Mozilla Observatory / securityheaders-style check passes (A grade or documented exceptions). SSL Labs grade A for TLS.
- [ ] An external port scan of the host shows only 80/443 open.
- [ ] A container runs as non-root. Attempting to write to the root FS fails.
- [ ] Restore from backup into a fresh instance succeeds and is documented with timing (RTO/RPO measured).
- [ ] Zero-downtime deploy demonstrated (k6 smoke running during deploy shows no 5xx spikes beyond the threshold).
- [ ] Rotating the DB password with the runbook causes no outage.

**Exercises**

- Run a "game day": leak a fake secret into a branch and follow the incident playbook end to end.
- Compare Caddy and nginx configs for the same security headers.

---

## Phase 8 — MFA (optional)

**Goal:** optional TOTP-based multi-factor authentication, with passkeys as a stretch goal.

**Depends on:** Phase 7 (secret management for the encryption key). Approval of `otplib`.

**Acceptance criteria (summary)**

- [ ] TOTP enrolment with QR code. Secret encrypted at rest. 10 hashed recovery codes.
- [ ] Login requires the second factor when enabled, using an intermediate "MFA pending" state that is **not** a full session.
- [ ] MFA verification rate-limited. Enable/disable requires step-up and rotates the session. Audit + email notice.

---

## Suggested backlog of further exercises (post-roadmap)

- Idempotency keys for `POST` creates.
- Real-time task updates via SSE + Redis pub/sub.
- Organizations / multi-tenancy with RLS.
- File attachments to S3-compatible storage (MinIO in dev) with the upload controls.
- Drizzle 1.0 migration and PostgreSQL 19 upgrade, each with an ADR and before/after benchmarks.
- TypeScript 7 adoption once `typescript-eslint` supports it.
