# ForgeStack: Staging deployment (free tier)

|                   |                                                                                                                |
| ----------------- | -------------------------------------------------------------------------------------------------------------- |
| **Status**        | ✅ Live since 2026-12-10: web <https://forgestack-gilt.vercel.app>, API <https://forgestack-api.onrender.com>. |
| **Last reviewed** | 2026-12-09                                                                                                     |
| **Parent**        | [STACK.md §19](../STACK.md#19-deployment-strategy)                                                             |

This environment is **staging**: free tiers, no SLA, and no real user data until Phase 3 (security hardening) is done. Production readiness remains [Phase 7](ROADMAP.md#phase-7--production-readiness).

## Topology

```text
Browser ──HTTPS──▶ Vercel (static SPA + CDN)
                     ├── /*      → apps/web/dist (index.html fallback)
                     └── /api/*  → rewrite (proxy) → Render web service (Docker, Fastify)
                                                        ├── Neon PostgreSQL 18 (TLS)
                                                        └── Upstash Redis (TLS)
```

- The browser only ever talks to the Vercel origin, so the **same-origin** design ([STACK.md §11.1](../STACK.md#111-deployment-topology-decision-same-origin)) holds: no CORS, first-party cookies.
- Vercel acts as the reverse proxy. Security headers and the SPA CSP are set in [`apps/web/vercel.json`](../apps/web/vercel.json).

## How a change reaches staging

```text
git push main ──▶ Vercel builds & deploys the web app (its own Git integration)
              └─▶ GitHub Actions "CI" ──(success)──▶ "Deploy (staging)":
                     1. pnpm db:migrate        (Neon, migrator role)
                     2. POST Render deploy hook (API image built from apps/api/Dockerfile)
```

Pull requests get a **Vercel preview URL** automatically. Render's own auto-deploy is off (`autoDeployTrigger: off` in [`render.yaml`](../render.yaml)), so migrations always run **before** the new API version starts.

## Free-tier constraints to remember

| Service        | Constraint                                                                                 | Consequence                                                                                                                                                       |
| -------------- | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Render (free)  | Sleeps after 15 min idle. Waking takes about 1 min. 750 h/month per workspace. 512 MB RAM. | The first request after idle is slow or may time out through the Vercel proxy: retry. **Never benchmark here** (see PERFORMANCE.md).                              |
| Neon (free)    | 1 GB storage per project, 100 CU-hours/month, scales to zero after 5 min                   | Fine for staging. Use the **direct** (non-pooler) host: the API has its own pool, and PgBouncer rejects the `statement_timeout` startup parameter the pool sends. |
| Upstash (free) | 256 MB, 500K commands/month                                                                | The Render health check uses `/health/live` (no Redis call). Readiness is for local and CI use.                                                                   |
| Upstash ACL    | The default user has full command access                                                   | Unlike the Docker setup, dangerous commands are not blocked. Documented deviation, acceptable for staging only.                                                   |
| Vercel (Hobby) | Personal, non-commercial use                                                               | Move to a paid plan if ForgeStack becomes commercial.                                                                                                             |

Limits change: confirm them on each provider's pricing page.

## One-time setup

Do the steps in order. Values marked 🔒 are secrets: paste them only into the provider dashboards or `gh secret set`. Never put them in the repo or in chat.

### 1. Neon (PostgreSQL)

> ✅ **Done 2026-12-09** for project `green-pond-34384177` (PostgreSQL 18, London): roles created via SQL (no `neon_superuser` membership), migration `0000_init_users` applied, app role verified (DML only, `statement_timeout` 5 s), GitHub secret `MIGRATOR_DATABASE_URL` set in environment `staging`. The generated connection strings are in the git-ignored `.env.staging` on the owner's machine.
>
> Use `sslmode=verify-full`: `pg` treats `require` as `verify-full` today, but will switch to weaker libpq semantics in its next major version.

1. Create a project at <https://console.neon.tech>: **Postgres 18**, a European region (Frankfurt is closest to Render's Frankfurt region; London also works, at about 10–15 ms more latency), database `neondb`.
2. Generate three strong passwords locally:
   ```bash
   node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"
   ```
3. Open the **SQL Editor**, paste [`docs/deploy/neon-setup.sql`](deploy/neon-setup.sql), replace the three `REPLACE_ME` values, and run it. The final query must list the three `forgestack_*` roles with **no** `neon_superuser` membership.
4. From **Connect**, copy the **direct** connection host (no `-pooler` in the hostname) and build:
   - 🔒 `DATABASE_URL = postgres://forgestack_app:<app-password>@<host>/neondb?sslmode=verify-full`
   - 🔒 `MIGRATOR_DATABASE_URL = postgres://forgestack_migrator:<migrator-password>@<host>/neondb?sslmode=verify-full`

### 2. Upstash (Redis)

> ✅ **Done 2026-12-09:** database `forgestack-staging` (id `4818a932-0f78-4648-acb7-21946c5548ab`, free plan), primary region **eu-central-1 (Frankfurt)**, TLS on, eviction **off**. Connected over TCP with ioredis (`rediss://`), not the REST API: verified PING and SET/GET with TTL. `REDIS_URL` is in the git-ignored `.env.staging`. The plan reports a 64 MiB memory threshold and a 250 MB disk threshold.

1. Create a Redis database at <https://console.upstash.com>, region **eu-central-1 (Frankfurt)**, TLS enabled.
2. Copy the connection string in `rediss://` form: 🔒 `REDIS_URL = rediss://default:<password>@<host>:6379`.

### 3. Render (API)

> ✅ **Done 2026-12-10:** Blueprint applied, service `forgestack-api` (Frankfurt, free) at `https://forgestack-api.onrender.com`, with `APP_ORIGIN=https://forgestack-gilt.vercel.app`.

1. At <https://dashboard.render.com> choose **New → Blueprint**, connect the GitHub repo `forgestack`, and select branch `main`. Render reads [`render.yaml`](../render.yaml).
2. When prompted, set:
   - `APP_ORIGIN = https://<your-vercel-project>.vercel.app` (update it after step 5 if the name differs)
   - 🔒 `DATABASE_URL`, 🔒 `REDIS_URL` from steps 1–2.
3. Note the service URL. If it is not `https://forgestack-api.onrender.com`, update the `destination` in [`apps/web/vercel.json`](../apps/web/vercel.json).
4. **Settings → Deploy Hook**: copy 🔒 `RENDER_DEPLOY_HOOK_URL`.

### 3b. Resend (staging email, Phase 2e)

1. Create a Resend account with the address that should receive staging email (the super admin address). Without a verified domain, Resend delivers only to that address, from `onboarding@resend.dev`.
2. **API Keys → Create**, permission **Sending access** only.
3. In Render → `forgestack-api` → **Environment**, set 🔒 `SMTP_PASSWORD` to the key **before** deploying a `render.yaml` with `SMTP_USER`: the API refuses to start with only one of the two. The other SMTP values and `OUTBOX_WORKER_IN_PROCESS=true` come from [`render.yaml`](../render.yaml); if the service does not sync the Blueprint, add them in the dashboard with the same values.
4. Rotate the key by creating a new one, updating Render, then deleting the old one in Resend.

### 4. GitHub (deploy secrets)

> ✅ **Done 2026-12-10:** `MIGRATOR_DATABASE_URL` and `RENDER_DEPLOY_HOOK_URL` set in environment `staging`.

Create the `staging` environment and its secrets. `gh` prompts for each value, so nothing is echoed or stored in shell history:

```bash
gh api -X PUT repos/Mcabral18/forgestack/environments/staging
gh secret set MIGRATOR_DATABASE_URL --env staging
gh secret set RENDER_DEPLOY_HOOK_URL --env staging
```

### 5. Vercel (web)

> ✅ **Done 2026-12-10:** project deployed at `https://forgestack-gilt.vercel.app` (Root Directory `apps/web`, no environment variables: the frontend must never hold secrets). `forgestack.vercel.app` was already taken by another owner.

1. At <https://vercel.com/new>, import the GitHub repo `forgestack`.
2. **Root Directory:** `apps/web`. The framework (Vite) and the commands come from `vercel.json`.
3. Deploy, then copy the production URL into Render's `APP_ORIGIN` if it changed.

### 6. First deploy

1. Apply the first migration once by hand (afterwards the Deploy workflow does it):
   ```bash
   MIGRATOR_DATABASE_URL='<value>' pnpm db:migrate
   ```
2. In Render, run **Manual Deploy → Deploy latest commit** once.
3. Open `https://<vercel-url>/status`. It should show the API metadata. The first load may take about 1 min while Render wakes up.

## Verification checklist

- [x] `https://<vercel-url>/status` shows `forgestack-api` / `v1`.
- [x] `https://<vercel-url>/api/v1/meta` returns the success envelope (proxied by Vercel).
- [x] `https://<vercel-url>/api/docs` returns 404 (docs are disabled in production).
- [x] Response headers on `/` include the CSP and `X-Frame-Options: DENY`.
- [x] A push to `main` runs CI, then **Deploy (staging)**: migrations, then the Render deploy. Verified 2026-12-10 on the PR #3 merge (CI run 48436644640 → Deploy run 48436925014; deploy hook called; `/health/ready` 200).
- [x] In the Neon SQL editor, `SELECT * FROM drizzle.__drizzle_migrations` lists the applied migrations.

## Observed behaviour (2026-12-10)

- **Neon cold start:** after 5 min idle the Neon compute suspends. The first `/health/ready` checks then report `database: down` because waking takes longer than the 500 ms readiness timeout. They turn `up` within seconds. Readiness is not used by Render (it probes `/health/live`), so this does not cause restarts. Afterwards readiness answered in about 120 ms end to end.
- **Render cold start:** the first request after 15 min idle can take about 1 min.
- **SMTP ports on Render free:** outbound 25, 465 and 587 are blocked (since September 2025). With `SMTP_PORT=587` every send ended in `Connection timeout` and the job was retried. Resend also accepts STARTTLS on **2587**, which is not blocked; staging uses it.
- **Migrations run before the new API is live.** The deploy hook only starts a Render build, which takes a few minutes, while the migration is already applied. So a migration must never write data the running (old) API cannot read. Seen on 2026-12-10: after the `super_admin` CHECK change, a super admin account created right away got `500` on login for about a minute, because the old API could not serialize the new role. Wait for the new version (or keep new values out of the data) before using them.

## Rollback

- **Web:** in Vercel, promote a previous deployment (instant).
- **API:** in Render, redeploy a previous commit. Migrations are expand/contract (STACK.md §9), so older API versions stay compatible with the newer schema.
