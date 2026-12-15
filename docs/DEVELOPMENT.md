# ForgeStack: Developer guide (how the project is configured)

|                   |                                                                                                    |
| ----------------- | -------------------------------------------------------------------------------------------------- |
| **Audience**      | Developers and AI agents joining the project                                                       |
| **Describes**     | What is **implemented today** (Phase 1 + staging). For target designs see [STACK.md](../STACK.md). |
| **Last reviewed** | 2026-12-10                                                                                         |

[STACK.md](../STACK.md) says what ForgeStack **will** be and why. This file says how the repository **is** set up right now: tools, configuration, environments, workflows and known pitfalls. When they disagree about current behaviour, this file is the one to fix (in the same PR that changes the behaviour).

## Contents

1. [What exists today](#what-exists-today)
2. [Repository map](#repository-map)
3. [Toolchain](#toolchain)
4. [Environments](#environments)
5. [Configuration reference (environment variables)](#configuration-reference-environment-variables)
6. [Credential files](#credential-files)
7. [Database: roles, schemas and migrations](#database-roles-schemas-and-migrations)
8. [Redis](#redis)
9. [Email and the outbox worker](#email-and-the-outbox-worker)
10. [Passwords and the audit log](#passwords-and-the-audit-log)
11. [Authentication (Phase 2b–2c)](#authentication-phase-2b2c)
12. [API internals](#api-internals)
13. [Web internals](#web-internals)
14. [Testing](#testing)
15. [CI/CD](#cicd)
16. [Everyday workflows](#everyday-workflows)
17. [Troubleshooting](#troubleshooting)

---

## What exists today

| Area                                                                                                                                                                 | State                              |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| Monorepo, tooling, lint/format/typecheck                                                                                                                             | ✅                                 |
| API skeleton: config, logging, error envelope, health, graceful shutdown, `GET /api/v1/meta`                                                                         | ✅                                 |
| Database: least-privilege roles, first migration (`app.users`)                                                                                                       | ✅                                 |
| Redis client; rate-limit counters (no caching yet)                                                                                                                   | ✅                                 |
| Web skeleton: router, TanStack Query, API client, `/status` page                                                                                                     | ✅                                 |
| CI (GitHub Actions), API Docker image, staging auto-deploy                                                                                                           | ✅                                 |
| Auth foundations (Phase 2a): auth tables, Argon2id hasher, outbox worker + email, audit log                                                                          | ✅                                 |
| Auth API part 1 (Phase 2b): register, verify email, login, logout, session + CSRF token                                                                              | ✅                                 |
| Auth API part 2 (Phase 2c): password reset, password change, step-up, sessions list/revoke, daily cleanup                                                            | ✅                                 |
| Auth pages (Phase 2d): login, register, verify email, forgot/reset password, account + sessions, route guard                                                         | ✅                                 |
| Staging email (Phase 2e): Resend SMTP, outbox worker inside the API on Render                                                                                        | ✅                                 |
| CSRF enforcement (Phase 3a): Origin / Fetch Metadata on writes, token on authenticated writes                                                                        | ✅                                 |
| Rate limiting (Phase 3b): global per IP, auth routes per IP / account / user, fail-closed on Redis errors                                                            | ✅                                 |
| Projects and members (Phase 4a): deny-by-default route authentication, `policies.ts`, CRUD + archive, members, ownership transfer                                    | ✅                                 |
| Tasks (Phase 4b): CRUD, assignee rules, filters, full-text search, six sort orders with keyset pagination                                                            | ✅                                 |
| Notifications, dashboard, profile and email change (Phase 4c)                                                                                                        | ✅                                 |
| Admin API (Phase 4d): user list, audit log viewer                                                                                                                    | ✅                                 |
| Project pages (Phase 4e): project list (active / archived), detail, edit with version conflicts, archive, delete with step-up, members                               | ✅                                 |
| Task, notification, dashboard and admin pages (Phase 4f): task list / board with URL filters, task editor, notifications menu, dashboard, admin users and audit log  | ✅                                 |
| Phase 4 close-out (4g): strict bodies everywhere (mass assignment), OpenAPI security and error responses checked by a test                                           | ✅                                 |
| UI redesign: design tokens, light/dark themes, app shell, command menu, kanban drag and drop, settings ([DESIGN.md](DESIGN.md))                                      | ✅                                 |
| Load testing (Phase 5a): deterministic seed, k6 scenarios, load-test workflow, CI smoke, uncached baseline ([PERFORMANCE.md](PERFORMANCE.md#running-the-load-tests)) | 🟡 in review                       |
| Caching, OpenTelemetry                                                                                                                                               | 📋 Not yet ([ROADMAP](ROADMAP.md)) |

Live staging: web <https://forgestack-gilt.vercel.app> · API <https://forgestack-api.onrender.com>.

---

## Repository map

Only files that exist today. Target folders are listed in [STACK.md §6](../STACK.md#6-repository-and-folder-structure).

```text
.
├── apps/
│   ├── api/                              Fastify API (@forgestack/api)
│   │   ├── Dockerfile                    production image (build from repo root)
│   │   ├── drizzle.config.ts             drizzle-kit config (schema "app", migrations folder)
│   │   ├── src/
│   │   │   ├── server.ts                 entrypoint: loadConfig → buildApp → listen → graceful shutdown
│   │   │   ├── worker.ts                 entrypoint: outbox worker process (sends email)
│   │   │   ├── outbox-handlers.ts        maps outbox job types to handlers; createOutbox()
│   │   │   ├── app.ts                    buildApp(): Fastify instance + plugins + routes (no listen)
│   │   │   ├── config/env.ts             THE ONLY reader of process.env (Zod-validated)
│   │   │   ├── plugins/                  error-handler, request-context (ids + logging), health
│   │   │   ├── modules/system/           GET /api/v1/meta
│   │   │   ├── modules/audit/            recordAuditEvent() (append-only audit_logs)
│   │   │   ├── modules/auth/             /api/v1/auth/*: service, sessions (Redis cache), cookies, emails, password
│   │   │   ├── modules/users/            users table access (used by auth)
│   │   │   ├── shared/                   AppError, crypto (tokens, sha256), semaphore
│   │   │   └── infrastructure/
│   │   │       ├── database/             pg Pool + Drizzle, schema/, migrations/, migrate.ts
│   │   │       ├── redis/client.ts       ioredis with fail-fast options
│   │   │       ├── email/                Nodemailer transport, escaped templates, email.send job
│   │   │       ├── outbox/               outbox writer + worker loop (SKIP LOCKED, retries)
│   │   │       └── logging/logger.ts     Pino options + redaction list
│   │   ├── scripts/                      argon2 benchmark, common-password list generator
│   │   └── test/
│   │       ├── unit/                     no infrastructure needed (fakes)
│   │       ├── integration/              *.int.test.ts against real Postgres, Redis and Mailpit
│   │       └── helpers/                  testConfig(), fakeDependencies()
│   └── web/                              React SPA (@forgestack/web)
│       ├── vercel.json                   Vercel build, /api proxy, security headers
│       ├── vite.config.ts                dev proxy /api → :3000, shared-package alias
│       └── src/
│           ├── main.tsx                  QueryClientProvider + RouterProvider
│           ├── routes/router.tsx         route tree (data mode)
│           ├── app/                      RootLayout, RouteError
│           ├── features/system/          /status page (query + lazy route)
│           └── lib/                      api-client, query-client, query-keys
├── packages/shared/                      @forgestack/shared: Zod contracts (envelope, errors, pagination)
├── docker/postgres/init/01-roles.sh      creates roles/schemas on FIRST local DB init
├── docs/deploy/neon-setup.sql            the same roles/schemas for Neon (staging)
├── docker-compose.yml                    local Postgres 18 + Redis 8 + Mailpit (127.0.0.1 only)
├── docs/adr/                             architecture decision records
├── perf/scenarios/, perf/lib/            k6 load-test scenarios and helpers
├── perf/scripts/                         run.sh (runs + pg_stat_statements), summarize.mjs (report)
├── perf/results/                         benchmark records (argon2-params.md, baselines)
├── render.yaml                           Render Blueprint (staging API)
├── .github/workflows/ci.yml              lint → typecheck → tests → migrations → build → image smoke → k6 smoke
├── .github/workflows/deploy.yml          after CI on main: migrate Neon → Render deploy hook
├── .github/workflows/perf.yml            load tests on demand (seed M, k6, report artifact)
├── vitest.config.ts                      test projects: shared, api-unit, api-integration, web
├── eslint.config.js                      type-aware rules + architecture/security rules
├── tsconfig.base.json                    strict compiler options shared by all packages
├── pnpm-workspace.yaml                   workspaces + supply-chain settings
└── .env.example                          every variable, with development values
```

---

## Toolchain

| Tool              | Version / where pinned                                        | Notes                                                               |
| ----------------- | ------------------------------------------------------------- | ------------------------------------------------------------------- |
| Node.js           | `.nvmrc` = **26** (Active LTS). `engines` allows ≥ 24.11.     | CI and Docker use 26. Node 24 works locally.                        |
| pnpm              | **12.28.0**, pinned in root `package.json` → `packageManager` | Install: `npm install -g pnpm@12`.                                  |
| TypeScript        | **6.0.x** (`~6.0.3`)                                          | Not 7.x: `typescript-eslint` does not support it yet (STACK.md C1). |
| ESLint / Prettier | ESLint 10 + typescript-eslint 8, Prettier 3                   | `printWidth 100`, single quotes.                                    |

### pnpm supply-chain settings (`pnpm-workspace.yaml`)

- **`allowBuilds`**: dependency install scripts are **blocked by default**. Only `esbuild` and `argon2` are allowed (argon2 is a native module: its script selects the prebuilt binary). If a new dependency needs a build script, approve it explicitly with `pnpm approve-builds <pkg>` and commit the change.
- Prefer an older version over an exclusion: in Phase 2a `nodemailer` was pinned to `10.6.5` because `10.6.6` was less than a day old.
- **`minimumReleaseAgeExclude`**: pnpm 12 refuses package versions published too recently, which protects against freshly compromised releases. A version you deliberately need early is listed here. Remove entries once they are old enough.

### TypeScript layout

- `tsconfig.base.json`: strict options (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax`, `erasableSyntaxOnly`, …), ESM, `noEmit`.
- Each package has a `tsconfig.json` for **typechecking**, including tests. `api` and `shared` also have a `tsconfig.build.json` for **emitting** `dist/`.
- `erasableSyntaxOnly` forbids `enum`, `namespace` and parameter properties. Use `as const` objects and unions instead.

### How `@forgestack/shared` is resolved

| Consumer                                   | Mechanism                                                                   | Resolves to                                               |
| ------------------------------------------ | --------------------------------------------------------------------------- | --------------------------------------------------------- |
| `tsc` typecheck, `tsx` (dev, migrations)   | export condition `@forgestack/source` (`customConditions` / `--conditions`) | `packages/shared/src/*.ts`                                |
| Vite, Vitest                               | `resolve.alias`                                                             | `packages/shared/src/index.ts`                            |
| Production (`node dist/server.js`, Docker) | default export condition                                                    | `packages/shared/dist/*.js` (built first by `pnpm build`) |

So **no build step is needed** while developing or testing. `tsconfig.build.json` in the API clears `customConditions` so the emitted build uses `dist/`.

### Lint rules that encode architecture and security

| Rule                                                                                  | Where                     | Why                                                  |
| ------------------------------------------------------------------------------------- | ------------------------- | ---------------------------------------------------- |
| No importing another module's `repository`/`service`/`routes`/`policies`/`schemas`    | `apps/api/src/modules/**` | Modules talk only through `index.ts` (STACK.md §6.1) |
| `infrastructure/**` cannot import `modules/**`                                        | API                       | Dependency direction                                 |
| `process.env` only in `config/env.ts` and `migrate.ts`                                | API                       | Config validated once                                |
| `packages/shared` cannot import `node:*` or apps                                      | shared                    | Runs in browser and Node                             |
| No `localStorage` / `sessionStorage` (except `lib/storage-pref.ts`, UI preferences)   | web                       | Never store auth state in web storage                |
| No `dangerouslySetInnerHTML`                                                          | web                       | XSS                                                  |
| `no-explicit-any`, `no-floating-promises`, `no-misused-promises`, strict-type-checked | everywhere                | Type and async safety                                |

---

## Environments

|                | Local                                   | CI (GitHub Actions)                      | Staging                                                                                        |
| -------------- | --------------------------------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Web            | Vite dev server `http://localhost:5173` | built only                               | **Vercel** `forgestack-gilt.vercel.app`                                                        |
| API            | `tsx watch` on `127.0.0.1:3000`         | `app.inject()` + Docker image smoke test | **Render** (Docker, free, Frankfurt)                                                           |
| PostgreSQL     | Docker `postgres:18.7-alpine`           | same compose file                        | **Neon** PG 18, project `green-pond-34384177` (London)                                         |
| Redis          | Docker `redis:8.6.10-alpine` with ACL   | same compose file                        | **Upstash** `forgestack-staging` (Frankfurt, TLS)                                              |
| `/api` routing | Vite proxy → `:3000`                    | —                                        | Vercel rewrite → Render                                                                        |
| Email (SMTP)   | Docker **Mailpit** (UI `:8025`)         | Mailpit (same compose file)              | **Resend** free SMTP (Phase 2e)                                                                |
| Outbox worker  | own process (`pnpm dev` starts it)      | driven by tests (`runOnce()`)            | inside the API process ([ADR 0001](adr/0001-in-process-outbox-worker-in-staging.md), Phase 2e) |
| Config source  | root `.env`                             | workflow `env:` (throwaway values)       | Render env vars + GitHub `staging` secrets                                                     |

The browser always talks to **one origin** and calls `/api/v1/...` relatively. That is why the web app needs **no environment variables** anywhere.

> **Resend (staging email, Phase 2e).** Nodemailer talks to it over plain SMTP, so no SDK is needed: `SMTP_HOST=smtp.resend.com`, `SMTP_PORT=2587` (STARTTLS; Render free blocks outbound ports 25, 465 and 587, so the standard port times out), `SMTP_USER=resend`, `SMTP_PASSWORD` = an API key with **sending access only**. The free plan allows 3,000 emails per month and 100 per day. Without a verified domain, Resend sends only from `onboarding@resend.dev` and only to the account owner's own address: enough for a first test. The staging Resend account belongs to the super admin address, so that account receives its emails; other test accounts register fine but get no email. To email other people, verify a domain (SPF and DKIM DNS records) and set `EMAIL_FROM` to an address on it.

> **Vercel preview deployments** (one per PR) use the same `vercel.json`, so their `/api` also points at the **staging** API and database. Since Phase 3a their origin is not `APP_ORIGIN`, so the API refuses their writes (login included) with `403 CSRF_INVALID`: previews are read-only. Test sign-in flows on the production Vercel URL.

---

## Configuration reference (environment variables)

Validated at startup by `apps/api/src/config/env.ts`. A missing or invalid variable stops the process with a message that lists **names only, never values**.

| Variable                                                        | Required                | Default                              | Local (`.env`)                           | Staging (where set)                                     | Secret |
| --------------------------------------------------------------- | ----------------------- | ------------------------------------ | ---------------------------------------- | ------------------------------------------------------- | ------ |
| `NODE_ENV`                                                      | no                      | `development`                        | `development`                            | `production` (render.yaml)                              | no     |
| `HOST`                                                          | no                      | `127.0.0.1`                          | `127.0.0.1`                              | `0.0.0.0` (render.yaml, Dockerfile)                     | no     |
| `PORT`                                                          | no                      | `3000`                               | `3000`                                   | set by Render                                           | no     |
| `LOG_LEVEL`                                                     | no                      | `info`                               | `info`                                   | `info` (render.yaml)                                    | no     |
| `APP_ORIGIN`                                                    | **yes**                 | —                                    | `http://localhost:5173`                  | `https://forgestack-gilt.vercel.app` (Render dashboard) | no     |
| `DATABASE_URL`                                                  | **yes**                 | —                                    | app role on local Docker                 | app role on Neon (Render dashboard)                     | 🔒     |
| `DB_POOL_MAX`                                                   | no                      | `10`                                 | `10`                                     | `5` (render.yaml)                                       | no     |
| `REDIS_URL`                                                     | **yes**                 | —                                    | `redis://forgestack:…@127.0.0.1:6379/0`  | Upstash `rediss://…` (Render dashboard)                 | 🔒     |
| `TRUST_PROXY`                                                   | no                      | unset (= false)                      | unset                                    | `3` (render.yaml): Vercel, Cloudflare, Render LB        | no     |
| `ENABLE_API_DOCS`                                               | no                      | `true` unless production             | unset                                    | `false` (render.yaml)                                   | no     |
| `MIGRATOR_DATABASE_URL`                                         | for migrations only     | —                                    | migrator role on local Docker            | GitHub secret, environment `staging`                    | 🔒     |
| `SMTP_HOST`                                                     | for email               | unset (email off)                    | `127.0.0.1` (Mailpit)                    | `smtp.resend.com` (render.yaml)                         | no     |
| `SMTP_PORT`                                                     | no                      | `587`                                | `1025`                                   | `2587`                                                  | no     |
| `SMTP_SECURE`                                                   | no                      | `false` (STARTTLS)                   | `false`                                  | `false`                                                 | no     |
| `SMTP_USER` / `SMTP_PASSWORD`                                   | both or neither         | unset                                | unset                                    | `resend` (render.yaml) / Resend key (Render dashboard)  | 🔒     |
| `EMAIL_FROM`                                                    | when `SMTP_HOST` is set | —                                    | `ForgeStack <no-reply@forgestack.local>` | `ForgeStack <onboarding@resend.dev>` (no domain yet)    | no     |
| `OUTBOX_WORKER_IN_PROCESS`                                      | no                      | `false`                              | `false`                                  | `true` (render.yaml, ADR 0001)                          | no     |
| `ARGON2_MEMORY_KIB` / `ARGON2_TIME_COST` / `ARGON2_PARALLELISM` | no                      | `19456` / `2` / `1` (OWASP baseline) | defaults                                 | defaults                                                | no     |
| `PASSWORD_HASH_CONCURRENCY`                                     | no                      | `4`                                  | default                                  | default                                                 | no     |

Docker Compose only (local): `POSTGRES_OWNER_PASSWORD`, `POSTGRES_MIGRATOR_PASSWORD`, `POSTGRES_APP_PASSWORD`, `POSTGRES_READONLY_PASSWORD`, `REDIS_PASSWORD`. They must match the URLs above.

GitHub secrets (environment **`staging`**): `MIGRATOR_DATABASE_URL`, `RENDER_DEPLOY_HOOK_URL`.

Rules enforced at startup: `EMAIL_FROM` is required with `SMTP_HOST`; `SMTP_USER` and `SMTP_PASSWORD` go together; `OUTBOX_WORKER_IN_PROCESS=true` needs SMTP; in production STARTTLS is mandatory and Argon2 parameters below the OWASP baseline are refused. Tests use deliberately weak Argon2 parameters (`test/helpers/config.ts`).

**Adding a variable:** add it to the Zod schema and the `Config` type in `env.ts`, to `.env.example`, to `render.yaml` (`sync: false` if secret), and to this table.

---

## Credential files

| File           | Committed      | Purpose                                                                                                                                                   |
| -------------- | -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.env.example` | ✅ yes         | Template with **development-only** values                                                                                                                 |
| `.env`         | ❌ git-ignored | Your local config (`cp .env.example .env`)                                                                                                                |
| `.env.staging` | ❌ git-ignored | Generated Neon role URLs + Upstash `REDIS_URL` for staging. Source of the values pasted into Render. Exists only on the machine that provisioned staging. |
| `.env.upstash` | ❌ git-ignored | Upstash CLI credentials (`upstash --env-path .env.upstash …`). Delete it and revoke the key when no longer needed.                                        |

`.gitignore` ignores `.env` and `.env.*` (except `.env.example`). Check with `git check-ignore -v <file>` before creating any new secret file. Never paste secret values into issues, PRs, chat or logs.

---

## Database: roles, schemas and migrations

### Roles (same model locally and on Neon)

| Role                                               | Used by                            | Can                                                                                                                                                               |
| -------------------------------------------------- | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `forgestack_migrator`                              | `pnpm db:migrate`, deploy workflow | DDL. Owns schemas `app` and `drizzle`. Has `CREATE` on the database (required for `CREATE SCHEMA IF NOT EXISTS`).                                                 |
| `forgestack_app`                                   | the API (`DATABASE_URL`)           | `SELECT/INSERT/UPDATE/DELETE` in `app` only (**`INSERT/SELECT` only on `audit_logs`**). **No DDL.** `search_path=app`, `statement_timeout=5s`, `lock_timeout=3s`. |
| `forgestack_readonly`                              | ad-hoc queries                     | `SELECT` only, read-only transactions                                                                                                                             |
| `forgestack_owner` (local) / `neondb_owner` (Neon) | humans, one-time setup             | Bootstrap only. Never used by the app.                                                                                                                            |

Created by `docker/postgres/init/01-roles.sh` (local) and `docs/deploy/neon-setup.sql` (Neon). On Neon, roles **must** be created with SQL: roles created in the Neon Console get `neon_superuser`.

> The local init script runs **only when the Postgres volume is created**. After changing it, recreate the volume: `docker compose down -v && docker compose up -d --wait` (this deletes local data).

### Migration workflow

1. Edit the Drizzle schema in `apps/api/src/infrastructure/database/schema/`.
2. `pnpm db:generate --name <change>` writes SQL to `migrations/`.
3. **Review the SQL.** It is committed and is what runs in every environment.
4. `pnpm db:migrate` applies it locally (as the migrator).
5. Commit the schema, SQL and `migrations/meta/*`.
6. After merge, the **Deploy (staging)** workflow applies it to Neon **before** the new API version deploys.

Conventions:

- Tables live in schema `app` (`pgSchema('app')`). Primary keys default to `uuidv7()` (PostgreSQL 18).
- `CHECK` constraints use **bare column names** (`sql\`role in (...)\``), not interpolated columns: drizzle-kit would emit table-qualified names.
- Grants that drizzle-kit cannot express are appended by hand to the generated SQL with a comment (for example the `REVOKE` that makes `audit_logs` append-only in `0001_auth_foundations.sql`).
- `bytea` columns use the `bytea` custom type in `schema/column-types.ts` (drizzle 0.45 has no built-in one).
- Generated `CREATE SCHEMA "app"` must be edited to `CREATE SCHEMA IF NOT EXISTS`, because the schema is pre-created by the role setup.
- Breaking changes follow expand → migrate → contract (STACK.md §9). Never use `drizzle-kit push` outside a throwaway local DB.
- To run migrations against staging from your machine: `MIGRATOR_DATABASE_URL='<value from .env.staging>' pnpm db:migrate`. Variables already set in the shell win over `.env`.

Connection strings for managed databases use `sslmode=verify-full`.

---

## Redis

- **Client:** ioredis (TCP). Never the Upstash REST client: one HTTP request per command is slower, and it is incompatible with `@fastify/rate-limit`.
- **Options** (`infrastructure/redis/client.ts`): `commandTimeout 200 ms`, `maxRetriesPerRequest 1`, **offline queue disabled**, so a slow or absent Redis fails fast instead of stalling requests. The health ping waits for the `ready` state within the readiness deadline.
- **Local ACL:** the default user is disabled. User `forgestack` has `+@all -@dangerous` plus `INFO`, `CLIENT SETNAME/SETINFO`. `FLUSHALL`, `CONFIG` and `KEYS` return `NOPERM` (integration-tested). `maxmemory-policy volatile-lru`.
- **Staging (Upstash):** TLS, eviction **off**. The default user has full rights: a documented deviation for staging only.
- Cached today: sessions only (`sess:{sha256(token)}`, TTL ≤ 60 s, see [Authentication](#authentication-phase-2b2c)). The caching rules are in STACK.md §10.

---

## Email and the outbox worker

Emails are never sent during an HTTP request. A request writes an **outbox job** in the same transaction as its business change; the **worker** sends it afterwards. So an email goes out if and only if the change committed, and a slow SMTP server never slows a response. Design: [ARCHITECTURE.md → Asynchronous work](ARCHITECTURE.md#asynchronous-work-the-outbox).

- **Enqueue:** `enqueueOutboxJob(tx, { type, payload })` (`infrastructure/outbox/writer.ts`). Payloads are small JSON (≤ 4 KiB) and **never contain secrets**. Emails with a token link are produced by a handler that creates the token itself ([ADR 0002](adr/0002-email-tokens-created-by-the-worker.md)).
- **Handlers:** registered in `src/outbox-handlers.ts`. Today: `email.send` (templates without secrets: `password-changed`, `account-exists`). A handler must be idempotent; it throws `PermanentJobError` when retrying cannot help.
- **Worker:** `infrastructure/outbox/worker.ts`. Claims up to 20 due jobs with `FOR UPDATE SKIP LOCKED` (safe with several workers), runs them one by one with a 30 s budget inside a 60 s lease, retries with exponential backoff (5 s → 1 h, ±20 % jitter), marks a job `dead` after 8 attempts, returns expired leases to the queue, and prunes `done` jobs after 7 days.
- **Where it runs:** locally `pnpm dev` starts it next to the API (`pnpm --filter @forgestack/api dev:worker` alone). In production, the same image with `node dist/worker.js`. In staging, inside the API (`OUTBOX_WORKER_IN_PROCESS=true`, [ADR 0001](adr/0001-in-process-outbox-worker-in-staging.md)).
- **SMTP:** Nodemailer (`infrastructure/email/transport.ts`) with TLS 1.2+, STARTTLS mandatory in production, file/URL access disabled, 10–20 s timeouts. Templates (`templates.ts`) HTML-escape every value and build links from `APP_ORIGIN` only.
- **See the emails locally:** Mailpit UI at <http://localhost:8025>. Nothing is delivered to real inboxes.
- **Inspect the queue:** `SELECT id, type, status, attempts, last_error FROM app.outbox ORDER BY id DESC LIMIT 20;`

## Passwords and the audit log

- **Hashing:** `modules/auth/password.ts`. Argon2id with parameters from config (OWASP baseline `m=19 MiB, t=2, p=1`; benchmark in [perf/results/argon2-params.md](../perf/results/argon2-params.md)). Input is NFKC-normalized. At most `PASSWORD_HASH_CONCURRENCY` hashes run at once, with a bounded queue; beyond it the API answers 503 instead of exhausting memory. `verifyDummy()` spends the same work for unknown accounts, and `needsRehash()` upgrades old hashes on login.
- **Policy:** 12–128 characters (Unicode code points) and not in a bundled list of 10 000 common long passwords (`common-passwords.ts`, generated from SecLists by `scripts/generate-common-passwords.ts`). No composition rules.
- **Benchmark:** `pnpm --filter @forgestack/api bench:argon2` (this machine). On a deployed API: `pnpm --filter @forgestack/api bench:hash-remote <api origin>` (staging only: it writes `auth.login.failure` audit rows).
- **Audit:** `recordAuditEvent(tx, { action, actorId, … })` from `modules/audit`. Actions are a closed list; metadata keys that look like secrets (`password`, `token`, `hash`, `csrf`, …) are refused. The table is append-only for the app role.

## Authentication (Phase 2b–2c)

Endpoints under `/api/v1/auth` (OpenAPI at `/api/docs` in development):

| Endpoint                       | Does                                                      | Notes                                                                                                                      |
| ------------------------------ | --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `POST /register`               | Creates the account and queues the verification email     | Always `202` with the same body; existing owners get an email instead                                                      |
| `POST /verify-email`           | Consumes the token from the email link                    | `400 INVALID_TOKEN` if used, superseded or older than 24 h                                                                 |
| `POST /verify-email/resend`    | Queues a new link (unverified accounts only)              | Always `202`                                                                                                               |
| `POST /login`                  | Verifies the password, creates a session, sets the cookie | `401 INVALID_CREDENTIALS` for unknown email **and** wrong password; `403 EMAIL_NOT_VERIFIED` only after a correct password |
| `POST /logout`                 | Deletes the session, clears the cookie                    | `204`, idempotent                                                                                                          |
| `GET /session`                 | Current user + CSRF token                                 | `401` without a valid session                                                                                              |
| `POST /password-reset/request` | Queues a reset link (active accounts only)                | Always `202` with the same body                                                                                            |
| `POST /password-reset/confirm` | Sets the new password with the token                      | Single use, 30 min, newest link only. Revokes **every** session, confirms the email, sends a "password changed" notice     |
| `POST /reauthenticate`         | Step-up: re-enter the password (session required)         | `204`; wrong password `403 REAUTH_REQUIRED`. Opens a 10-minute step-up window on this session                              |

Endpoints under `/api/v1/me` (session required, always scoped to the caller):

| Endpoint               | Does                                                                   | Notes                                                                   |
| ---------------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `POST /password`       | Changes the password (`currentPassword`, `newPassword`)                | Revokes all sessions, sets a **new** cookie (rotation), emails a notice |
| `GET /sessions`        | My live sessions (`id`, `current`, user agent, IP, created, last seen) | At most 100, newest first; never tokens or hashes                       |
| `DELETE /sessions/:id` | Revokes one session                                                    | Current one = logout. Another one needs step-up. Not mine → `404`       |
| `DELETE /sessions`     | "Sign out everywhere else"                                             | Needs step-up; returns `{ revoked }`                                    |

- **Session cookie:** `fs_sid` in development, `__Host-fs_sid` + `Secure` in production; `HttpOnly`, `SameSite=Lax`, `Path=/`. The database stores only `sha256(token)`.
- **Lookup:** `authenticate` (`plugins/authenticate.ts`) resolves the cookie through the Redis cache (`sess:{hash}`, TTL ≤ 60 s) and falls back to PostgreSQL. Expired sessions are deleted and answer `401 SESSION_EXPIRED`.
- **Expiry:** 24 h idle (sliding, `last_seen_at` written at most every 5 min), 30 days absolute.
- **CSRF token:** HMAC of the session token; returned by login and `GET /session`. `authenticate` requires it in `X-CSRF-Token` on every `POST/PUT/PATCH/DELETE` (constant-time compare of SHA-256 hashes), else `403 CSRF_INVALID`. Logout with a valid session also needs it, so a forged logout cannot end a session.
- **CSRF origin check:** `plugins/csrf.ts` (`onRequest`, before the body is read) refuses every write whose `Sec-Fetch-Site` is present and not `same-origin`, or whose `Origin` is present and not exactly `APP_ORIGIN` (`403 CSRF_INVALID`). Non-browser clients (curl, tests) send neither header and pass this layer. Locally, open the web app at exactly `APP_ORIGIN` (`http://localhost:5173`, not `127.0.0.1`), or writes are refused.
- **Step-up:** revoking other sessions needs a password entered in the last 10 minutes (`sessions.reauthenticated_at`, set at login and by `POST /auth/reauthenticate`); otherwise `403 REAUTH_REQUIRED`. A password change always asks for the current password.
- **Cleanup:** `cleanupExpiredAuthData` (`modules/auth/cleanup.ts`) deletes expired sessions and used/expired tokens in batches of 1000. It runs daily as a periodic task next to the outbox worker (1 min after start, then every 24 h).
- **Clock:** expiry logic reads an injectable clock (`buildApp({ clock })`), which the integration tests move forward.
- **Try it locally:** use the web app, or curl (Swagger UI writes are refused: its `Origin` is the API, not `APP_ORIGIN`). Register at `POST /api/v1/auth/register`, open the email in Mailpit (`:8025`), copy the token after `#token=`, then `POST /verify-email` and `POST /login`. The reset flow works the same way with `POST /password-reset/request` and the "Reset your password" email.

## API internals

- **`buildApp({ config, dependencies? })`** creates the Fastify instance without listening. Tests inject fake `database`/`redis` objects (`test/helpers/fake-dependencies.ts`). Otherwise real clients are created. The app owns them and closes them in `onClose`.
- **Server options:** `bodyLimit 100 KiB`, `connectionTimeout 10 s`, `requestTimeout 15 s`, `keepAliveTimeout 72 s`, `maxParamLength 100`, `return503OnClosing`. Only JSON bodies are parsed: `text/plain`, form-urlencoded and multipart are rejected (415).
- **Validation and serialization:** `fastify-type-provider-zod` (Zod 4). Every route declares a response schema: it strips unknown fields.
- **Errors:** throw `AppError(code, status, safeMessage)`. `plugins/error-handler.ts` maps everything to `{ success: false, error: { code, message, requestId, details? } }`. Unknown errors become a generic 500. Stack traces are logged, never returned. Error codes are a closed enum in `@forgestack/shared`.
- **Request ids:** `x-request-id` is generated per request (accepted from the client only when `TRUST_PROXY` lists proxy addresses, not with a hop count), echoed in the response header and in error bodies.
- **Client IP:** `TRUST_PROXY` is either a list of proxy addresses/CIDRs or a hop count `1`–`3` (`true` is refused). Unset, `request.ip` is the socket address and `X-Forwarded-For` is ignored.
- **Rate limiting:** `plugins/rate-limit.ts` registers `@fastify/rate-limit` (Redis store, keys `rl:*`) with a global per-IP limit (fails open, health checks exempt) and decorates `app.limit(rules)`, a preHandler that applies several rules in order (by IP, `sha256(email)` or user id). Rules marked `failClosed` answer `503` when Redis fails. The policy is `RATE_LIMIT_POLICY` ([SECURITY.md](SECURITY.md#rate-limiting-policy)); `buildApp({ rateLimitPolicy })` lets tests raise it (`test/helpers/rate-limits.ts`). Every Redis call counts against the Upstash free quota (500K commands/month): about 1 per request, plus 1 per auth rule.
- **Logging:** Pino JSON with redaction (`infrastructure/logging/logger.ts`). **One line per request** (method, route pattern, status, duration), never the raw URL or bodies. `pino-pretty` only when `NODE_ENV=development`.
- **Health:** `/health/live` (no dependency checks; Render's health check) and `/health/ready` (Postgres + Redis ping with a 500 ms timeout each, under-pressure state, shutdown flag). Not under `/api/v1`.
- **Load shedding:** `@fastify/under-pressure` returns 503 when event-loop delay exceeds 1 s.
- **Shutdown:** `close-with-grace` (10 s) → readiness fails → in-flight requests drain → pool and Redis close.
- **OpenAPI:** generated from the Zod schemas. Swagger UI at `/api/docs` when `ENABLE_API_DOCS` is true (default outside production).

## Web internals

- **Routing:** React Router 8 data mode (`routes/router.tsx`). Feature routes use `lazy` (code-splitting) and loaders that start queries early.
- **Server state:** TanStack Query only. Keys come from `lib/query-keys.ts`. Client errors (4xx) are not retried.
- **API client** (`lib/api-client.ts`): `fetch` with `credentials: 'same-origin'`, JSON bodies, parses the success response with a Zod schema, and turns error envelopes into `ApiError { status, code, requestId, details }`. It adds `X-CSRF-Token` to every non-GET request from a **module variable** (never web storage), and retries once after `403 CSRF_INVALID` by refreshing the token from `GET /auth/session`.
- **Auth state** (`features/auth/`): the `['auth','session']` query is the only source of truth (`null` = signed out); it also stores the CSRF token. Login and password change put the new user into that query; logout and a password reset call `queryClient.clear()`.
- **Route guards** (`features/auth/loaders.ts`): `requireSession` redirects to `/login?next=<path>`; `redirectIfSignedIn` keeps signed-in users off login/register. `next` passes through `safeNextPath` (`lib/safe-next.ts`), which accepts only same-origin relative paths. Guards are UX only: the API enforces everything.
- **Email links:** `/verify-email`, `/reset-password` and `/confirm-email-change` read `#token=…` once, remove it from the URL and history (`useFragmentToken`), and send `Referrer-Policy: no-referrer` (a `<meta>` tag, plus a `vercel.json` header in staging).
- **Forms:** controlled inputs + the shared Zod schemas on submit; server `VALIDATION_FAILED` details (for example `too_common`) are mapped back to the field. No form library.
- **Step-up:** when the API answers `REAUTH_REQUIRED`, the sessions list, the email change and project deletion show a password prompt (`StepUpForm`), calls `POST /auth/reauthenticate`, then retries the action.
- **Styling:** Tailwind CSS 4 (`@import 'tailwindcss'` in `index.css`) on design tokens with light and dark themes, base components in `components/ui/`, `lucide-react` icons and Inter self-hosted. No inline `<style>`, which keeps the CSP strict. See [DESIGN.md](DESIGN.md).
- **Layouts:** `app/PublicLayout` (landing, auth, status) and `app/AppShell` (signed in: sidebar, top bar, command menu) are layout routes in `routes/router.tsx`. Unknown URLs render the 404 page.
- **Session expiry:** `createQueryClient({ onSessionExpired })` (`lib/query-client.ts`) watches every query and mutation. A `401 UNAUTHENTICATED` while a session was cached clears the cache and sends the user to `/login?expired=1&next=…`.
- **Security headers and CSP** are set by Vercel from `vercel.json`. The CSP allows only `'self'` for scripts, styles and connections.

---

## Testing

| Command                 | Runs                                                            | Needs                                                                  |
| ----------------------- | --------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `pnpm test`             | projects `shared`, `api-unit`, `web`                            | nothing                                                                |
| `pnpm test:integration` | project `api-integration` (`test/integration/**/*.int.test.ts`) | Docker stack up (Postgres, Redis, Mailpit), migrations applied, `.env` |
| `pnpm test:all`         | everything                                                      | as above                                                               |

- **Unit tests** use `buildApp` with fake dependencies and `app.inject()`. `server-process.test.ts` spawns the real server: its SIGTERM test is **skipped on Windows** (no POSIX signals) and runs on Linux CI.
- **Integration tests** load the root `.env` (`test/integration/setup.ts`) and run files sequentially. They assert real least privilege: the app role cannot run DDL, and Redis returns `NOPERM` for dangerous commands.
- **Web tests** run in **jsdom** with Testing Library (`@testing-library/react`, approved 2026-12-10). `src/test/render.tsx` renders routes in a memory router with a fresh query client and stubs `fetch` per "METHOD /path". Interactions use `fireEvent` (no `user-event`). They cover the API client (CSRF header and retry), `safeNextPath`, the route guard and the auth pages.

---

## CI/CD

```text
pull request / push ──▶ ci.yml
   compose up (Postgres + Redis) → pnpm install --frozen-lockfile → format:check → lint
   → typecheck → unit tests → db:migrate → integration tests → build
   → docker build apps/api/Dockerfile → smoke test (ready, meta, non-root, read-only code)

push to main ──▶ Vercel builds and deploys the web app (Git integration)
            └─▶ ci.yml succeeds ──▶ deploy.yml (environment "staging")
                   pnpm db:migrate (Neon, MIGRATOR_DATABASE_URL)
                   → POST RENDER_DEPLOY_HOOK_URL → Render builds the image and deploys
```

- Actions are pinned by **commit SHA**. `permissions: contents: read`. Checkout does not persist credentials.
- Render's own auto-deploy is **off** (`autoDeployTrigger: off`), so migrations always run first.
- If `RENDER_DEPLOY_HOOK_URL` is missing, the deploy step is skipped with a warning.
- Rollback: Vercel → promote a previous deployment. Render → redeploy a previous commit. See [DEPLOYMENT.md](DEPLOYMENT.md#rollback).

The free-tier setup, limits and the one-time provisioning record are in [DEPLOYMENT.md](DEPLOYMENT.md).

---

## Everyday workflows

**Start working**

```bash
cp .env.example .env              # first time only
pnpm install
docker compose up -d --wait
pnpm db:migrate
pnpm dev                          # web :5173, API :3000 (/api/docs), outbox worker
# emails: http://localhost:8025 (Mailpit)
```

**Before pushing** (CI runs the same steps):

```bash
pnpm format:check && pnpm lint && pnpm typecheck && pnpm test && pnpm test:integration
```

**Create or promote the super admin** (operator command, not an HTTP endpoint):

```bash
pnpm --filter @forgestack/api admin:super-admin --email you@example.com --name "Your Name" --out ~/forgestack-super-admin.txt
```

It uses `DATABASE_URL` (the app role), so it works locally and, with the staging URL from `.env.staging`, against Neon. A new account gets the `super_admin` role, a verified email and a random 32-character password, written only to the `--out` file (never printed, never overwritten; keep it outside the repository). Sign in, change the password on `/account` and delete the file. An existing account is promoted and keeps its password. Each change is audited as `admin.user.bootstrap`. The role is read on the next session-cache miss (≤ 60 s).

**Branches and commits:** short-lived branches `feat/…`, `fix/…`, `docs/…`, `ci/…`. Conventional Commits. Every change goes through a PR with green CI. Update the docs and status markers in the same PR (CLAUDE.md, STACK.md §17).

**Adding a dependency:** justify it in the PR (STACK.md §18). If pnpm reports an ignored build script, approve it only if the package truly needs it (`pnpm approve-builds <pkg>`).

---

## Troubleshooting

| Symptom                                                       | Cause                                                      | Fix                                                                          |
| ------------------------------------------------------------- | ---------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `ERR_PNPM_IGNORED_BUILDS` on install                          | A dependency has an install script that is not allowlisted | `pnpm approve-builds <pkg>` if legitimate, then commit `pnpm-workspace.yaml` |
| Install refuses a just-released version                       | pnpm minimum release age                                   | Wait, or add the exact version to `minimumReleaseAgeExclude` deliberately    |
| `Invalid environment configuration: X: is required`           | Missing variable in `.env` / Render                        | Compare with `.env.example` and the table above                              |
| Integration tests: "DATABASE_URL is not set…"                 | No `.env` or the stack is down                             | `cp .env.example .env`, `docker compose up -d --wait`, `pnpm db:migrate`     |
| Local migration fails after editing `01-roles.sh`             | The init script ran only on first volume creation          | `docker compose down -v` (deletes local data), then up again                 |
| `/health/ready` on staging says `database: down`, then `up`   | Neon compute waking from scale-to-zero (> 500 ms)          | Expected on the free tier. Retry.                                            |
| First staging request takes about 1 min or times out          | Render free instance waking up                             | Retry after a few seconds                                                    |
| `gh`, `neon` or `upstash` not found right after installing    | Terminal PATH not refreshed                                | Open a new terminal or restart VS Code                                       |
| Push rejected: "refusing to allow an OAuth App to … workflow" | The `gh` token lacks the `workflow` scope                  | `gh auth refresh -s workflow`                                                |
| Emails never arrive locally                                   | Worker not running, or SMTP vars missing                   | `pnpm dev` starts it; check `SMTP_HOST`/`EMAIL_FROM` and Mailpit at `:8025`  |
| An outbox job is `dead`                                       | Failed 8 times, invalid payload or unknown type            | Read `last_error` in `app.outbox`; fix, then set it back to `pending`        |
| SIGTERM test skipped locally                                  | Windows has no POSIX signals                               | Covered by Linux CI                                                          |
