# ForgeStack — Architecture

|                   |                                                                    |
| ----------------- | ------------------------------------------------------------------ |
| **Status**        | 📋 Proposed design. **Nothing described here is implemented yet.** |
| **Last reviewed** | 2026-12-09                                                         |
| **Parent**        | [STACK.md](../STACK.md) (authoritative on technology choices)      |

## Contents

1. [System architecture diagram](#system-architecture-diagram)
2. [Component responsibilities](#component-responsibilities)
3. [Module map and dependency boundaries](#module-map-and-dependency-boundaries)
4. [Request lifecycle](#request-lifecycle)
5. [Data flow](#data-flow)
6. [Authentication flow](#authentication-flow)
7. [Authorization model](#authorization-model)
8. [Database relationships](#database-relationships)
9. [Asynchronous work: the outbox](#asynchronous-work-the-outbox)
10. [Evolution path](#evolution-path)

---

## System architecture diagram

```mermaid
flowchart LR
  subgraph Client
    B[Browser<br/>React SPA]
  end

  subgraph Edge["Edge (public)"]
    P[Reverse proxy<br/>TLS · static files · CSP for SPA]
  end

  subgraph Private["Private network (no public ports)"]
    A1[Fastify API #1]
    A2[Fastify API #2]
    W[Outbox worker]
    PG[(PostgreSQL 18<br/>source of truth)]
    R[(Redis 8<br/>cache · rate limits)]
    OC[OTel Collector]
  end

  SMTP[(SMTP provider<br/>Mailpit in dev)]

  B -- "HTTPS (same origin)" --> P
  P -- "/ → static" --> B
  P -- "/api/*" --> A1 & A2
  A1 & A2 --> PG
  A1 & A2 --> R
  W --> PG
  W --> SMTP
  A1 & A2 & W -. OTLP .-> OC
```

ASCII fallback:

```text
Browser ──HTTPS──▶ Proxy ──/api──▶ Fastify API (×N, stateless) ──▶ PostgreSQL
                     │                         └────────────────▶ Redis
                     └──/──▶ static SPA files
Outbox worker ──▶ PostgreSQL (claims jobs) ──▶ SMTP
All Node processes ──OTLP──▶ OpenTelemetry Collector ──▶ metrics / traces / logs backends
```

**Key properties**

- **Stateless API processes.** All state lives in PostgreSQL (authoritative) or Redis (disposable), so replicas can be added freely.
- **One codebase, two entrypoints:** `server.ts` (HTTP) and `worker.ts` (outbox processor). They share modules and infrastructure.
- **Same origin** for SPA and API (see [STACK.md §11.1](../STACK.md#111-deployment-topology-decision-same-origin)).

---

## Component responsibilities

| Component                    | Responsibilities                                                                                                                                                                                        | Explicitly NOT responsible for                                                       |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| **React SPA** (`apps/web`)   | Rendering, routing, forms with client-side Zod validation, calling the API, caching server state (TanStack Query), loading/error/empty states, accessibility                                            | Authorization decisions (UI hiding is cosmetic), storing credentials, business rules |
| **Reverse proxy**            | TLS termination, HTTP→HTTPS, HSTS, serving hashed static assets with long cache, `index.html` with `no-cache` and the SPA's CSP, routing `/api/*`, upstream timeouts, coarse body-size cap, access logs | Application auth, business logic                                                     |
| **Fastify API** (`apps/api`) | Validation, authentication, authorization, business logic, transactions, cache management, rate limiting, audit logging, outbox writes, security headers on API responses, OpenAPI                      | Serving the SPA, sending email synchronously                                         |
| **Outbox worker**            | Claiming and executing pending outbox jobs (emails, notifications fan-out), retries with backoff, dead-lettering                                                                                        | Handling HTTP traffic                                                                |
| **PostgreSQL**               | Persistent business data, sessions, tokens (hashed), audit logs, outbox, relational integrity, constraints                                                                                              | Caching                                                                              |
| **Redis**                    | Session-lookup cache, permission cache, response/aggregate cache, rate-limit counters, short locks                                                                                                      | Any data that cannot be lost                                                         |
| **OTel Collector**           | Receiving OTLP, batching, tail sampling, exporting to backends                                                                                                                                          | —                                                                                    |
| **`packages/shared`**        | Zod schemas, DTO types, error codes, enums (task status, roles), constants (pagination limits)                                                                                                          | Runtime I/O, Node- or DOM-specific code                                              |

---

## Module map and dependency boundaries

```mermaid
flowchart TD
  auth --> users
  projects --> users
  tasks --> projects
  tasks --> users
  notifications --> users
  projects -. "enqueue (outbox)" .-> notifications
  tasks -. "enqueue (outbox)" .-> notifications
  dashboard --> projects
  admin --> users
  admin --> audit
  dashboard --> tasks
  auth --> audit
  users --> audit
  projects --> audit
  tasks --> audit
  subgraph infra[infrastructure]
    db[database]
    redis
    outbox
    email
    logging
    telemetry
  end
```

| Module          | Owns tables                                                                               | Public API (`index.ts`) examples                                                            |
| --------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `auth`          | `sessions`, `email_verification_tokens`, `password_reset_tokens`, `email_change_tokens`   | `authenticateRequest(token)`, `revokeAllSessions(userId)`, `rotateSession(...)`             |
| `users`         | `users`                                                                                   | `getUserById`, `getUsersByIds` (batch), `updateProfile`                                     |
| `projects`      | `projects`, `project_members`                                                             | `getMembership(userId, projectId)`, `assertProjectPermission(actor, projectId, permission)` |
| `tasks`         | `tasks`                                                                                   | `countTasksByStatus(projectIds)` (for dashboard)                                            |
| `notifications` | `notifications`                                                                           | `enqueueNotification(tx, event)` (an outbox job; the worker writes the row)                 |
| `dashboard`     | — (read model: `dashboard/repository.ts` reads `projects`, `project_members` and `tasks`) | —                                                                                           |
| `audit`         | `audit_logs`                                                                              | `recordAuditEvent(tx, event)`, `listAuditLogs(filters)` (admin reader)                      |
| `admin`         | — (routes only)                                                                           | — (uses `users.listUsersForAdmin` and `audit.listAuditLogs`)                                |

Rules (from [STACK.md §6.1](../STACK.md#61-module-boundaries-api)): modules talk only through `index.ts`, there are no cycles, infrastructure never imports modules, and cross-module side effects go through the outbox.

---

## Request lifecycle

Fastify lifecycle hooks, in order, for an authenticated state-changing request such as `PATCH /api/v1/tasks/:taskId`:

```text
 1. TCP/TLS at proxy → proxy adds X-Forwarded-For, X-Request-Id → forwards to API
 2. onRequest   request-context: assign reqId, start timer, OTel span already active (@fastify/otel)
 3. onRequest   rate-limit: global per-IP check (Redis)                 → 429
 4. onRequest   under-pressure: event-loop/heap check                   → 503
 5. onRequest   csrf (global): method ∉ {GET,HEAD,OPTIONS} → check Sec-Fetch-Site/Origin → 403
 6. onRequest   authenticate (route hook, added to every /api/v1 route unless config.auth
                is 'none' | 'optional'): read cookie → sha256 → Redis sess:* → (miss) Postgres
                → attach request.session = { id, userId, role, csrfHash, … }    → 401
                → unsafe method: compare X-CSRF-Token with csrfHash (timing-safe) → 403
                → per-user write limit                                         → 429
                Runs before body parsing, so an anonymous caller never reaches validation.
 7. preParsing  body size limit (bodyLimit)                              → 413
 8. preValidation  content-type must be application/json                → 415
 9. validation  Zod: params, querystring, body                           → 400
10. preHandler  route-level extras, e.g. requireStepUp (403 REAUTH_REQUIRED) on project delete
11. handler     → service.updateTask(actor, taskId, input)
                  BEGIN
                    SELECT … FROM tasks t JOIN project_members m
                      ON m.project_id = t.project_id AND m.user_id = $actor
                      WHERE t.id = $taskId FOR UPDATE            (scoped fetch: IDOR-safe; 404 if no row)
                    policies.canEditTask(actor, membership, task) (403 / 404)
                    UPDATE tasks SET … , version = version + 1 WHERE id = $1 AND version = $expected
                                                                  (409 on 0 rows)
                    audit.record(tx, {...}); outbox.enqueue(tx, 'notify.task_updated', …)
                  COMMIT
                  after commit: INCR ver:proj:{projectId}   (cache invalidation, best effort)
12. preSerialization  wrap in { success, data }
13. serialization     response schema → strips unknown fields
14. onSend      security headers (helmet), Cache-Control: private, no-store, x-request-id
15. onResponse  log line { reqId, route, statusCode, responseTime, userId }, metrics recorded
16. onError / setErrorHandler: AppError → mapped envelope; ZodError → 400; unknown → 500 generic + log stack
```

Timeouts in force: proxy upstream timeout > Fastify `requestTimeout` (15 s) > Postgres `statement_timeout` (5 s) > Redis `commandTimeout` (200 ms).

---

## Data flow

### Read path with cache-aside (task list)

```mermaid
sequenceDiagram
  participant W as SPA (TanStack Query)
  participant A as API
  participant R as Redis
  participant D as PostgreSQL
  W->>A: GET /api/v1/projects/{id}/tasks?status=open&limit=20
  A->>A: authenticate + validate
  A->>R: GET perm:{user}:{project}
  alt miss
    A->>D: SELECT role FROM project_members WHERE …
    A->>R: SET perm:… EX 60
  end
  A->>R: GET ver:proj:{id}  → v
  A->>R: GET cache:proj:{id}:v{v}:tasks:{hash(query)}
  alt hit
    R-->>A: cached page
  else miss
    A->>D: keyset query (indexed)
    A->>R: SET … EX 30±jitter
  end
  A-->>W: 200 { success, data, meta.pagination }
```

### Write path (create task → notify assignee)

1. `POST /projects/{id}/tasks` → validate → authorize (`member+`) inside a transaction.
2. `INSERT tasks`, `INSERT audit_logs`, `INSERT outbox(type='notification.task_assigned')`, all in **one transaction**.
3. After commit: `INCR ver:proj:{id}` (invalidates every cached list variant for that project). The dashboard version for affected users is bumped the same way.
4. The worker claims the outbox row → inserts `notifications` row (and optionally an email job) → marks done.
5. The SPA invalidates `['projects', id, 'tasks']` query keys on mutation success.

---

## Authentication flow

### Registration + email verification

```mermaid
sequenceDiagram
  participant U as Browser
  participant A as API
  participant D as PostgreSQL
  participant O as Outbox worker
  U->>A: POST /auth/register {email, password, displayName}
  A->>A: rate limit (IP) · validate · normalize email · password policy
  A->>D: SELECT id FROM users WHERE email = $1
  alt new email
    A->>A: argon2id hash
    A->>D: BEGIN; INSERT user(email_verified_at NULL);<br/>INSERT outbox(send_verification_email {userId}); COMMIT
  else email already registered
    A->>A: argon2id hash of dummy (equalize timing)
    A->>D: INSERT outbox: verified → "account exists" notice email;<br/>unverified → send_verification_email again
  end
  A-->>U: 202 "If the address can be used, we sent an email" (identical response)
  O->>D: INSERT verification token (sha256), superseding older unused ones
  O->>O: send email with link /verify-email#token=… (fragment; token only in memory, ADR 0002)
  U->>A: POST /auth/verify-email {token}
  A->>D: UPDATE tokens SET used_at=now() WHERE token_hash=sha256($t) AND used_at IS NULL AND expires_at>now() RETURNING user_id
  A->>D: UPDATE users SET email_verified_at=now()
  A-->>U: 200
```

### Login

```mermaid
sequenceDiagram
  participant U as Browser
  participant A as API
  participant R as Redis
  participant D as PostgreSQL
  U->>A: POST /auth/login {email, password}
  A->>R: rate limit: per-IP and per-sha256(email)
  A->>D: SELECT id, password_hash, status FROM users WHERE email=$1
  A->>A: argon2.verify (dummy hash if no user → constant work)
  alt invalid
    A-->>U: 401 INVALID_CREDENTIALS (generic)
  else valid (and email verified, account active)
    A->>A: needsRehash? → rehash + UPDATE
    A->>D: INSERT sessions(token_hash, csrf_hash, user_id, ua, ip, expires_at)
    A->>D: INSERT audit_logs(login.success)
    A-->>U: 200 + Set-Cookie __Host-fs_sid=…; HttpOnly; Secure; SameSite=Lax; Path=/
  end
  U->>A: GET /auth/session
  A-->>U: { user, csrfToken }   (token kept in memory by SPA)
```

Unverified email on login: return the same generic 401, or a distinct `EMAIL_NOT_VERIFIED` **only after** the password was verified correctly. The second option does not leak existence to someone without the password. Decision: distinct code after successful password verification.

### Password reset

1. `POST /auth/password-reset/request {email}` always returns `202` with the same body. If the user exists, enqueue a reset-email job (`{ userId }`). The worker invalidates previous unused tokens, creates a new token (32 random bytes, stores `sha256`, expiry **30 min**) and sends the email. The plaintext token is never stored, not even in the outbox ([ADR 0002](adr/0002-email-tokens-created-by-the-worker.md)).
2. `POST /auth/password-reset/confirm {token, newPassword}`: in one transaction, consume the token (`used_at`), set the new hash, **delete all sessions of the user**, and write an audit entry. Enqueue a "your password was changed" notification email.
3. The user must log in again (no auto-login after reset, which keeps the flow simple and avoids session fixation edge cases).

### Logout and session management

- `POST /auth/logout`: delete the current session row and cache entry, clear the cookie (`Max-Age=0`).
- `GET /me/sessions`: list sessions (created, last seen, coarse UA, IP prefix). Never return token hashes.
- `DELETE /me/sessions/{id}`: revoke one session (step-up required if it is not the current one).
- `POST /me/sessions/revoke-others`: log out everywhere else.

---

## Authorization model

Two layers:

1. **Global role** (`users.role`): `user` | `admin` | `super_admin`. `super_admin` has every `admin` permission (check with `hasAdminAccess(role)` from `@forgestack/shared`); super-admin-only features may be added later. It is never granted over HTTP: only the operator command `admin:super-admin` sets it (audited). Admins can access the admin user list and audit log viewer. Admin does **not** implicitly grant access to project content (least privilege). A separate, audited "support access" feature would be required for that.
2. **Project role** (`project_members.role`):

| Permission                  | owner | admin | member | viewer |
| --------------------------- | :---: | :---: | :----: | :----: |
| View project & tasks        |   ✔   |   ✔   |   ✔    |   ✔    |
| Create/edit tasks           |   ✔   |   ✔   |   ✔    |   —    |
| Delete any task             |   ✔   |   ✔   |   —    |   —    |
| Delete own task             |   ✔   |   ✔   |   ✔    |   —    |
| Manage members (≤ own role) |   ✔   |   ✔   |   —    |   —    |
| Edit project settings       |   ✔   |   ✔   |   —    |   —    |
| Archive / delete project    |   ✔   |   —   |   —    |   —    |
| Transfer ownership          |   ✔   |   —   |   —    |   —    |

Implementation:

- **Authentication is deny-by-default** (`plugins/authenticate.ts`): every route under `/api/v1` registered after the plugin gets `authenticate` as its first `onRequest` hook, unless it declares `config: { auth: 'none' }` (public) or `'optional'` (the handler checks itself). The plugin records each route's requirement in `app.routeAuth`, and `test/integration/route-auth.int.test.ts` compares the public ones with a reviewed list and calls every other route anonymously (401).
- `modules/projects/policies.ts` holds pure functions: `can(role, action)` for the matrix above and `canManageMember(actor, target, newRole?)` for "≤ own role" (the owner is never managed; ownership moves only by transfer). Both are unit-tested as a full matrix.
- Data access is always **scoped**: queries join `project_members` on the actor. An absent membership yields **404**, not 403. Check order in the service: membership (404) → permission (403) → archived (422) → target member (404) → business rules (422/409).
- Membership changes run in a transaction that first row-locks the project (`SELECT … FOR UPDATE` in its own statement), then re-reads the actor's membership with a fresh snapshot. Concurrent transfers therefore serialize: the second one sees that its actor is no longer the owner (403).
- An archived project is read-only (422 `BUSINESS_RULE_VIOLATION`) except for restore, delete and leaving. Project writes carry the `version` the client last saw (409 `VERSION_CONFLICT` when stale). Deleting a project needs a recent step-up (`app.requireStepUp`, 10 min).
- **Admin (Phase 4d)**, under `/api/v1/admin`: every route needs a session (deny-by-default) and a global role with `hasAdminAccess` (`admin` or `super_admin`), else 403. The role comes from the session lookup, so a role change applies within the session cache TTL (60 s). `GET /users` (search in email or name with LIKE wildcards escaped, role and status filters, newest first, keyset on id). `GET /audit-logs` (filters: actor, action exact or prefix ending in `.`, resource type + id, `from` inclusive / `to` exclusive; newest first, keyset on (created_at, id) with an index per filter). Audit timestamps come from Postgres with microseconds, so the API returns and the cursor carries them as text; a JS `Date` would truncate them and skip rows. Every admin read writes `admin.user.list` / `admin.audit.list` with the names of the filters used, never their values. Admins see accounts and the audit trail, not project content.
- Task endpoints (Phase 4b): `GET|POST /api/v1/projects/:projectId/tasks`, `GET|PATCH|DELETE /api/v1/tasks/:taskId`. Members, admins and owners create and edit any task; viewers read; members delete only the tasks they created. The single-task read joins `project_members` on the caller, so it is the only path to a task.
- The assignee must be a member of the project, enforced in the database by a composite foreign key `(project_id, assignee_id) → project_members (project_id, user_id) ON DELETE SET NULL (assignee_id)`: a member who leaves is unassigned from that project's tasks automatically. The service checks first to answer 422 rather than a constraint error, and maps a lost race (FK violation) to the same 422.
- Task list: filters `status` (comma list), `assigneeId` (or `none`), `priority`, `dueFrom`/`dueTo`, `q` (`websearch_to_tsquery('simple', …)` on the generated `search` column, GIN index); `sort` ∈ `-createdAt` (default), `createdAt`, `dueDate`, `-dueDate`, `priority`, `-priority`, mapped to fixed SQL. Keyset pagination on (sort value, id) with row comparisons; tasks without a due date come last in both due-date orders. The cursor carries its sort order and is rejected (400 `INVALID_CURSOR`) under another one. List items omit the description; the assignee's name comes from the same query (no N+1).
- Project endpoints (Phase 4a), under `/api/v1/projects`: `POST /`, `GET /` (mine, by status, keyset on id), `GET|PATCH|DELETE /:projectId`, `POST /:projectId/archive|restore|transfer-ownership`, `GET|POST /:projectId/members` (keyset on join time + user id; emails only for owners and admins), `PATCH|DELETE /:projectId/members/:userId` (a member can remove themselves to leave; the owner cannot).
- **Project pages (Phase 4e)**, `apps/web/src/features/projects`: `/projects` (active / archived tabs, cursor "Load more", create) and `/projects/:projectId` (details, members, owner actions), both behind the `requireSession` loader. `permissions.ts` mirrors the matrix above only to hide controls that would fail; the API still decides. Edits send the loaded `version`; on 409 the page keeps the user's edits, reloads the project and explains that saving again overwrites. Deleting answers `REAUTH_REQUIRED` without a recent step-up, so the page shows `StepUpForm` and retries. Destructive actions ask once more inline (`ConfirmButton`). Every list, detail and mutation has loading, error (with request id) and empty states; all user content renders as React text.
- **Task, notification, dashboard and admin pages (Phase 4f)**, `apps/web/src/features/{tasks,notifications,dashboard,admin}`. The project page lists tasks as a list or a board (the loaded pages grouped by status), with filters and sort kept in the URL and checked with the shared `listTasksQuerySchema` before any request (an invalid hand-edited URL shows a message, not a 400). `/tasks/:taskId` edits a task with the same version-conflict flow as projects; delete is offered to owners, admins and the task's author; viewers and archived projects get a read-only view. The header bell polls `/notifications/unread-count` every 60 s (paused in background tabs), opens the feed, marks an item read when it is opened and links to its task or project. `/dashboard` shows overdue and open tasks and counts per project. `/admin/users` and `/admin/audit-logs` sit behind the `requireAdmin` loader (UX only; the API answers 403) with URL filters checked against the admin schemas; audit metadata is shown as JSON text. Notification text is built from the snapshot names and rendered as React text.
- Invariants are enforced in the DB as well as in code: exactly one `owner` per project (partial unique index `WHERE role='owner'`), and the assignee must be a member (checked in the service inside the transaction).

---

## Database relationships

```mermaid
erDiagram
  users ||--o{ sessions : has
  users ||--o{ email_verification_tokens : has
  users ||--o{ password_reset_tokens : has
  users ||--o{ project_members : "is member"
  projects ||--o{ project_members : has
  projects ||--o{ tasks : contains
  users ||--o{ tasks : "created_by"
  users |o--o{ tasks : "assignee"
  users ||--o{ notifications : receives
  users |o--o{ audit_logs : "actor"
  outbox

  users {
    uuid id PK "uuidv7()"
    text email UK "lower-cased"
    text password_hash "argon2id PHC"
    text display_name
    text role "user|admin|super_admin"
    text status "active|locked|disabled"
    timestamptz email_verified_at
    timestamptz created_at
    timestamptz updated_at
  }
  sessions {
    uuid id PK
    bytea token_hash UK "sha256"
    bytea csrf_hash
    uuid user_id FK
    text user_agent
    inet ip
    timestamptz created_at
    timestamptz last_seen_at
    timestamptz idle_expires_at
    timestamptz absolute_expires_at
    timestamptz reauthenticated_at
  }
  email_verification_tokens {
    uuid id PK
    uuid user_id FK
    bytea token_hash UK
    timestamptz expires_at
    timestamptz used_at
  }
  password_reset_tokens {
    uuid id PK
    uuid user_id FK
    bytea token_hash UK
    timestamptz expires_at
    timestamptz used_at
  }
  projects {
    uuid id PK
    text name
    text description
    text status "active|archived"
    int version
    timestamptz created_at
    timestamptz updated_at
  }
  project_members {
    uuid project_id PK, FK
    uuid user_id PK, FK
    text role "owner|admin|member|viewer"
    timestamptz created_at
  }
  tasks {
    uuid id PK
    uuid project_id FK
    text title
    text description
    text status "todo|in_progress|done|cancelled"
    smallint priority "0-3"
    uuid assignee_id FK "nullable"
    uuid created_by FK "nullable, SET NULL"
    date due_date
    int version
    tsvector search "generated"
    timestamptz created_at
    timestamptz updated_at
  }
  notifications {
    uuid id PK
    uuid user_id FK
    text type
    jsonb payload "bounded size"
    timestamptz read_at
    timestamptz created_at
  }
  audit_logs {
    uuid id PK
    uuid actor_id FK "nullable"
    text action "e.g. auth.login.success"
    text resource_type
    uuid resource_id
    jsonb metadata "no secrets"
    inet ip
    text request_id
    timestamptz created_at
  }
  outbox {
    bigint id PK "identity"
    text type
    jsonb payload
    text status "pending|processing|done|dead"
    int attempts
    timestamptz available_at
    timestamptz locked_until
    text last_error
    timestamptz created_at
  }
```

**Integrity rules**

- `ON DELETE CASCADE`: `sessions`, tokens, `project_members`, `notifications` → when a user/project is deleted. `tasks.project_id` cascades. `tasks.assignee_id` → `SET NULL`. `audit_logs.actor_id` → `SET NULL` (audit survives user deletion).
- `CHECK` constraints for enums (text + `CHECK`, rather than PG `ENUM` types, which are easier to evolve), `priority BETWEEN 0 AND 3`, and `char_length(title) BETWEEN 1 AND 200`.
- `audit_logs` is append-only through grants (app role has `INSERT, SELECT` only).

Index plan: [PERFORMANCE.md → Database optimization](PERFORMANCE.md#database-optimization).

---

## Asynchronous work: the outbox

Why: an email or notification must be sent **if and only if** the business transaction committed. Calling SMTP inside the request either slows the response or loses messages on crash.

```text
Request tx: INSERT business rows + INSERT outbox row  → COMMIT
Worker loop (every 1 s, or LISTEN/NOTIFY wake-up):
  BEGIN
  SELECT id, type, payload FROM outbox
   WHERE status='pending' AND available_at <= now()
   ORDER BY id LIMIT 20
   FOR UPDATE SKIP LOCKED;          -- multiple workers safe
  UPDATE … SET status='processing', locked_until = now() + interval '60 s'
  COMMIT
  for each: execute handler (idempotent!) → status='done'
            on error: attempts+1, available_at = now() + backoff(attempts) (exp + jitter)
            attempts ≥ 8 → status='dead' + error log/alert
  Reaper: rows stuck in 'processing' past locked_until → back to 'pending'
```

Handlers must be **idempotent** because delivery is at-least-once. Done rows are pruned after 7 days.

**Implementation (Phase 2a):** [`infrastructure/outbox/`](../apps/api/src/infrastructure/outbox/) (writer + worker), job types mapped to handlers in [`outbox-handlers.ts`](../apps/api/src/outbox-handlers.ts). Rules:

- Payloads never contain secrets (tokens, passwords). Emails with a token link are produced by a handler that creates the token itself ([ADR 0002](adr/0002-email-tokens-created-by-the-worker.md)).
- A handler throws `PermanentJobError` when retrying cannot help (invalid payload): the job goes `dead` immediately. Unknown job types also go `dead`.
- Each handler has a 30 s budget inside a 60 s lease. Attempts back off exponentially from 5 s (±20 % jitter, capped at 1 h); after 8 attempts the job is `dead`.
- On shutdown the worker aborts the handler in progress and returns unstarted jobs to the queue without counting an attempt.
- In staging the worker runs inside the API process ([ADR 0001](adr/0001-in-process-outbox-worker-in-staging.md)).

**Notifications (Phase 4c).** Producers call `enqueueNotification(tx, event)` in their own transaction: adding a member (`project.member_added`) and assigning a task to someone else, at creation or by reassignment (`task.assigned`; assigning yourself notifies nobody). The job carries a random `eventId` and a snapshot of names (project, task title, actor); the `notifications.create` handler inserts the row with `ON CONFLICT (event_id, user_id) DO NOTHING`, so a redelivered job adds nothing. A recipient whose account is gone is skipped. The API under `/api/v1/notifications` is keyed by the session's user id only: the feed (keyset on created_at, id; `?unread=true`), `/unread-count` (counted up to 1000 on the partial unread index), `POST /:id/read` (idempotent; another user's id → 404) and `POST /read-all`.

**Dashboard (Phase 4c).** `GET /api/v1/dashboard` returns task counts by status for the caller's 20 most recent active projects (one grouped query), and the caller's open tasks (`todo`, `in_progress`) and overdue ones (due before today, UTC) across their active projects: 10 items each, soonest due first, with totals counted up to 1000. Six bounded queries, uncached until measurements justify a cache. Assigned tasks need no membership join: the assignee foreign key guarantees membership.

---

## Evolution path

The architecture leaves room for growth without a rewrite:

| Future need                   | Path                                                                                                                                                                                                                         |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Organizations / multi-tenancy | Add `organizations` + `organization_members`, add `organization_id` to `projects`, add the tenant to every scoped query. Postgres Row-Level Security as defence in depth (requires `SET LOCAL app.user_id` per transaction). |
| Real-time updates             | SSE endpoint + Redis pub/sub fan-out across replicas.                                                                                                                                                                        |
| Heavy background jobs         | Outbox stays the source of reliability. BullMQ ❓ only if throughput needs it.                                                                                                                                               |
| Attachments                   | Object storage (S3-compatible) with pre-signed URLs, following the controls in [SECURITY.md](SECURITY.md#malicious-file-uploads).                                                                                            |
| Extracting a service          | A module with a clean `index.ts`, its own tables and outbox-based events is already shaped for extraction. Extract only with measured need.                                                                                  |
| Different product domain      | `auth`, `users`, `audit`, `notifications` and infrastructure are domain-agnostic. Replace `projects`/`tasks`/`dashboard`.                                                                                                    |
