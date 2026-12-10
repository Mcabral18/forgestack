# ADR 0001: Run the outbox worker inside the API process in staging

|            |                                                                                                                           |
| ---------- | ------------------------------------------------------------------------------------------------------------------------- |
| **Status** | ✅ Accepted (2026-12-10, approved by the project owner)                                                                   |
| **Phase**  | 2 (Authentication)                                                                                                        |
| **Scope**  | Staging only. Local development and production keep a separate worker process.                                            |
| **Links**  | [ARCHITECTURE.md → Asynchronous work](../ARCHITECTURE.md#asynchronous-work-the-outbox), [DEPLOYMENT.md](../DEPLOYMENT.md) |

## Context

The architecture has one codebase with two entrypoints: `server.ts` (HTTP) and `worker.ts` (outbox processor). They run as separate processes, so a slow SMTP server or a burst of jobs never competes with request handling, and each can be scaled and restarted on its own.

Staging runs on Render's free tier, which offers web services only. Background workers are paid (about 7 USD/month), and the project's hosting must stay free. Without a worker, verification and password-reset emails would never leave the outbox in staging.

## Decision

Add a configuration flag, `OUTBOX_WORKER_IN_PROCESS` (default `false`). When it is `true`, `buildApp()` creates the same worker that `worker.ts` runs and ties it to the Fastify lifecycle:

- it starts on `onReady`;
- on `onClose` it stops first (waiting for its current batch), then the database pool closes.

The flag requires SMTP settings (`SMTP_HOST`, `EMAIL_FROM`): startup fails otherwise. Only the staging service sets it.

## Consequences

- ✅ Staging sends real email at no cost, and exercises the same worker code as production.
- ✅ The worker is safe to run next to other workers (`FOR UPDATE SKIP LOCKED`), so turning the flag on in more than one instance cannot double-send.
- ⚠️ Email jobs share the API's CPU, event loop and connection pool. The worker processes jobs sequentially with a 2-connection budget, which is acceptable for staging traffic.
- ⚠️ Render free instances sleep after about 15 minutes without HTTP traffic. Jobs enqueued during a request are processed while the instance is awake (the request itself wakes it), so emails are not lost, only delayed if the instance sleeps mid-batch; the lease reaper returns those jobs to the queue on the next wake-up.
- ❌ Not for production: there, run `node dist/worker.js` as its own service (same image, different command).

## Alternatives considered

| Option                                  | Why not                                                         |
| --------------------------------------- | --------------------------------------------------------------- |
| Paid Render background worker           | Breaks the free-hosting constraint.                             |
| Send email synchronously in the request | Loses emails on crash and couples response time to SMTP.        |
| External cron hitting an internal route | Adds an exposed trigger endpoint and another service to secure. |
