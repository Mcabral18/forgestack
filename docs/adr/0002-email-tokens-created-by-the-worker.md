# ADR 0002: Email tokens are created by the outbox worker, never stored in plaintext

|            |                                                                                                                                                                   |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status** | ✅ Accepted (2026-12-10)                                                                                                                                          |
| **Phase**  | 2 (Authentication)                                                                                                                                                |
| **Links**  | [SECURITY.md → Token handling](../SECURITY.md#token-handling-verification-reset), [ARCHITECTURE.md → Authentication flow](../ARCHITECTURE.md#authentication-flow) |

## Context

Verification and password-reset tokens must exist in plaintext in exactly one place: the link in the email. The database stores only `sha256(token)`, and Phase 2 has an acceptance criterion that a database inspection finds no plaintext tokens.

The original flow created the token during the HTTP request and inserted the outbox job in the same transaction. The job payload would then have to carry the raw token until the worker sent the email, so plaintext tokens would sit in `app.outbox`, in backups and in any database dump, for seconds to days (a failing SMTP server keeps jobs for hours).

## Decision

1. The request transaction writes the business change and an outbox job that identifies **what** to send and **to whom** (for example `{ userId }`), never a token.
2. The job's handler, running in the worker, creates the token: 32 random bytes, stores `sha256(token)` with its expiry in the token table (marking older unused tokens of the same user as used, which implements supersession), builds the link from `APP_ORIGIN`, and sends the email. The raw token exists only in worker memory and in the email.
3. Outbox payloads must never contain secrets. Generic notification emails without secrets use the `email.send` job; emails with a token link use dedicated handlers in the owning module.

## Consequences

- ✅ No plaintext token is ever persisted, including in the outbox, logs, backups or dead-lettered jobs.
- ✅ Token lifetime starts when the email is actually sent, so a delayed queue does not shorten it.
- ⚠️ Delivery is at-least-once. If a handler sends the email but crashes before marking the job done, the retry creates a new token and sends a second email; the first link becomes invalid (superseded). This is rare and fails safe.
- ⚠️ Handlers write to the database (token rows) as well as call SMTP, so they must stay idempotent in effect: a retry supersedes rather than duplicates.

## Alternatives considered

| Option                                         | Why not                                                                                      |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Raw token in the payload, scrubbed after send  | Still plaintext at rest until sent, and in any backup taken meanwhile.                       |
| Encrypt the token in the payload (AES-256-GCM) | Adds a key to manage and rotate; a leaked key plus a dump reveals tokens. More moving parts. |
