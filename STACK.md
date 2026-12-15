# ForgeStack — STACK.md

> **Single source of truth** for ForgeStack's technology, architecture and engineering standards.
> Every developer and AI agent **must** read this file before making changes (see [§17 Mandatory Development Rules](#17-mandatory-development-rules)).

|                           |                                                                                                                                                                                                                                                                                                            |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Document status**       | Approved baseline — architecture planning                                                                                                                                                                                                                                                                  |
| **Implementation status** | **Nothing is implemented yet.** Every feature, file and control below is a _requirement or design decision_, not existing functionality.                                                                                                                                                                   |
| **Last reviewed**         | 2026-12-09                                                                                                                                                                                                                                                                                                 |
| **Companion docs**        | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) · [docs/SECURITY.md](docs/SECURITY.md) · [docs/PERFORMANCE.md](docs/PERFORMANCE.md) · [docs/ROADMAP.md](docs/ROADMAP.md) · [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) (how the repo is configured today) · [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) (staging) |

### Status legend (used in all docs)

| Marker                | Meaning                                                                                                 |
| --------------------- | ------------------------------------------------------------------------------------------------------- |
| 📋 **Proposed**       | Decided design / requirement. Not built.                                                                |
| 🟡 **In progress**    | Partially implemented; see linked PR/issue.                                                             |
| ✅ **Implemented**    | Built, tested, and verified against its acceptance criteria.                                            |
| ❓ **Needs approval** | A technology or decision outside the mandatory stack; requires explicit owner authorization before use. |

When something is implemented, update its marker **in the same PR** that implements it. A marker of ✅ without tests is a documentation bug.

---

## Table of contents

1. [Project concept](#1-project-concept)
2. [Technology stack and versions](#2-technology-stack-and-versions)
3. [Stack analysis and compatibility review](#3-stack-analysis-and-compatibility-review)
4. [Risks and recommended improvements](#4-risks-and-recommended-improvements)
5. [Architecture overview](#5-architecture-overview)
6. [Repository and folder structure](#6-repository-and-folder-structure)
7. [Backend architecture](#7-backend-architecture)
8. [Frontend architecture](#8-frontend-architecture)
9. [Database strategy](#9-database-strategy)
10. [Redis strategy](#10-redis-strategy)
11. [Authentication architecture](#11-authentication-architecture)
12. [API standards](#12-api-standards)
13. [Security standards](#13-security-standards)
14. [Performance standards](#14-performance-standards)
15. [Testing strategy](#15-testing-strategy)
16. [Observability](#16-observability)
17. [Mandatory development rules](#17-mandatory-development-rules)
18. [Development standards](#18-development-standards)
19. [Deployment strategy](#19-deployment-strategy)
20. [Implementation status tracker](#20-implementation-status-tracker)

---

## 1. Project concept

**ForgeStack** is a learning-first, production-grade **project and task management platform**. It is a vehicle for practising modern full-stack engineering. It is not a commercial product. The domain was chosen because it exercises every part of the stack:

| Domain capability                                                 | What it teaches                                                                   |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Registration, login, email verification, password reset, sessions | Secure authentication, token handling, account-enumeration defence, rate limiting |
| Projects with members and roles                                   | Authorization, RBAC, IDOR prevention, relational modelling                        |
| Tasks with status, priority, assignee, due date                   | CRUD, validation, indexes, keyset pagination, search                              |
| Dashboard statistics                                              | Aggregation queries, caching, cache invalidation                                  |
| Notifications                                                     | Asynchronous work, the transactional outbox, read/unread indexes                  |
| Audit logs                                                        | Append-only data, least-privilege DB grants, high-volume writes                   |
| Account management (profile, password change, session list)       | Session revocation, step-up re-authentication                                     |

### Domain glossary

| Term                | Definition                                                                                                                                |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| **User**            | A person with an account. Has a _global role_: `user`, `admin` or `super_admin`.                                                          |
| **Session**         | A server-side record that represents an authenticated browser. The browser holds only an opaque, random identifier in an HttpOnly cookie. |
| **Project**         | A container for tasks. Owned by one user and shared with members.                                                                         |
| **Project member**  | A (project, user, role) triple. Project roles: `owner`, `admin`, `member`, `viewer`.                                                      |
| **Task**            | A unit of work that belongs to exactly one project.                                                                                       |
| **Notification**    | A message for one user (for example "you were assigned a task").                                                                          |
| **Audit log entry** | An immutable record of a security-relevant or business-relevant action.                                                                   |

### Scope boundaries (deliberately _out of scope_ until explicitly added)

- Multi-tenant organizations/workspaces above projects. (The schema leaves room for them; see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#evolution-path).)
- Real-time collaboration (WebSockets/SSE). Can be added as an exercise later.
- File attachments. Requirements are defined in [docs/SECURITY.md](docs/SECURITY.md#malicious-file-uploads) but deferred.
- Microservices. ForgeStack is a **modular monolith** by design.

---

## 2. Technology stack and versions

Versions were checked against the npm registry, nodejs.org and Docker Hub on **2026-12-09**. "Pin" is the line to adopt at project kickoff. The lockfile (`pnpm-lock.yaml`) records exact patch versions. Upgrades of a major version need a PR that updates this table.

### 2.1 Mandatory technologies

| Layer            | Technology                                                     | Pin (major/minor line)                                                                          | Role                                         |
| ---------------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | -------------------------------------------- |
| Runtime          | **Node.js**                                                    | **26.x LTS ("Lithium")**, the Active LTS. Node 24 ("Krypton") is acceptable only as a fallback. | Server runtime, tooling                      |
| Language         | **TypeScript**                                                 | **6.0.x** (see [§3.2](#32-compatibility-findings))                                              | Static typing everywhere                     |
| Frontend         | **React**                                                      | 19.x                                                                                            | UI                                           |
| Frontend build   | **Vite**                                                       | 8.x                                                                                             | Dev server, bundler                          |
| Styling          | **Tailwind CSS**                                               | 4.x via `@tailwindcss/vite`                                                                     | Utility-first CSS, CSS-first config          |
| Server state     | **TanStack Query**                                             | 5.x (`@tanstack/react-query`)                                                                   | Fetching, caching, mutations                 |
| Routing          | **React Router**                                               | 8.x (`react-router` package, data mode)                                                         | Client routing, loaders, code-splitting      |
| Validation       | **Zod**                                                        | 4.x                                                                                             | Shared schemas (web + API)                   |
| HTTP server      | **Fastify**                                                    | 5.x                                                                                             | REST API                                     |
| Logging          | **Pino**                                                       | 10.x (Fastify's built-in logger)                                                                | Structured JSON logs                         |
| Database         | **PostgreSQL**                                                 | **18.x** (see [§3.2](#32-compatibility-findings))                                               | Primary, authoritative data store            |
| ORM              | **Drizzle ORM** + **drizzle-kit**                              | `drizzle-orm` 0.45.x, `drizzle-kit` 0.31.x (stable line)                                        | Type-safe queries, migrations                |
| PG driver        | **node-postgres (`pg`)**                                       | 8.x                                                                                             | Connection pool used by Drizzle              |
| Cache            | **Redis**                                                      | 8.x (server); **ioredis** 6.x (client)                                                          | Cache, rate limits, ephemeral data           |
| Password hashing | **Argon2id** via `argon2`                                      | 0.45.x                                                                                          | Password hashing (native, prebuilt binaries) |
| Containers       | **Docker + Docker Compose**                                    | Compose v2 spec                                                                                 | Local env, production images                 |
| Tests            | **Vitest**                                                     | 5.x                                                                                             | Unit and integration tests                   |
| Load tests       | **k6**                                                         | 1.x                                                                                             | Load and performance tests                   |
| Observability    | **OpenTelemetry**                                              | `@opentelemetry/sdk-node`, `@fastify/otel`                                                      | Traces, metrics, log correlation             |
| CI/CD            | **GitHub Actions**                                             | —                                                                                               | Lint, test, scan, build                      |
| API docs         | **OpenAPI 3.1** via `@fastify/swagger` + `@fastify/swagger-ui` | 9.x / 6.x                                                                                       | Generated API documentation                  |

### 2.2 Supporting libraries (inside the mandatory ecosystem, no approval needed)

These are official plugins or direct companions of the mandatory technologies.

| Library                                                                                                                          | Purpose                                                                                                        |
| -------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `fastify-type-provider-zod` (7.x)                                                                                                | Zod → Fastify validation + OpenAPI schema transform                                                            |
| `fastify-plugin`                                                                                                                 | Plugin encapsulation control                                                                                   |
| `@fastify/helmet`                                                                                                                | Security headers                                                                                               |
| `@fastify/cookie`                                                                                                                | Cookie parsing/serialization                                                                                   |
| `@fastify/rate-limit`                                                                                                            | Rate limiting (Redis store)                                                                                    |
| `@fastify/cors`                                                                                                                  | CORS (development only; production is same-origin, see [§11.1](#111-deployment-topology-decision-same-origin)) |
| `@fastify/under-pressure`                                                                                                        | Event-loop lag / heap protection, health status                                                                |
| `close-with-grace`                                                                                                               | Graceful shutdown (maintained by Fastify core team)                                                            |
| `@vitejs/plugin-react`, `@tailwindcss/vite`                                                                                      | Vite integration                                                                                               |
| `@opentelemetry/auto-instrumentations-node` (or the individual `pg`, `ioredis`, `http`, `pino`, `runtime-node` instrumentations) | Auto-instrumentation                                                                                           |
| `pino-pretty`                                                                                                                    | **Dev only** log formatting                                                                                    |
| `tsx`                                                                                                                            | **Dev only** TypeScript runner with watch mode                                                                 |
| ESLint 10 + `typescript-eslint` 8 + `eslint-plugin-react-hooks`, Prettier                                                        | Code quality                                                                                                   |

### 2.3 Additions that need approval (❓)

The mandatory list does not cover these needs. Each one is proposed, with an in-stack fallback where one exists. **Do not add them without explicit authorization.**

| Need                                                           | Proposed                                                                                                                                             | In-stack fallback if rejected                                       |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Monorepo package manager                                       | ✅ **Approved 2026-12-09:** **pnpm** 12 workspaces                                                                                                   | npm workspaces (works, slower, weaker isolation)                    |
| Sending email                                                  | ✅ **Approved 2026-12-10:** **Nodemailer** (SMTP) + **Mailpit** container in dev; **Resend** free SMTP in staging (changed from Brevo on 2026-12-10) | None. Email verification and password reset need an SMTP client.    |
| Reverse proxy / TLS termination / static hosting in production | **Caddy** (automatic HTTPS)                                                                                                                          | nginx (manual TLS)                                                  |
| Staging hosting (free tier)                                    | ✅ **Approved 2026-12-09:** Vercel (web + `/api` proxy), Render (API, Docker), Neon (PostgreSQL 18), Upstash (Redis)                                 | Self-hosted Docker Compose on a VM                                  |
| Frontend component tests                                       | ✅ **Approved 2026-12-10:** `@testing-library/react` + `jsdom`                                                                                       | Vitest browser mode                                                 |
| End-to-end tests                                               | Playwright                                                                                                                                           | None (manual testing)                                               |
| Dependency and secret scanning in CI                           | OSV-Scanner, gitleaks, Trivy, Dependabot                                                                                                             | `pnpm audit` only                                                   |
| Local observability backend                                    | `grafana/otel-lgtm` image (Collector + Prometheus + Tempo + Loki + Grafana in one container)                                                         | Console exporters                                                   |
| Forms                                                          | `react-hook-form` (+ `@hookform/resolvers`)                                                                                                          | Plain controlled forms + Zod `safeParse` (the **default**)          |
| MFA (optional phase)                                           | `otplib` (TOTP), later `@simplewebauthn/server` (passkeys)                                                                                           | Not available                                                       |
| Icon set                                                       | ✅ **Approved 2026-12-14:** `lucide-react` (tree-shaken, one import per icon)                                                                        | Inline SVG                                                          |
| Web font                                                       | ✅ **Approved 2026-12-14:** Inter via `@fontsource-variable/inter` (self-hosted, so `font-src 'self'` holds)                                         | System font stack                                                   |
| Background jobs at scale                                       | BullMQ                                                                                                                                               | Postgres outbox + `FOR UPDATE SKIP LOCKED` worker (the **default**) |

---

## 3. Stack analysis and compatibility review

### 3.1 Overall verdict

The stack is **coherent and well-suited** to a low-latency, security-first modular monolith:

- **Fastify** is among the fastest mainstream Node.js HTTP frameworks. Its schema-driven design (Ajv validation, `fast-json-stringify` serialization) puts validation and output filtering on the hot path at low cost. Its encapsulated plugin system maps directly to module boundaries.
- **Drizzle** is a thin, SQL-shaped ORM with no runtime query engine. It produces parameterized SQL, has negligible overhead over raw `pg`, and lets developers drop to SQL when needed.
- **PostgreSQL + Redis** is the standard split: Postgres is authoritative and Redis is disposable acceleration.
- **Zod** can be the **single contract language** across the network boundary (`packages/shared`), which removes a whole class of client/server drift bugs.
- **TanStack Query** removes the need for a global client state library. Server state is cached, deduplicated and invalidated per query key.

### 3.2 Compatibility findings

| #   | Finding                                                                                                                                          | Impact                                                                                                                                            | Decision                                                                                                                                                                            |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C1  | **TypeScript 7.0** (native compiler) is the npm `latest`, but **`typescript-eslint` 8.x supports `typescript >=4.8.4 <6.1.0`**.                  | Type-aware lint rules (`no-floating-promises`, `no-misused-promises`, etc.), which are essential for async correctness, would break on TS 7.      | **Pin TypeScript 6.0.x.** Re-evaluate TS 7 when `typescript-eslint` supports it. Write code that is TS-7-ready: enable `erasableSyntaxOnly`, avoid `enum` and `namespace`, use ESM. |
| C2  | **Node.js 26 is the Active LTS**. The developer machine currently has Node 24.22.3.                                                              | Node 24 is in maintenance LTS and still works with every listed package. Vitest 5 and React Router 8 require Node ≥22.12 and ≥22.22 respectively. | Target **Node 26 LTS**. Pin it via `.nvmrc` / `.node-version` and `engines`. Docker images use the matching `node:26` base.                                                         |
| C3  | **PostgreSQL 19.0** was released recently. 18.x is at 18.7.                                                                                      | A `.0` major release has the least field hardening, and Drizzle/drizzle-kit coverage of new features lags.                                        | **Use PostgreSQL 18.x.** It ships native `uuidv7()`, async I/O and improved `EXPLAIN`. Plan a PG 19 upgrade as a roadmap exercise.                                                  |
| C4  | **Drizzle 1.0 is in beta** (`1.0.0-beta.x`). Stable is `0.45.x`.                                                                                 | The 1.0 line changes relational query APIs. Mixing docs from both lines causes confusion.                                                         | **Use the stable 0.45 line.** Pin exact versions. Treat the 1.0 migration as a planned upgrade with its own ADR.                                                                    |
| C5  | `fastify-type-provider-zod` 7.x peers: `fastify ^5.5`, `zod >=4.1.5`, `@fastify/swagger >=9.5.1`.                                                | Compatible with the pinned lines.                                                                                                                 | Use it for request validation and OpenAPI generation.                                                                                                                               |
| C6  | Zod-based response serialization with the type provider uses **Zod parsing + `JSON.stringify`**, not Fastify's `fast-json-stringify`.            | Loses one of Fastify's main performance features on hot read paths.                                                                               | Use the hybrid approach in [§7.4](#74-validation-and-serialization-decision).                                                                                                       |
| C7  | `@fastify/otel` 1.x peers `@opentelemetry/api >=1.10 <1.11` and depends on `@opentelemetry/instrumentation ^0.301` while `sdk-node` is at 0.302. | Possible duplicate OTel packages in the tree, which can cause silent "no spans" failures.                                                         | Pin the OTel package set together. Verify with `pnpm why @opentelemetry/instrumentation` in CI.                                                                                     |
| C8  | `argon2` is a **native module** with prebuilt binaries for glibc and musl.                                                                       | A build/runtime libc mismatch (for example building on Debian and running on Alpine) fails at startup.                                            | Build and runtime images use the **same libc**: Debian-based build stage → Debian-based slim or distroless runtime.                                                                 |
| C9  | Vite 8, `@vitejs/plugin-react` 6 (requires Vite 8), `@tailwindcss/vite` 4.3 (supports Vite 5–8) and Vitest 5 (supports Vite 6–8)                 | Compatible.                                                                                                                                       | No action.                                                                                                                                                                          |
| C10 | React Router 8 requires React ≥19.2.7. TanStack Query 5 supports React 18/19.                                                                    | Compatible.                                                                                                                                       | No action.                                                                                                                                                                          |
| C11 | Redis 8 is distributed under a tri-license (RSALv2 / SSPLv1 / AGPLv3). **Valkey** is a BSD-licensed, protocol-compatible fork.                   | No issue for a learning project. Relevant if ForgeStack becomes a commercial or hosted product.                                                   | Keep Redis (mandatory). Record the license note. Swapping to Valkey would need authorization.                                                                                       |

> **Verification rule:** before kickoff (Phase 1), re-run the version checks (`npm view <pkg> version peerDependencies engines`) and update this table if anything has moved.

---

## 4. Risks and recommended improvements

### 4.1 Architectural and security risks

| ID  | Risk                                                                                                                                                                                                                 | Severity | Mitigation (where documented)                                                                                                                                                           |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R1  | **Cross-origin cookie complexity.** Hosting the SPA and API on different sites forces `SameSite=None`, CORS with credentials, and a weaker CSRF posture.                                                             | High     | Serve SPA and API from the **same origin** (`/api` behind a reverse proxy). See [§11.1](#111-deployment-topology-decision-same-origin).                                                 |
| R2  | **Argon2 as a DoS amplifier.** Each login costs tens of MiB of RAM and tens to hundreds of ms of CPU on the libuv threadpool. A login flood can exhaust memory and starve other threadpool work (DNS, `fs`, crypto). | High     | Rate-limit **before** hashing, bound hashing concurrency, size `UV_THREADPOOL_SIZE`, cap password length. See [docs/PERFORMANCE.md](docs/PERFORMANCE.md#argon2id-cost-and-concurrency). |
| R3  | **Stale authorization from caching.** Cached membership/role data can let a removed member keep access.                                                                                                              | High     | Permission cache entries are deleted on every membership change and have short TTLs. Write paths re-check membership inside the transaction. See [§10](#10-redis-strategy).             |
| R4  | **Redis eviction silently resetting rate limits.** If Redis evicts rate-limit counters under memory pressure, brute-force protection disappears.                                                                     | Medium   | Every key has a TTL, `maxmemory-policy volatile-lru`, alerts on evictions. In production, consider a separate Redis for security counters.                                              |
| R5  | **Redis outage.**                                                                                                                                                                                                    | Medium   | Cache fails open (fall back to Postgres). Auth rate limits fail closed (503). Sessions live in Postgres, so login state survives Redis loss.                                            |
| R6  | **Docker port publishing bypasses host firewalls.** On Linux, `ports: "5432:5432"` exposes the port even with `ufw` enabled.                                                                                         | High     | Dev compose binds to `127.0.0.1` only. Prod compose publishes **no** DB/Redis ports.                                                                                                    |
| R7  | **Migration races.** Running migrations on app startup with several replicas causes concurrent DDL.                                                                                                                  | Medium   | Migrations run as a separate one-off job before the deploy, with `lock_timeout`.                                                                                                        |
| R8  | **Unbounded queries / payloads.**                                                                                                                                                                                    | Medium   | Mandatory pagination (max 100), `bodyLimit`, Postgres `statement_timeout`, Zod `.max()` on every string/array.                                                                          |
| R9  | **BREACH-style compression oracle** if compressed responses mix secrets (CSRF token) with reflected input.                                                                                                           | Low      | API compression is off by default. When enabled, it is never applied to auth/session responses.                                                                                         |
| R10 | **Dependency supply chain.** Large JS dependency trees.                                                                                                                                                              | Medium   | Lockfile, `pnpm` strict isolation, pinned GitHub Actions SHAs, automated scanning, minimal dependency policy.                                                                           |
| R11 | **Scope creep for a learning project.**                                                                                                                                                                              | Medium   | Strict phase gates in [docs/ROADMAP.md](docs/ROADMAP.md). Each phase has acceptance criteria.                                                                                           |

### 4.2 Improvements over the original brief (justified)

1. **Same-origin deployment** (R1). It removes CORS from production entirely and lets cookies stay `SameSite=Lax` and first-party.
2. **Sessions in PostgreSQL, Redis as a read-through cache.** The brief allows Redis session storage. The recommendation keeps sessions authoritative in Postgres because users must be able to _list and revoke_ their sessions, and because session loss on a Redis restart is poor UX. Redis caches session lookups for latency.
3. **Store only hashes of session IDs and tokens.** A database leak then does not yield usable session cookies or reset links.
4. **Transactional outbox for email and notifications** in Postgres instead of a new queue technology. It is reliable (no lost emails when the transaction commits) and adds no dependency.
5. **UUIDv7 primary keys** (`uuidv7()` native in PG 18). They are time-ordered, which is index-friendly, and globally unique. They are not guessable, though authorization never relies on that.
6. **Hybrid Zod/JSON Schema** (C6) to keep Fastify's fast serializer on hot paths.
7. **Keyset (cursor) pagination** by default instead of `OFFSET`, which degrades linearly with depth.
8. **Version-key cache invalidation** for O(1) invalidation of whole families of cached list queries.
9. **Least-privilege DB roles**, including an append-only grant on `audit_logs`.

---

## 5. Architecture overview

ForgeStack is a **modular monolith**: one deployable API process (horizontally scalable, stateless) plus one SPA bundle. Internal modules have explicit public interfaces and enforced dependency rules.

```text
                 ┌──────────────────────── Browser ───────────────────────┐
                 │  React SPA (Vite build)  — TanStack Query, React Router │
                 └───────────────┬─────────────────────────────────────────┘
                                 │ HTTPS, same origin (https://app.example)
                 ┌───────────────▼─────────────────┐
                 │ Reverse proxy (Caddy ❓ / nginx) │  TLS, static files, CSP for SPA,
                 │   /        → SPA static files   │  compression of static assets,
                 │   /api/*   → API upstream       │  request size limits
                 └───────────────┬─────────────────┘
                                 │ HTTP (private network)
                 ┌───────────────▼─────────────────┐
                 │ Fastify API (Node 26, N replicas)│
                 │  plugins → modules → infra       │
                 └──────┬──────────────┬───────────┘
            private net │              │ private net
        ┌───────────────▼───┐    ┌─────▼──────────┐
        │ PostgreSQL 18     │    │ Redis 8        │
        │ source of truth   │    │ cache, limits  │
        └───────────────────┘    └────────────────┘
                 │
        ┌────────▼─────────┐      ┌──────────────────────┐
        │ Outbox worker    │─────▶│ SMTP (Mailpit in dev)│
        │ (same codebase)  │      └──────────────────────┘
        └──────────────────┘
        All processes ──OTLP──▶ OpenTelemetry Collector ─▶ traces / metrics / logs
```

Full diagrams, request lifecycle and data flows: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

---

## 6. Repository and folder structure

Monorepo with **pnpm workspaces** (approved; pnpm 12, pinned via `packageManager`). pnpm 12 enforces a minimum release age for new versions and blocks dependency install scripts unless allowlisted in `pnpm-workspace.yaml` (`allowBuilds`), which is a supply-chain control: keep both. Create folders **only when a phase needs them**. This tree is the **target**, not a scaffold to generate up front. For the files that exist today, see [docs/DEVELOPMENT.md → Repository map](docs/DEVELOPMENT.md#repository-map).

```text
forgestack/
├── apps/
│   ├── web/                         # React SPA
│   │   ├── src/
│   │   │   ├── app/                 # App shell: router, QueryClient, providers, error boundary
│   │   │   ├── components/          # Reusable, domain-agnostic UI (Button, Input, Dialog…)
│   │   │   ├── features/            # Vertical slices: auth/, projects/, tasks/, dashboard/, notifications/, account/
│   │   │   │   └── <feature>/       #   api.ts (query/mutation hooks), components/, routes.tsx, schemas.ts
│   │   │   ├── hooks/               # Cross-feature hooks
│   │   │   ├── lib/                 # api-client, query-keys, formatting, env
│   │   │   └── routes/              # Route tree composition (imports feature routes)
│   │   ├── index.html
│   │   ├── vercel.json              # Vercel build, /api proxy, security headers (staging)
│   │   ├── vite.config.ts
│   │   └── package.json
│   │
│   └── api/                         # Fastify API
│       ├── src/
│       │   ├── modules/
│       │   │   ├── auth/            # register, login, logout, verify, reset, sessions, csrf
│       │   │   ├── users/           # profile, account, admin user mgmt
│       │   │   ├── projects/        # projects + memberships + project RBAC
│       │   │   ├── tasks/           # tasks, search, filtering
│       │   │   ├── notifications/   # in-app notifications
│       │   │   ├── dashboard/       # read-only aggregates (depends on projects/tasks public APIs)
│       │   │   ├── system/          # non-sensitive API metadata (GET /api/v1/meta)
│       │   │   └── audit/           # audit log writer + admin reader
│       │   │       └── <module>/    #   routes.ts, schemas.ts, service.ts, repository.ts, policies.ts, index.ts, *.test.ts
│       │   ├── infrastructure/
│       │   │   ├── database/        # pg Pool, drizzle instance, schema/, migrations/, tx helper
│       │   │   ├── redis/           # ioredis client, cache helpers, key builders
│       │   │   ├── email/           # transport + templates (Nodemailer)
│       │   │   ├── outbox/          # outbox writer + worker loop
│       │   │   ├── logging/         # pino options, redaction
│       │   │   └── telemetry/       # OpenTelemetry SDK bootstrap (loaded before app)
│       │   ├── plugins/             # Cross-cutting Fastify plugins: security headers, cookies, rate-limit,
│       │   │                        #   authenticate, csrf, error-handler, request-context, swagger, health
│       │   ├── shared/              # errors (AppError + codes), pagination, ids, crypto helpers, types
│       │   ├── config/              # env schema (Zod), typed config object
│       │   ├── app.ts               # buildApp(): registers plugins + modules (no listen) → testable
│       │   ├── server.ts            # entrypoint: telemetry → buildApp → listen → graceful shutdown
│       │   └── worker.ts            # outbox worker entrypoint
│       ├── test/                    # unit/ (fakes), integration/ (*.int.test.ts, real infra), helpers/
│       ├── Dockerfile               # production image (build context = repo root)
│       ├── drizzle.config.ts
│       └── package.json
│
├── packages/
│   └── shared/                      # @forgestack/shared — Zod schemas, DTO types, error codes, constants
│                                    #   NO runtime deps besides zod; NO node-only or DOM-only code
├── perf/                            # k6 scripts, seed scripts, benchmark result records
├── docker/                          # Dockerfiles, postgres init (roles/grants), redis.conf, proxy config
├── docs/                            # ARCHITECTURE, SECURITY, PERFORMANCE, ROADMAP, DEVELOPMENT, DEPLOYMENT, deploy/, adr/
├── .github/                         # workflows, dependabot, PR template, CODEOWNERS
├── docker-compose.yml               # dev (127.0.0.1-bound ports)
├── docker-compose.prod.yml          # prod-like (no published DB/Redis ports)
├── render.yaml                      # Render Blueprint (staging API)
├── .env.example                     # documented variables, NO real secrets
├── .nvmrc                           # 26
├── pnpm-workspace.yaml
├── tsconfig.base.json
├── eslint.config.js
├── CLAUDE.md                        # agent rules → points here
├── STACK.md
└── README.md
```

### 6.1 Module boundaries (API)

Each module under `apps/api/src/modules/<name>/` follows the same internal layering:

| File            | Responsibility                                                                                  | May import                                                                       |
| --------------- | ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `routes.ts`     | Fastify route registration, schemas, auth/permission hooks. Thin: parse → call service → reply. | own `service`, `schemas`, `plugins/*` decorators                                 |
| `schemas.ts`    | Zod request/response schemas (re-exported from `@forgestack/shared` when shared with web)       | `zod`, `@forgestack/shared`                                                      |
| `service.ts`    | Business logic, transactions, authorization decisions (via `policies`), audit + outbox writes   | own `repository`, own `policies`, **other modules' `index.ts` only**, `shared/*` |
| `repository.ts` | All SQL for this module's tables (Drizzle / parameterized `sql`)                                | `infrastructure/database`                                                        |
| `policies.ts`   | Pure functions: `(actor, resource) → allowed?`                                                  | `shared/*`                                                                       |
| `index.ts`      | **Public API** of the module (service functions + types others may use)                         | own files                                                                        |

**Dependency rules (enforced by ESLint `no-restricted-imports` / boundaries config):**

1. A module **never** imports another module's `repository.ts`, `routes.ts` or table definitions. It goes through that module's `index.ts`.
2. No circular dependencies between modules. Allowed direction:
   `auth → users` · `projects → users` · `tasks → projects, users` · `notifications → users` · `dashboard → projects, tasks` · _every module_ → `audit`.
3. `infrastructure/*` never imports from `modules/*`.
4. `packages/shared` never imports from `apps/*`.
5. Cross-module side effects (for example "task assigned → notify user") are written to the **outbox** in the same transaction, not called synchronously.
6. Each module owns its tables. Foreign keys across module tables are fine. Cross-module **joins** for read models (for example the dashboard) are allowed only in clearly labelled read-model repositories.

---

## 7. Backend architecture

### 7.1 Application bootstrap

> **Implemented in Phase 1:** `buildApp`/`server.ts` split, request context, error handler, under-pressure, Swagger, health, graceful shutdown. Telemetry, security headers, cookies, rate limiting, authentication and CSRF arrive in later phases. Current details: [docs/DEVELOPMENT.md → API internals](docs/DEVELOPMENT.md#api-internals).

- `app.ts` exports `buildApp(config)`, which returns a configured Fastify instance **without listening**. Tests use it through `app.inject()`.
- `server.ts` order: **load telemetry first** (`--import ./dist/infrastructure/telemetry/register.js`) → validate env → `buildApp` → `listen` → register `close-with-grace`.
- Plugin registration order: request-context/logging → security headers → cookie → rate-limit → under-pressure → error handler → swagger (non-prod or protected) → `authenticate` decorator → CSRF hook → modules (each under `/api/v1` prefix) → health routes.

### 7.2 Fastify configuration baseline

| Setting                        | Value                                                                                     | Why                                                                     |
| ------------------------------ | ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `logger`                       | Pino options from `infrastructure/logging` with redaction                                 | Structured logs, no secrets                                             |
| `genReqId`                     | Accept inbound `x-request-id` **only** from the trusted proxy, else `crypto.randomUUID()` | Request correlation                                                     |
| `trustProxy`                   | Exact proxy address/CIDR (never `true` in production)                                     | Correct client IP for rate limiting without spoofable `X-Forwarded-For` |
| `bodyLimit`                    | `100 KiB` globally. Per-route overrides only where justified.                             | DoS, memory                                                             |
| `connectionTimeout`            | 10 s                                                                                      | Slowloris                                                               |
| `requestTimeout`               | 15 s                                                                                      | Bounded request lifetime                                                |
| `keepAliveTimeout`             | Greater than the proxy's upstream keep-alive (for example 75 s if the proxy uses 60 s)    | Avoid 502s from races                                                   |
| `routerOptions.maxParamLength` | 100                                                                                       | Bounded params                                                          |
| `return503OnClosing`           | `true`                                                                                    | Graceful drain                                                          |
| `ajv` / type provider          | Zod validator compiler (see [§7.4](#74-validation-and-serialization-decision))            | Validation                                                              |
| `exposeHeadRoutes`             | default                                                                                   |                                                                         |

### 7.3 Request handling rules

- Handlers stay **thin**: no SQL and no business rules in `routes.ts`.
- **Never block the event loop.** No `*Sync` APIs in request paths, no unbounded loops over user data, no JSON parsing of large unbounded blobs. CPU-heavy work runs in `worker_threads` only when profiling justifies it. Argon2 already runs on the libuv threadpool.
- **Bounded concurrency** for fan-out (`Promise.all` over user-controlled arrays is forbidden; use chunking with a limit).
- All errors are thrown as `AppError(code, httpStatus, safeMessage, details?)`, and the centralized error handler maps them (see [§12](#12-api-standards)).
- Every DB call carries the request's `AbortSignal` / timeout where the driver supports it. Postgres `statement_timeout` is the backstop.

### 7.4 Validation and serialization decision

| Concern                                                 | Mechanism                                                                                                                                                                                                                                                                   | Reason                                                                        |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Request validation (body, params, querystring, headers) | **Zod 4** via `fastify-type-provider-zod` `validatorCompiler`                                                                                                                                                                                                               | One schema language shared with the web app. Full type inference in handlers. |
| Response **types**                                      | Zod schemas in `@forgestack/shared`                                                                                                                                                                                                                                         | Contract shared with the frontend                                             |
| Response **serialization**                              | **Default:** Zod `serializerCompiler`, which also strips unknown fields and prevents data leaks. **Hot paths** (measured): convert the Zod response schema with `z.toJSONSchema()` at startup and register it as a plain JSON Schema so Fastify uses `fast-json-stringify`. | Safety by default, speed where benchmarks show it matters                     |
| OpenAPI                                                 | `jsonSchemaTransform` from the type provider → `@fastify/swagger` (OpenAPI 3.1)                                                                                                                                                                                             | Docs generated from the same schemas                                          |

> Response schemas are **mandatory** on every route. They are the allowlist that prevents accidental leaks of fields like `password_hash`.

### 7.5 Graceful shutdown

On `SIGTERM`/`SIGINT` (`close-with-grace`, 10 s budget):

1. Readiness flips to failing (`/health/ready` → 503) so the proxy stops routing.
2. `fastify.close()` stops accepting connections and waits for in-flight requests.
3. The outbox worker finishes its current batch.
4. Close the `pg` pool, then `redis.quit()`.
5. Flush OpenTelemetry exporters.
6. Exit 0. On timeout, log and exit 1.

---

## 8. Frontend architecture

| Concern          | Decision                                                                                                                                                                                                                                                                                                |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Structure        | Feature-sliced (`src/features/<feature>`). Shared UI in `components/`. App wiring in `app/`.                                                                                                                                                                                                            |
| Routing          | React Router 8 **data mode** (`createBrowserRouter`) with route-level `lazy` imports for code splitting. Loaders prefetch via `queryClient.ensureQueryData` so data and code load in parallel.                                                                                                          |
| Server state     | **TanStack Query only.** Query keys come from a central factory (`lib/query-keys.ts`). Mutations invalidate precise keys. `staleTime` is set per query type (for example 30 s for lists, `Infinity` for static enums).                                                                                  |
| Client state     | Local `useState`/`useReducer`. Context only for truly global UI state (theme, toasts). **No Redux/Zustand** unless approved.                                                                                                                                                                            |
| Auth state       | Derived from the `['auth','session']` query (`GET /api/v1/auth/session`). There are no tokens in JS: the session cookie is HttpOnly. The **CSRF token** returned by that endpoint is kept **in memory only** (query cache / module variable). It is never stored in `localStorage` or `sessionStorage`. |
| Route protection | A `requireSession` loader redirects to `/login?next=…`. The `next` value is validated as a **relative path** to prevent open redirects. UI permission checks are **cosmetic only**; the API enforces everything.                                                                                        |
| API client       | `lib/api-client.ts`: `fetch` wrapper, `credentials: 'same-origin'`, adds `X-CSRF-Token` on non-GET requests, sets `Content-Type: application/json`, parses the standard envelope into `ApiError` (code, message, requestId), and retries once after `CSRF_INVALID` by refreshing the session.           |
| Validation       | Forms validate with the **same Zod schemas** as the API (`@forgestack/shared`). The server remains authoritative.                                                                                                                                                                                       |
| Forms            | Controlled components + Zod `safeParse` on submit (default). `react-hook-form` only with approval.                                                                                                                                                                                                      |
| Styling          | Tailwind CSS 4 (CSS-first `@theme` config) on design tokens (CSS variables) with light and dark themes; see [docs/DESIGN.md](docs/DESIGN.md). Icons: `lucide-react`. Font: Inter, self-hosted. No inline `<style>` injection in production, which keeps the CSP strict.                                 |
| Loading/error UX | Every query-driven view handles `pending`, `error` (with requestId shown for support) and `empty` states. Route-level `errorElement`. Skeletons for lists.                                                                                                                                              |
| XSS hygiene      | No `dangerouslySetInnerHTML` (ESLint `react/no-danger` as error). User URLs are rendered only after validating the `http:`/`https:` scheme. Task descriptions are plain text in v1.                                                                                                                     |
| Accessibility    | Semantic HTML, labelled inputs, focus management on route change and dialogs, WCAG 2.2 AA target. Text colours meet 4.5:1 in both themes; `prefers-reduced-motion` turns animations off; every drag and drop has a keyboard alternative.                                                                |
| Responsive       | Mobile-first Tailwind breakpoints.                                                                                                                                                                                                                                                                      |
| Env              | Only `VITE_`-prefixed, **non-secret** values reach the bundle. Never put secrets in frontend env.                                                                                                                                                                                                       |

---

## 9. Database strategy

- **PostgreSQL 18** is the only source of truth for business data.
- **Drizzle ORM** for schema definition and queries. Use the `sql` tagged template for native SQL; it is **parameterized**. `sql.raw()` is **banned** except for compile-time constant identifiers, and each use needs a code comment and reviewer sign-off.
- **IDs:** `uuid` primary keys defaulting to `uuidv7()`.
- **Timestamps:** `timestamptz` everywhere, stored in UTC.
- **Email uniqueness:** store `email` normalized to lower case, with a unique index on it.
- **Soft delete:** not by default. Use hard deletes plus audit log entries. Projects can be "archived" via a status column.
- **Migrations:** `drizzle-kit generate` produces SQL files that are **committed and reviewed**. They are applied by a dedicated migration job (`drizzle-kit migrate` or the programmatic migrator) using the **migrator role**. `drizzle-kit push` is allowed **only against a local throwaway DB**. Follow the expand → migrate → contract pattern for breaking changes. Use `SET lock_timeout = '5s'` in migrations and `CREATE INDEX CONCURRENTLY` on large tables (in a separate non-transactional migration).
- **Pooling:** `pg.Pool` per process. Start at `max = 10`, `idleTimeoutMillis = 30_000`, `connectionTimeoutMillis = 2_000`. Total connections across replicas plus the worker must stay below `max_connections` minus a reserve. Add PgBouncer (transaction mode) only when measurements show connection pressure.
- **Session-level guards for the app role:** `statement_timeout = 5s`, `idle_in_transaction_session_timeout = 10s`, `lock_timeout = 3s`.
- **Roles:**

| Role                  | Privileges                                                                                         |
| --------------------- | -------------------------------------------------------------------------------------------------- |
| `forgestack_owner`    | Owns schema. Used only by humans or break-glass.                                                   |
| `forgestack_migrator` | DDL on schema `app`. Used by the migration job only.                                               |
| `forgestack_app`      | `SELECT, INSERT, UPDATE, DELETE` on app tables. **`INSERT, SELECT` only on `audit_logs`**. No DDL. |
| `forgestack_readonly` | `SELECT` for analytics or debugging                                                                |

- **TLS in production:** `sslmode=verify-full` with the CA certificate.
- **Backups:** daily `pg_dump` (logical) for the learning environment. WAL archiving / PITR (for example pgBackRest) before any real data. Run a **restore drill** every quarter, because untested backups are not backups.

Schema, relationships and indexes: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#database-relationships) and [docs/PERFORMANCE.md](docs/PERFORMANCE.md#database-optimization).

---

## 10. Redis strategy

Redis is an **accelerator and coordinator, never a source of truth**. Losing all Redis data must cause only a temporary latency increase and a rate-limit reset.

| Use                        | Key pattern                                                             | TTL                                                              | Failure behaviour                                                 |
| -------------------------- | ----------------------------------------------------------------------- | ---------------------------------------------------------------- | ----------------------------------------------------------------- |
| Session lookup cache       | `sess:{sha256(token)}` → `{userId, role, csrfHash, expiresAt, version}` | `min(60 s, remaining session life)`                              | Fall back to Postgres                                             |
| Rate limiting              | `rl:{route}:{ip}`, `rl:login:{sha256(email)}`                           | window length                                                    | **Auth routes: fail closed (503).** Other routes: fail open + log |
| Permission cache           | `perm:{userId}:{projectId}` → role                                      | 60 s                                                             | Fall back to Postgres                                             |
| Project-scoped list cache  | `cache:proj:{projectId}:v{ver}:tasks:{queryHash}`                       | 30 s ± 10 % jitter                                               | Fall back to Postgres                                             |
| Cache version counters     | `ver:proj:{projectId}`                                                  | none (small, bounded by project count). Re-created at 0 on loss. | Recreate                                                          |
| Dashboard stats (per user) | `cache:user:{userId}:dash:v{ver}`                                       | 60 s ± jitter                                                    | Fall back to Postgres                                             |
| Stampede locks             | `lock:{cacheKey}` (`SET NX PX 5000`)                                    | 5 s                                                              | Proceed without lock                                              |

**Rules**

1. **Every key has a TTL** (except bounded version counters). `maxmemory-policy volatile-lru`. Alert on `evicted_keys > 0`.
2. Private data is cached **only** under keys that include the authorized subject (`userId`) or a resource whose access is re-checked before serving. Cached payloads are never shared across users unless they are identical for all authorized viewers **and** authorization was verified for this request.
3. Do not cache: password hashes, reset or verification tokens, raw session IDs, or any `/auth/*` response.
4. **Invalidation:** writes bump `ver:proj:{id}` (`INCR`) **after the DB transaction commits**, which invalidates every list variant at once. Membership changes `DEL perm:*` keys for the affected user and project, plus the session cache on role changes.
5. Use command timeouts (`commandTimeout: 200 ms`), `maxRetriesPerRequest: 1`, and the offline queue **disabled** for cache calls so a Redis stall cannot stall requests.
6. Security: no public port, ACL user with a password, dangerous commands disabled via ACL (`-@dangerous`, except what the app needs), TLS in production if Redis crosses hosts.

---

## 11. Authentication architecture

Summary here. Threat analysis and full controls are in [docs/SECURITY.md](docs/SECURITY.md). Sequence diagrams are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#authentication-flow).

### 11.1 Deployment topology decision: same-origin

- **Production:** `https://app.example/` serves the SPA and `https://app.example/api/*` proxies to Fastify. There is no CORS, cookies are first-party, and `SameSite=Lax` works.
- **Development:** the Vite dev server proxies `/api` → `http://localhost:3000`. This is the same model as production.
- `@fastify/cors` is registered **only** if a cross-origin client is ever approved, with an explicit origin allowlist and `credentials: true`. It never reflects arbitrary origins.

### 11.2 Session model

| Property              | Value                                                                                                                                                           |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identifier            | 32 bytes from `crypto.randomBytes`, base64url (256-bit entropy)                                                                                                 |
| Stored server-side as | `SHA-256(token)` (bytea, unique) in `sessions` table + Redis cache                                                                                              |
| Cookie name           | `__Host-fs_sid` in production. `fs_sid` in dev over plain HTTP.                                                                                                 |
| Cookie flags          | `HttpOnly; Secure (prod); SameSite=Lax; Path=/;` no `Domain`                                                                                                    |
| Idle timeout          | 24 h (sliding; `last_seen_at` updated at most once per 5 min to limit writes)                                                                                   |
| Absolute lifetime     | 30 days, then re-authentication is required                                                                                                                     |
| Step-up               | Password change, email change, MFA changes and session revocation of _others_ require a re-entered password if the last authentication was more than 10 min ago |
| Rotation              | A **new** session is created on login, password change, role change and MFA enable/disable. The old one is deleted.                                             |
| Revocation            | `DELETE` row + `DEL` cache key. "Log out everywhere" deletes all the user's sessions.                                                                           |
| Storage in browser    | Cookie only. **Never `localStorage`/`sessionStorage`.**                                                                                                         |

### 11.3 CSRF defence (layered)

1. `SameSite=Lax` cookie.
2. **Fetch Metadata / Origin check** on every state-changing method (`POST/PUT/PATCH/DELETE`): reject unless `Sec-Fetch-Site` is `same-origin` (or absent, which happens in older browsers and non-browser clients) **and** `Origin` (when present) exactly matches the configured app origin.
3. **Synchronizer token:** a per-session CSRF token, derived from the session token with HMAC-SHA256 so it can be returned again after a page reload without being stored in plaintext (only its hash is stored with the session), delivered by `GET /api/v1/auth/session` and sent as `X-CSRF-Token`. It is compared with `crypto.timingSafeEqual` on hashes. Pre-session endpoints (login, register, reset) rely on (1) + (2) plus mandatory `Content-Type: application/json`, which forces a CORS preflight that the server never approves cross-origin.
4. `GET` handlers never change state.

### 11.4 Password policy (ASVS-aligned)

- Minimum **12** characters (ASVS 5.0 recommends 8 as the minimum with 15 suggested; 12 balances learning UX and security). Maximum **128** characters (DoS bound). All Unicode is allowed after NFKC normalization. No composition rules. No forced periodic rotation.
- Reject passwords found in a bundled top-N common-passwords list (offline, no external call). An optional HIBP k-anonymity check is ❓.
- **Argon2id** parameters: start from the OWASP baseline **`m = 19 MiB (19456 KiB), t = 2, p = 1`** and **benchmark on target hardware** (Phase 2 exercise). Raise memory/time while p95 hash time stays ≤ ~250 ms and the concurrency budget holds. Parameters are encoded in the PHC string, so `needsRehash` upgrades hashes transparently on login.

---

## 12. API standards

Full conventions are summarized here. Each module's routes must follow them.

### 12.1 URLs and methods

- Base path: **`/api/v1`**. Breaking changes → `/api/v2` (both run side by side during deprecation, announced with a `Deprecation` and `Sunset` header).
- Plural, kebab-case nouns: `/projects`, `/projects/{projectId}/tasks`, `/tasks/{taskId}`, `/me/sessions`.
- Nest **at most one level** (collection under parent). Direct item access uses the top-level route.
- Methods: `GET` (safe, cacheable), `POST` (create or action), `PATCH` (partial update), `PUT` (full replace, rarely used), `DELETE`. Non-CRUD actions use sub-resources: `POST /tasks/{id}/complete` is acceptable when it represents a domain action.
- JSON bodies use **camelCase**. The database uses snake_case. Drizzle maps between them.

### 12.2 Response envelope

```json
// success (single)
{ "success": true, "data": { "id": "0193…", "name": "Website" } }

// success (collection)
{
  "success": true,
  "data": [ { "id": "…" } ],
  "meta": { "pagination": { "limit": 20, "nextCursor": "eyJ…", "hasMore": true } }
}

// error
{
  "success": false,
  "error": {
    "code": "VALIDATION_FAILED",
    "message": "Request validation failed",
    "details": [ { "path": "title", "issue": "too_small" } ],
    "requestId": "c1f3…"
  }
}
```

- `details` never echoes raw input values.
- `requestId` matches the `x-request-id` response header and the log line.

### 12.3 Status codes and error codes

| HTTP            | `error.code` examples                                                 | When                                                                                                                                              |
| --------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| 200 / 201 / 204 | —                                                                     | OK / Created (+ `Location`) / No content                                                                                                          |
| 400             | `VALIDATION_FAILED`, `INVALID_CURSOR`, `INVALID_TOKEN`, `BAD_REQUEST` | Schema or semantic validation; `INVALID_TOKEN` for an invalid, used or expired email link; `BAD_REQUEST` for malformed bodies (e.g. invalid JSON) |
| 401             | `UNAUTHENTICATED`, `SESSION_EXPIRED`, `INVALID_CREDENTIALS`           | Missing or invalid session; wrong email or password (one code for both)                                                                           |
| 403             | `FORBIDDEN`, `CSRF_INVALID`, `REAUTH_REQUIRED`, `EMAIL_NOT_VERIFIED`  | Authenticated but not allowed on a resource the caller **may know exists**; `EMAIL_NOT_VERIFIED` only after a correct password                    |
| 404             | `RESOURCE_NOT_FOUND`                                                  | Not found **or** not visible to the caller (prevents IDOR existence probing)                                                                      |
| 409             | `CONFLICT`, `VERSION_CONFLICT`                                        | Uniqueness or optimistic-concurrency conflicts                                                                                                    |
| 413             | `PAYLOAD_TOO_LARGE`                                                   | Body limit                                                                                                                                        |
| 415             | `UNSUPPORTED_MEDIA_TYPE`                                              | Non-JSON body                                                                                                                                     |
| 422             | `BUSINESS_RULE_VIOLATION`                                             | Valid shape, invalid domain state                                                                                                                 |
| 429             | `RATE_LIMITED` (+ `Retry-After`)                                      | Rate limiting                                                                                                                                     |
| 500             | `INTERNAL_ERROR`                                                      | Unexpected. Generic message, details only in logs.                                                                                                |
| 503             | `SERVICE_UNAVAILABLE`                                                 | Overload (under-pressure), shutdown, dependency outage                                                                                            |

Error codes are a closed enum in `@forgestack/shared/errors`. Stack traces, SQL, driver error text and internal IDs are **never** returned.

### 12.4 Pagination, filtering, sorting

- Lists are **always paginated**: `?limit=` (default 20, **max 100**) and `?cursor=` (opaque base64url of the last row's sort key + id).
- Filters are explicit, allowlisted query params: `?status=open&assigneeId=…&q=search`. Sorting uses `?sort=createdAt|-createdAt|dueDate|priority`, validated against an enum and mapped to fixed SQL (never interpolated).
- No total counts on large lists by default (`COUNT(*)` is expensive). Dedicated count endpoints are cached when needed.

### 12.5 Other conventions

- **Auth requirement** is declared per route (`config: { auth: 'required' | 'optional' | 'none', permission?: '…' }`) and documented in OpenAPI (`security: [{ sessionCookie: [] }]`, plus `csrfToken` on writes; `plugins/openapi.ts`).
- **Rate limit** declared per route (`config: { rateLimit: … }`), defaults in [docs/SECURITY.md](docs/SECURITY.md#rate-limiting-policy).
- **Idempotency:** `PATCH`/`PUT`/`DELETE` are idempotent by design. Non-idempotent creates may later accept `Idempotency-Key` (roadmap exercise).
- **Optimistic concurrency:** mutable resources carry `version` (int). `PATCH` requires `If-Match: "<version>"` or a `version` field and returns `409 VERSION_CONFLICT` on mismatch.
- **Caching headers:** authenticated JSON defaults to `Cache-Control: private, no-store`. Explicitly cacheable reads may use `private, no-cache` + `ETag`.
- **OpenAPI:** generated at `/api/docs` in dev. In production it is disabled or behind admin auth. A JSON spec artifact is exported in CI for client generation and contract review.

---

## 13. Security standards

- **Reference standards:** OWASP **ASVS 5.0** (target **Level 2**) for verification and the **OWASP Top 10 (2025)** for threat awareness.
- Full threat model, controls and test matrix: **[docs/SECURITY.md](docs/SECURITY.md)**.

Non-negotiables (summary):

1. Server-side authorization on every request. Ownership/membership is checked **in the query** (scoped `WHERE`), not after fetching.
2. Parameterized SQL only.
3. Argon2id for passwords. SHA-256 hashes for high-entropy tokens. No custom cryptography.
4. Opaque, HttpOnly, Secure, SameSite session cookies. No tokens in web storage.
5. CSRF layered defence on all state-changing requests.
6. Strict CSP on the SPA. Helmet headers on the API.
7. Rate limiting on all auth endpoints, plus a global per-IP limit.
8. Request body and field size limits, a pagination maximum, and DB statement timeouts.
9. Secrets only via environment or a secret manager. `.env` is git-ignored. Dev and prod credentials are separate.
10. PostgreSQL and Redis are never publicly reachable.
11. Logs never contain passwords, tokens, cookies, session IDs, or full request bodies.
12. Dependencies are scanned in CI. Critical/high vulnerabilities block merges unless a documented exception exists.

---

## 14. Performance standards

- **No performance claim without a measurement.** Results go in `perf/results/` with environment details (see [docs/PERFORMANCE.md](docs/PERFORMANCE.md#benchmark-methodology)).
- Provisional targets (to be validated on real hardware): cached authenticated read p95 ≤ 25 ms, indexed DB read p95 ≤ 50 ms, write p95 ≤ 75 ms, error rate < 0.1 %, event-loop delay p99 ≤ 50 ms. Full table: [docs/PERFORMANCE.md](docs/PERFORMANCE.md#performance-targets-provisional).
- Mandatory practices: response schemas, no `SELECT *` (explicit column lists), no N+1 (joins, `inArray` batch loading, or Drizzle relational queries), keyset pagination, indexes justified by `EXPLAIN (ANALYZE, BUFFERS)`, cache-aside with TTL + version invalidation, bounded concurrency, and event-loop lag monitoring.
- Avoid premature optimization: add caching only for endpoints that measurements show are hot or slow.

---

## 15. Testing strategy

| Level             | Tooling                                                                                                      | Scope                                                                                                                                                                             | Runs                                                        |
| ----------------- | ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Unit              | Vitest                                                                                                       | Policies, validators, pure services, utils, cursor encode/decode, error mapping. API unit tests use no DB/Redis.                                                                  | Every commit (fast)                                         |
| Integration (API) | Vitest + `app.inject()` + **real PostgreSQL 18 & Redis 8** (Compose `test` profile or CI service containers) | Routes end to end through the DB: auth, authorization, transactions, cache behaviour, rate limits                                                                                 | Every PR                                                    |
| Security          | Vitest integration suites tagged `security`                                                                  | Auth bypass, IDOR matrix, SQL-injection payloads, XSS payload storage/rendering, CSRF rejection, rate limits, session expiry/rotation, reset-token single use, enumeration timing | Every PR                                                    |
| Frontend          | Vitest + Testing Library ✅ (jsdom)                                                                          | Components, hooks, form validation, api-client error mapping                                                                                                                      | Every PR                                                    |
| Contract          | Shared Zod schemas + OpenAPI snapshot diff                                                                   | Breaking API changes fail CI                                                                                                                                                      | Every PR                                                    |
| E2E (optional)    | Playwright ❓                                                                                                | Critical journeys: register → verify → login → create project → task                                                                                                              | Nightly / pre-release                                       |
| Performance       | **k6** (autocannon allowed for micro-benchmarks)                                                             | Read-heavy, write-heavy, DB-heavy, cache hit/miss, login under load                                                                                                               | Manual + scheduled. A smoke run with thresholds runs in CI. |

**Test data rules:** each integration test file gets an isolated schema or truncates tables in `beforeEach`. Factories build valid entities. Tests never depend on execution order. Passwords in tests use reduced Argon2 parameters **only** via test config, never in production config.

**Coverage targets (provisional):** ≥ 90 % lines on `policies.ts` and `auth` module. ≥ 80 % overall API lines. Coverage is a signal, not a goal.

Details: [docs/SECURITY.md](docs/SECURITY.md#security-testing) and [docs/PERFORMANCE.md](docs/PERFORMANCE.md#benchmark-methodology).

---

## 16. Observability

| Signal      | Implementation                                                                                                                                                                                                                                                                                                  |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Logs        | Pino JSON to stdout. Fields: `time, level, msg, reqId, traceId, spanId, userId (when authenticated), route, statusCode, responseTime`. `pino-pretty` in dev only. Redaction list in [docs/SECURITY.md](docs/SECURITY.md#logging-and-sensitive-data).                                                            |
| Request IDs | `x-request-id` header in and out (inbound accepted only from the trusted proxy). Included in error bodies.                                                                                                                                                                                                      |
| Traces      | OpenTelemetry NodeSDK, `@fastify/otel` (official Fastify instrumentation), `pg`, `ioredis`, `http`, `undici` instrumentations. W3C `traceparent` propagation. Parent-based ratio sampling (100 % in dev, for example 10 % in prod, always keeping errors via tail sampling at the Collector).                   |
| Metrics     | OTel metrics → OTLP → Collector → Prometheus. HTTP server duration histograms (semantic conventions), DB pool usage (total, idle, waiting), Redis command duration, cache hit/miss counters per cache name, rate-limit rejections, outbox lag, event-loop delay (`runtime-node` instrumentation), heap/RSS, GC. |
| Errors      | 5xx are logged at `error` with stack (server side only) and recorded as span exceptions. Dashboards/alerts on error rate. A dedicated error tracker (for example Sentry) is ❓.                                                                                                                                 |
| Health      | `GET /health/live`: process up, no dependency checks. `GET /health/ready`: Postgres `SELECT 1` and Redis `PING` with 500 ms timeouts, plus under-pressure state. Not under `/api/v1`. Not exposed publicly by the proxy, or exposed with a minimal body.                                                        |
| Local stack | `grafana/otel-lgtm` ❓ in Compose profile `observability`.                                                                                                                                                                                                                                                      |

---

## 17. Mandatory development rules

All developers and AI agents **must**:

**Before implementing a feature**

1. Read this file and the relevant doc in `docs/`.
2. Follow the established stack. Do not add libraries outside [§2](#2-technology-stack-and-versions) without approval (record it in `docs/adr/`).
3. Respect the security requirements ([§13](#13-security-standards), [docs/SECURITY.md](docs/SECURITY.md)).
4. Consider performance implications ([§14](#14-performance-standards)).
5. Write tests at the appropriate levels ([§15](#15-testing-strategy)).
6. Update documentation and status markers when behaviour or architecture changes.

**Never**

- Replace mandatory technologies without authorization.
- Introduce unnecessary frameworks or dependencies.
- Store passwords in plaintext or with a fast hash.
- Store authentication tokens or session IDs in `localStorage`/`sessionStorage`.
- Expose PostgreSQL or Redis publicly (including `0.0.0.0` port bindings).
- Trust frontend authorization.
- Skip input validation or response schemas.
- Introduce unbounded database queries or unpaginated list endpoints.
- Cache private information without a subject-scoped key and authorization check.
- Log secrets, tokens, cookies or passwords.
- Claim security or performance properties without evidence (tests, benchmarks).
- Mark something ✅ Implemented without passing tests.

---

## 18. Development standards

| Area         | Standard                                                                                                                                                                                                              |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TypeScript   | `strict: true`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `verbatimModuleSyntax`, `erasableSyntaxOnly`, `module: NodeNext` (API) / `bundler` (web). ESM only.                   |
| `any`        | Forbidden (`@typescript-eslint/no-explicit-any: error`). Use `unknown` + narrowing. Use Zod at trust boundaries.                                                                                                      |
| Public types | Exported functions in `index.ts` / shared package declare explicit return types.                                                                                                                                      |
| Lint         | ESLint flat config: `typescript-eslint` strict-type-checked, `no-floating-promises`, `no-misused-promises`, `react-hooks`, `no-restricted-imports` for module boundaries, `react/no-danger`.                          |
| Format       | Prettier (default config + `printWidth: 100`). Enforced in CI.                                                                                                                                                        |
| Env          | `config/env.ts` parses `process.env` with Zod at startup and fails fast. No `process.env` access elsewhere. `.env.example` documents every variable.                                                                  |
| Naming       | Files `kebab-case.ts`. React components `PascalCase.tsx`. Variables/functions `camelCase`. Types `PascalCase`. DB tables/columns `snake_case`, tables plural. Env vars `UPPER_SNAKE`. Error codes `UPPER_SNAKE`.      |
| Git          | Trunk-based with short-lived branches `feat/…`, `fix/…`, `docs/…`, `chore/…`. **Conventional Commits.** PRs need green CI + one review (self-review checklist for a solo learner). Squash merge. `main` is protected. |
| ADRs         | Significant decisions go in `docs/adr/NNNN-title.md` (context, decision, consequences).                                                                                                                               |
| Dependencies | Each new dependency needs a justification in the PR: what it does, why the stack can't, maintenance status, size, license.                                                                                            |

---

## 19. Deployment strategy

| Stage                   | Approach                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Local dev               | `docker compose up` (Postgres, Redis, Mailpit, optional `observability` profile) with ports bound to **127.0.0.1**. API and web run on the host with `tsx watch` / `vite`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| CI                      | ✅ **Today:** install → format → lint → typecheck → unit → migrations → integration → build → API image build + smoke test. 📋 **Planned:** OpenAPI diff, dependency/secret/image scans. GitHub Actions: install (frozen lockfile) → lint → typecheck → unit → integration (service containers) → build → OpenAPI diff → dependency/secret/image scans → Docker build. Actions are pinned by commit SHA. `permissions: contents: read` by default.                                                                                                                                                                                                                                 |
| Images                  | ✅ **Today** (`apps/api/Dockerfile`): multi-stage `node:26.15-trixie-slim` build → same-image runtime, prod dependencies only, non-root `node` user, application files owned by root (read-only for the process). 📋 **Planned:** distroless runtime, pinned digests, image scanning. Target: multi-stage: `node:26-trixie-slim` (or `bookworm`) build stage → `gcr.io/distroless/nodejs26-debian*` or `node:26-*-slim` runtime (same libc, see C8). Non-root user, no shell/package manager in runtime where possible, `NODE_ENV=production`, prod dependencies only, read-only root FS, `HEALTHCHECK` (or orchestrator probes). Tag with the git SHA. Never `latest` in deploys. |
| Staging (free tier)     | ✅ **Live since 2026-12-10.** Vercel serves the SPA and proxies `/api/*` to the API on Render (Docker image from `apps/api/Dockerfile`). Neon PostgreSQL 18 and Upstash Redis. A push to `main` → CI → migrations → Render deploy hook. Setup and constraints: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).                                                                                                                                                                                                                                                                                                                                                                           |
| Prod-like (single host) | `docker-compose.prod.yml`: proxy (Caddy ❓) publishes 80/443. `api` (≥2 replicas), `worker`, `postgres`, `redis` on an internal network with **no published ports**. Secrets come from Docker secrets or env files outside the repo.                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Migrations              | A one-off `migrate` service/job runs before the new API version starts (expand/contract keeps old and new versions compatible).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| HTTPS                   | TLS terminated at the proxy. HSTS (`max-age=31536000; includeSubDomains` after verification, then consider preload). HTTP → HTTPS redirect.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Secrets                 | Dev: `.env` (git-ignored). Prod: secret manager or Docker secrets. Separate credentials per environment. Rotation procedure documented in [docs/SECURITY.md](docs/SECURITY.md#secrets-management).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Rollback                | Previous image tag redeploy. Migrations are backward compatible (expand/contract), so rollback does not need a down-migration.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

---

## 20. Implementation status tracker

| Area                                                   | Status                                                                                                                                            |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Documentation baseline (this file + `docs/*`)          | ✅ Implemented (2026-12-09)                                                                                                                       |
| Monorepo, tooling, Docker dev env (Phase 1)            | 🟡 In progress: CI green; awaiting the owner's local Docker run (clean clone + `docker compose ps`)                                               |
| Staging environment (Vercel + Render + Neon + Upstash) | ✅ Implemented (2026-12-10), see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)                                                                         |
| Authentication (Phase 2)                               | ✅ Implemented (2026-12-10)                                                                                                                       |
| Security hardening (Phase 3)                           | ✅ Closed by the owner (2026-12-14): CSRF and rate limiting implemented; helmet/CSP and the security suite skipped; deny-by-default shipped in 4a |
| Projects, tasks, RBAC (Phase 4)                        | ✅ Implemented (2026-12-14): 4a–4g merged (PRs #15–#21), every acceptance criterion met                                                           |
| UI redesign (between Phases 4 and 5)                   | ✅ Implemented (2026-12-14, PR #22): design tokens, light/dark themes, app shell, command menu, kanban drag and drop, settings; no API changes    |
| Caching and query optimization (Phase 5)               | 🟡 In progress: 5a (seed, k6, load-test workflow, uncached baseline) in review                                                                    |
| Quality: tests, load tests, observability (Phase 6)    | 📋 Proposed                                                                                                                                       |
| Production readiness (Phase 7)                         | 📋 Proposed                                                                                                                                       |
| MFA (Phase 8, optional)                                | 📋 Proposed                                                                                                                                       |

Phase details and acceptance criteria: [docs/ROADMAP.md](docs/ROADMAP.md).
