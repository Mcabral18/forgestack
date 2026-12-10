# ForgeStack

A learning project that shows how to build a **fast, secure, scalable and professionally engineered** full-stack application with React, Node.js (Fastify), PostgreSQL (Drizzle ORM) and Redis.

The application is a modular **project and task management platform**. It covers auth, RBAC, projects, tasks, notifications, a dashboard and audit logs, and it is built as a **modular monolith**.

> **Status (2026-12-10):** [Phase 1 — Foundation](docs/ROADMAP.md#phase-1--foundation) is implemented (a running skeleton: API + web + PostgreSQL + Redis, no business features yet). **Staging:** web <https://forgestack-gilt.vercel.app> · API <https://forgestack-api.onrender.com>.

## Documentation

| Document                                     | Purpose                                                                                                                                                |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [STACK.md](STACK.md)                         | **Single source of truth:** stack, versions, architecture, standards, rules                                                                            |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Diagrams, components, request lifecycle, auth flows, data model                                                                                        |
| [docs/SECURITY.md](docs/SECURITY.md)         | Threat model, controls, session handling, security tests, incident response                                                                            |
| [docs/PERFORMANCE.md](docs/PERFORMANCE.md)   | Performance design, DB/cache strategy, benchmark methodology, provisional targets                                                                      |
| [docs/ROADMAP.md](docs/ROADMAP.md)           | Phased plan with dependencies, acceptance criteria and exercises                                                                                       |
| [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)   | **Start here as a developer:** how the repo is configured today (tooling, env vars, environments, DB roles, migrations, tests, CI/CD, troubleshooting) |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)     | Free-tier staging: Vercel + Render + Neon + Upstash, one-time setup, auto-deploy flow                                                                  |

## Stack at a glance

React 19 · Vite 8 · Tailwind CSS 4 · TanStack Query 5 · React Router 8 · Zod 4 · Node.js 26 LTS · TypeScript 6.0 · Fastify 5 · Pino · PostgreSQL 18 · Drizzle ORM · Redis 8 · Argon2id · Vitest · k6 · OpenTelemetry · Docker · GitHub Actions

## Getting started

### Prerequisites

- **Node.js 26 LTS** (see `.nvmrc`; Node 24.11+ also works)
- **pnpm 12**: `npm install -g pnpm@12`
- **Docker** with Docker Compose v2

### First run

```bash
cp .env.example .env            # development-only credentials; never commit .env
pnpm install
docker compose up -d --wait     # PostgreSQL 18 + Redis 8, bound to 127.0.0.1 only
pnpm db:migrate                 # applies migrations as the migrator role
pnpm dev                        # API on :3000, web on http://localhost:5173
```

Open http://localhost:5173/status to see the web app calling the API. Swagger UI: http://localhost:3000/api/docs (development only).

### Useful commands

| Command                 | What it does                                                               |
| ----------------------- | -------------------------------------------------------------------------- |
| `pnpm dev`              | API (tsx watch) + web (Vite) in parallel                                   |
| `pnpm test`             | Unit tests (no Docker needed)                                              |
| `pnpm test:integration` | Integration tests against real PostgreSQL and Redis (Docker running)       |
| `pnpm lint`             | ESLint, including module-boundary and security rules                       |
| `pnpm typecheck`        | TypeScript in every package                                                |
| `pnpm format`           | Prettier                                                                   |
| `pnpm build`            | Production builds (`packages/shared`, `apps/api`, `apps/web`)              |
| `pnpm db:generate`      | Generate a SQL migration from schema changes (review it before committing) |
| `pnpm db:migrate`       | Apply migrations                                                           |

### How the shared package is resolved

`@forgestack/shared` is consumed **from source** in development and tests: the custom export condition `@forgestack/source` serves tsc and tsx, and a Vite alias serves Vite and Vitest. Production builds use its compiled `dist/`, which `pnpm build` produces first.
