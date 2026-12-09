# Instructions for AI agents working on ForgeStack

1. **Read [STACK.md](STACK.md) first.** It is the single source of truth. Then read the doc in `docs/` relevant to your task (ARCHITECTURE, SECURITY, PERFORMANCE, ROADMAP).
2. Work only within the **current roadmap phase** ([docs/ROADMAP.md](docs/ROADMAP.md)). Do not scaffold future phases.
3. Use only the technologies in STACK.md §2. Anything marked ❓ or not listed needs explicit user approval. Ask before adding it.
4. Follow the mandatory rules in STACK.md §17. Never store tokens in web storage, never expose Postgres/Redis, never trust frontend authorization, never write unbounded queries, never log secrets.
5. Every change ships with tests at the appropriate level. A feature is ✅ Implemented only when its acceptance criteria pass.
6. Never claim performance or security properties without evidence (tests, benchmark records in `perf/results/`).
7. When behaviour or architecture changes, update the docs and the status markers in the same change.
8. Before committing, run: `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test` (and `pnpm test:integration` with Docker running).
