# ForgeStack — Security

|                   |                                                                                                                                                                     |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | 📋 Proposed controls. **No control described here is implemented yet.** Each control becomes ✅ only when its test in [Security testing](#security-testing) passes. |
| **Last reviewed** | 2026-12-09                                                                                                                                                          |
| **References**    | OWASP ASVS 5.0 (target: Level 2), OWASP Top 10 (2025), OWASP Cheat Sheet Series (Session Management, Password Storage, CSRF, Authentication, Forgot Password)       |
| **Parent**        | [STACK.md §13](../STACK.md#13-security-standards)                                                                                                                   |

## Contents

1. [Security principles](#security-principles)
2. [Threat model](#threat-model)
3. [Attack surface](#attack-surface)
4. [Threat-by-threat controls](#threat-by-threat-controls)
5. [Authentication and authorization](#authentication-and-authorization)
6. [Secure session handling](#secure-session-handling)
7. [Rate limiting policy](#rate-limiting-policy)
8. [HTTP security headers and CSP](#http-security-headers-and-csp)
9. [Database and infrastructure security](#database-and-infrastructure-security)
10. [Secrets management](#secrets-management)
11. [Logging and sensitive data](#logging-and-sensitive-data)
12. [Supply-chain security](#supply-chain-security)
13. [Security testing](#security-testing)
14. [Incident response basics](#incident-response-basics)

---

## Security principles

1. **Deny by default.** Routes under `/api/v1` require authentication unless explicitly marked `config: { auth: 'none' }` (or `'optional'`). Enforced by `plugins/authenticate.ts` and an enumeration test (`route-auth.int.test.ts`).
2. **Server is the only authority.** The client is an untrusted input source.
3. **Defence in depth.** No single control (for example SameSite) is relied upon alone.
4. **Least privilege** for DB roles, Redis ACLs, container users and CI tokens.
5. **Fail securely.** Security checks fail closed. Performance features (cache) fail open.
6. **Use vetted libraries.** No custom cryptography. Use Node `crypto` primitives (`randomBytes`, `createHash`, `timingSafeEqual`) and `argon2`.
7. **Evidence over claims.** Every control has a test.

---

## Threat model

Method: STRIDE over the data-flow diagram in [ARCHITECTURE.md](ARCHITECTURE.md#system-architecture-diagram).

### Assets

| Asset                                                          | Sensitivity                                 |
| -------------------------------------------------------------- | ------------------------------------------- |
| Password hashes                                                | Critical                                    |
| Session tokens / reset tokens / verification tokens            | Critical (direct account takeover)          |
| User PII (email, display name, IP addresses in sessions/audit) | High                                        |
| Project and task content                                       | High (confidential to project members)      |
| Audit logs                                                     | High (integrity matters for investigations) |
| Secrets (DB/Redis passwords, SMTP credentials)                 | Critical                                    |
| Service availability                                           | Medium                                      |

### Threat actors

| Actor                               | Capability                               | Goal                                                                        |
| ----------------------------------- | ---------------------------------------- | --------------------------------------------------------------------------- |
| Anonymous internet attacker         | Scripted HTTP, botnets, credential lists | Account takeover, enumeration, DoS                                          |
| Authenticated malicious user        | Valid session, crafted requests          | Access other users'/projects' data (IDOR), privilege escalation, stored XSS |
| Malicious website visited by a user | Can make the browser send requests       | CSRF, clickjacking                                                          |
| Compromised dependency              | Code execution in build or runtime       | Secret theft, backdoor                                                      |
| Insider / leaked DB backup          | Read DB contents                         | Crack passwords, reuse tokens                                               |

### Trust boundaries

1. Browser ↔ Proxy (internet, TLS)
2. Proxy ↔ API (private network, trusted `X-Forwarded-For` only from proxy)
3. API ↔ PostgreSQL / Redis (private network, authenticated, TLS in prod if cross-host)
4. Worker ↔ SMTP provider (outbound TLS)
5. CI ↔ registry/deploy target (OIDC/scoped tokens)

### STRIDE summary

| Category                   | Key threats                                               | Primary controls                                                                                      |
| -------------------------- | --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| **S**poofing               | Credential stuffing, session hijack, session fixation     | Argon2id, rate limits, HttpOnly/Secure cookies, rotation on login, optional MFA                       |
| **T**ampering              | Mass assignment, IDOR updates, SQL injection              | Zod strict schemas (unknown keys rejected), scoped queries, parameterized SQL, optimistic concurrency |
| **R**epudiation            | "I didn't delete that project"                            | Append-only audit log with actor, IP, request ID                                                      |
| **I**nformation disclosure | Stack traces, enumeration, cache leaks, logs with secrets | Generic errors, response schemas, subject-scoped cache keys, log redaction                            |
| **D**enial of service      | Login floods (Argon2 cost), large bodies, slow queries    | Rate limits before hashing, body limits, timeouts, pagination caps, under-pressure                    |
| **E**levation of privilege | Role escalation via member management, admin endpoints    | Policy matrix tests, "manage only ≤ own role", admin routes behind global role checks                 |

---

## Attack surface

| Entry point                                     | Auth                     | Notes                                                                                                                    |
| ----------------------------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| `POST /api/v1/auth/register`                    | none                     | Rate limited. Enumeration-safe.                                                                                          |
| `POST /api/v1/auth/login`                       | none                     | Rate limited (IP + account). Generic errors.                                                                             |
| `POST /api/v1/auth/logout`                      | session                  | CSRF-protected                                                                                                           |
| `GET  /api/v1/auth/session`                     | optional                 | Returns user + CSRF token. `Cache-Control: no-store`.                                                                    |
| `POST /api/v1/auth/verify-email`                | none                     | Token in body (not query) for POST. Link lands on SPA route, which POSTs.                                                |
| `POST /api/v1/auth/verify-email/resend`         | none                     | Rate limited. Enumeration-safe.                                                                                          |
| `POST /api/v1/auth/password-reset/request`      | none                     | Rate limited. Enumeration-safe.                                                                                          |
| `POST /api/v1/auth/password-reset/confirm`      | none                     | Token single-use, 30 min                                                                                                 |
| `POST /api/v1/auth/email-change/confirm`        | none                     | Token single-use, 1 h, sent to the new address                                                                           |
| `POST /api/v1/auth/reauthenticate`              | session                  | Step-up: re-enter the password. Opens a 10 min window on this session                                                    |
| `POST /api/v1/me/password`                      | session + step-up        | Rotates session, revokes others                                                                                          |
| `GET/DELETE /api/v1/me/sessions[/:id]`          | session (+ step-up)      | Own sessions only. Revoking _other_ sessions needs step-up. Foreign id → 404                                             |
| `/api/v1/me/**`                                 | session (+ step-up)      | Own profile, email and sessions only. Email change needs step-up                                                         |
| `/api/v1/projects/**`, `/api/v1/tasks/**`       | session                  | Membership-scoped                                                                                                        |
| `/api/v1/notifications/**`, `/api/v1/dashboard` | session                  | Owner-scoped: keyed by the session user only. Foreign notification id → 404                                              |
| `/api/v1/admin/**`                              | session + global `admin` | Audited (each read: `admin.user.list`, `admin.audit.list`). `super_admin` passes every `admin` check. No project content |
| `/api/docs` (OpenAPI UI)                        | dev only                 | Disabled or admin-protected in prod                                                                                      |
| `/health/live`, `/health/ready`                 | none                     | Minimal body. Not routed publicly (or minimal).                                                                          |
| Email links                                     | —                        | Point only to the configured `APP_ORIGIN`. Never built from the `Host` header.                                           |
| Static SPA files                                | none                     | CSP, immutable assets                                                                                                    |
| Outbound: SMTP                                  | —                        | Fixed host from config. No user-controlled destinations.                                                                 |

Referrer leakage of tokens in URLs: the verification and reset pages are served with `Referrer-Policy: no-referrer`. The SPA reads the token from the URL, **immediately removes it** via `history.replaceState`, and POSTs it.

---

## Threat-by-threat controls

### SQL injection

- All queries go through Drizzle's query builder or the `sql` tagged template, which binds parameters.
- `sql.raw()` is forbidden on any value derived from input. Dynamic sort/filter columns map from a **Zod enum** to fixed column references.
- `LIKE`/`ILIKE` patterns escape `%`, `_` and `\` before binding. Full-text search uses `websearch_to_tsquery`, which is safe for arbitrary input.
- Least-privilege DB role limits blast radius (no DDL, no `audit_logs` updates).
- **Test:** injection payload corpus against every string filter. Assert 2xx/400 and no data from other projects.

### Cross-Site Scripting (XSS)

- React auto-escapes text. `dangerouslySetInnerHTML` is banned via lint. Task descriptions are plain text in v1 (rendered with `white-space: pre-wrap`). Markdown support would require a sanitizer (❓ DOMPurify) and a dedicated review.
- User-supplied URLs (if ever added) are validated to `http:`/`https:` before rendering in `href`.
- **Strict CSP** on the SPA (no `unsafe-inline` scripts, no `unsafe-eval`). See [headers](#http-security-headers-and-csp).
- API responses are `application/json` with `X-Content-Type-Options: nosniff`. They never return HTML built from input.
- Email templates escape all interpolated values.
- Session cookie is `HttpOnly`, so XSS cannot read it, although XSS could still _use_ it. This is why CSP matters.

### Cross-Site Request Forgery (CSRF)

Layered (see [STACK.md §11.3](../STACK.md#113-csrf-defence-layered)): `SameSite=Lax` + Fetch-Metadata/Origin verification + per-session synchronizer token in `X-CSRF-Token` + JSON-only content type + no state change on GET.

✅ Enforced since Phase 3a: `apps/api/src/plugins/csrf.ts` (Origin / Fetch Metadata, every write) and `plugins/authenticate.ts` (token, authenticated writes). Pre-session writes (login, register, reset) rely on the Origin layer plus JSON-only, as designed.

### Broken access control and IDOR

- Every resource query is **scoped by the actor**: `JOIN project_members m ON m.project_id = t.project_id AND m.user_id = $actor`. There is no fetch-then-check path.
- A resource outside the actor's scope returns **404** (no existence oracle).
- Mutations re-check membership **inside the transaction** (TOCTOU-safe), with `SELECT … FOR UPDATE` where needed.
- Mass assignment: Zod schemas are `.strict()`, so fields like `role`, `projectId`, `createdBy` and `version` are not client-writable unless explicitly allowed. Every request body is strict (400 `VALIDATION_FAILED`, issue `unrecognized_keys`); `packages/shared/src/request-bodies.test.ts`, the OpenAPI test and `mass-assignment.int.test.ts` enforce it.
- Member management: a user can grant or revoke only roles **≤ their own**. The last owner cannot be removed or demoted.
- UUIDv7 IDs are **not** a security control. Tests assume IDs are known to the attacker.
- Adding a member by email tells an owner or admin whether an active account has that address (404 otherwise). This is an accepted, audited enumeration path limited to people who manage a project, under the per-user write limit.
- Evidence (projects and members): `apps/api/test/integration/projects.int.test.ts` (a non-member gets the same 404 as for a missing project on every endpoint; role matrix; one owner under concurrent transfers), `src/modules/projects/policies.test.ts`.

### Broken authentication and credential stuffing

- Argon2id hashing. Generic `INVALID_CREDENTIALS`. Dummy-hash timing equalization for unknown users.
- Per-IP and per-account rate limits (see [policy](#rate-limiting-policy)). Per-account limits key on `sha256(normalized email)` whether or not the account exists, so the limit does not reveal existence.
- Common-password denylist. Optional MFA (Phase 8). Notification email on password change.
- Account lockout uses **temporary throttling, not permanent lock**, because permanent locks are a DoS vector against victims.

### Session hijacking and fixation

- 256-bit random tokens. Only SHA-256 hashes are stored server-side. HttpOnly + Secure + `__Host-` prefix. HTTPS + HSTS.
- New session on login (no pre-auth session to fix). Rotation on privilege change.
- Idle and absolute timeouts. Users can list and revoke sessions.
- Session metadata (coarse UA, IP) is shown to the user to spot anomalies. IP binding is **not** enforced because it breaks mobile users.

### Clickjacking

- `Content-Security-Policy: frame-ancestors 'none'` on SPA and API, plus `X-Frame-Options: DENY` for legacy browsers.

### Server-Side Request Forgery (SSRF)

- v1 makes **no outbound requests to user-supplied URLs**. SMTP host comes from config.
- If webhooks or URL previews are ever added: scheme allowlist, DNS resolution with private/link-local/loopback/metadata IP denylist (including IPv6 and redirects re-checked), egress through a proxy, response size and time limits.
- Containers have no access to cloud metadata endpoints (network policy) in production.

### Denial of Service

| Vector                | Control                                                                                            |
| --------------------- | -------------------------------------------------------------------------------------------------- |
| Large bodies          | Proxy cap (1 MiB) + Fastify `bodyLimit` 100 KiB + Zod `.max()` on strings/arrays                   |
| Slowloris             | Proxy timeouts + Fastify `connectionTimeout`/`requestTimeout`                                      |
| Expensive auth        | Rate limits **before** Argon2. Bounded concurrent hashing (semaphore). Password max 128 chars.     |
| Expensive queries     | Pagination max 100, indexed filters only, `statement_timeout` 5 s, search query length ≤ 100 chars |
| Event-loop saturation | `@fastify/under-pressure` returns 503 when event-loop delay > 1 s or heap > threshold              |
| Regex DoS             | No user-controlled regex. Lint rule for unsafe regex. Zod built-ins for formats.                   |
| Volumetric            | Out of scope for the app. Handle at the edge (CDN/WAF/provider).                                   |

### Malicious file uploads

_Deferred feature._ Requirements once uploads are added:

- `@fastify/multipart` with `limits` (file size, file count, fields). Stream to object storage, never to app disk or webroot.
- Allowlist types by **magic bytes**, not extension or `Content-Type`. Re-encode images server-side to strip payloads and metadata.
- Random storage keys. Serve from a separate domain or with `Content-Disposition: attachment` + `X-Content-Type-Options: nosniff`. Optional malware scanning.
- Per-user quotas.

### Information disclosure

- Centralized error handler: unknown errors → `500 INTERNAL_ERROR` with a generic message and `requestId`. Details only in logs.
- `NODE_ENV=production` disables verbose errors. OpenAPI UI is off in prod. `Server`/`X-Powered-By` headers are not set.
- Response schemas strip unexpected fields (for example `password_hash`) even if a repository returns them.
- Enumeration-safe registration, login, reset and resend flows.

### Dependency vulnerabilities

See [Supply-chain security](#supply-chain-security).

---

## Authentication and authorization

Flows and diagrams: [ARCHITECTURE.md → Authentication flow](ARCHITECTURE.md#authentication-flow). Policy matrix: [ARCHITECTURE.md → Authorization model](ARCHITECTURE.md#authorization-model).

### Password storage

- `argon2.hash(password, { type: argon2id, memoryCost, timeCost, parallelism })`. Parameters come from config and are benchmarked in Phase 2. Baseline: OWASP `m=19456 KiB, t=2, p=1`.
- Normalize input with NFKC before hashing and verification.
- `argon2.needsRehash()` on successful login upgrades parameters transparently.
- An optional **pepper** (HMAC key held outside the DB) is a Phase 7 exercise. It needs a rotation design before adoption.

### Token handling (verification, reset)

| Property     | Email verification                                                                                                                                                                                               | Password reset                                                                         |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Entropy      | 32 random bytes                                                                                                                                                                                                  | 32 random bytes                                                                        |
| Storage      | `sha256(token)`                                                                                                                                                                                                  | `sha256(token)`                                                                        |
| Lifetime     | 24 h                                                                                                                                                                                                             | 30 min                                                                                 |
| Single use   | `used_at` set atomically in a conditional `UPDATE … RETURNING`                                                                                                                                                   | same                                                                                   |
| Supersession | New request invalidates previous unused tokens                                                                                                                                                                   | same                                                                                   |
| Side effects | Sets `email_verified_at`                                                                                                                                                                                         | Sets password, **revokes all sessions**, confirms the email, audit, notification email |
| Created by   | The outbox worker, when it sends the email. The plaintext token exists only in worker memory and in the email, never in the database or the outbox ([ADR 0002](adr/0002-email-tokens-created-by-the-worker.md)). | same                                                                                   |

### Email change (Phase 4c ✅)

Requires step-up. Sends confirmation to the **new** address and a notice to the **old** address. The change applies only after the new address is confirmed.

- `POST /api/v1/me/email {newEmail}`: 403 `REAUTH_REQUIRED` outside the 10 min step-up window; 422 for the current address. Otherwise always 202 with the same body, also when another account has the address (no enumeration oracle): a taken address gets no link, and the audit entry records `address_taken`.
- The worker creates the token (ADR 0002) in `email_change_tokens` (SHA-256 only, with the new address), supersedes older ones, and mails the link `/confirm-email-change#token=…` to the new address. TTL 1 hour, single use.
- `POST /api/v1/auth/email-change/confirm {token}` (public, the link is the proof; rate-limited like reset confirm) swaps the address, marks it verified, notifies the old address, and audits. 409 `CONFLICT` if another account took the address meanwhile. Sessions stay valid: the person changing it already proved the password.
- Evidence: `apps/api/test/integration/account.int.test.ts`.

### MFA (optional, Phase 8)

TOTP (RFC 6238) with secrets encrypted at rest (AES-256-GCM, key from secret manager). Ten single-use recovery codes stored as hashes. Rate-limited verification. Enabling or disabling MFA rotates the session and requires step-up. Passkeys (WebAuthn) are a later exercise.

---

## Secure session handling

| Control          | Requirement                                                                                                                                                                                                                                                                    |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Generation       | `crypto.randomBytes(32).toString('base64url')`                                                                                                                                                                                                                                 |
| Storage          | `sessions.token_hash = sha256(token)`. The raw token exists only in the cookie and in memory during the request.                                                                                                                                                               |
| CSRF token       | `HMAC-SHA256(key = session token, "forgestack-csrf-v1")`, base64url. Stable for the session's life, so `GET /auth/session` can return it after a reload. Only `sha256(csrfToken)` is stored (`sessions.csrf_hash`). Anyone able to derive it already holds the session cookie. |
| Cookie           | `__Host-fs_sid`, `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`, no `Domain`, `Max-Age` = absolute lifetime                                                                                                                                                                    |
| Lookup           | Redis cache `sess:{hash}` (TTL ≤ 60 s) → fallback Postgres. Expired → delete + 401.                                                                                                                                                                                            |
| Idle timeout     | 24 h, sliding. `last_seen_at` write throttled to once per 5 min.                                                                                                                                                                                                               |
| Absolute timeout | 30 days                                                                                                                                                                                                                                                                        |
| Rotation         | On login (new), password change, role change, MFA change. The old session is deleted.                                                                                                                                                                                          |
| Revocation       | Delete row + cache key. On password reset or change, delete **all** sessions of the user (except the new one after a change).                                                                                                                                                  |
| Logout           | Server-side deletion + cookie clearing. Client clears the TanStack Query cache (`queryClient.clear()`).                                                                                                                                                                        |
| Cleanup          | Periodic job deletes expired sessions and tokens (daily).                                                                                                                                                                                                                      |
| Email links      | The token travels in the URL **fragment** (`/verify-email#token=…`). Browsers never send fragments to servers, so tokens stay out of access logs, proxies and `Referer` headers. The SPA reads the fragment and POSTs it.                                                      |
| Never            | Session tokens in URLs, `localStorage`, `sessionStorage`, logs, or analytics                                                                                                                                                                                                   |

### Frontend storage

The SPA keeps **nothing secret** in web storage. Two UI preferences are stored in `localStorage`, only through `apps/web/src/lib/storage-pref.ts`, the one file the lint rule against web storage exempts:

| Key          | Values                      | Why it is safe                                            |
| ------------ | --------------------------- | --------------------------------------------------------- |
| `fs-theme`   | `light` · `dark` · `system` | A display preference, also read by `public/theme-init.js` |
| `fs-sidebar` | `expanded` · `collapsed`    | A layout preference                                       |

Values read back are compared with those lists, so a tampered entry falls back to the default. The session, the CSRF token and user data stay in memory (TanStack Query cache).

---

## Rate limiting policy

Implemented with `@fastify/rate-limit` + Redis store. Values are **provisional**; tune them from observed traffic.

| Endpoint                                         | Key                  | Limit                                             | On Redis failure      |
| ------------------------------------------------ | -------------------- | ------------------------------------------------- | --------------------- |
| Global (all routes)                              | client IP            | 300 req / min                                     | fail open             |
| `POST /auth/login`                               | IP                   | 10 / min, 50 / hour                               | **fail closed (503)** |
| `POST /auth/login`                               | `sha256(email)`      | 5 / 15 min, then exponential backoff              | **fail closed**       |
| `POST /auth/register`                            | IP                   | 5 / hour                                          | **fail closed**       |
| `POST /auth/password-reset/request`              | IP + `sha256(email)` | 3 / hour per email, 10 / hour per IP              | **fail closed**       |
| `POST /auth/verify-email/resend`                 | IP + `sha256(email)` | 3 / hour per email, 10 / hour per IP              | **fail closed**       |
| `POST /auth/password-reset/confirm`              | IP                   | 10 / hour                                         | **fail closed**       |
| `POST /auth/reauthenticate`, `POST /me/password` | `userId`             | 5 / 15 min (password guesses on a stolen session) | **fail closed**       |
| Mutations (authenticated)                        | `userId`             | 120 / min                                         | fail open             |

✅ Implemented in Phase 3b: `apps/api/src/plugins/rate-limit.ts` (`RATE_LIMIT_POLICY`). Health checks are exempt from the global limit. Counters live in Redis under `rl:*`, every key has a TTL, and email keys use `sha256(email)`, never the address.

- Client IP is derived via `trustProxy` set to the **exact proxy address**, never `true`. **Staging exception:** Vercel and Render proxy addresses are not fixed, so staging trusts a hop count, `TRUST_PROXY=3`. The chain was measured on 2026-12-10 with the global limiter's `x-ratelimit-remaining` header as a probe: visitor → Vercel → Cloudflare (Render's edge) → Render load balancer → API. With 2 hops the API counted Vercel's egress IP, which changes between requests, so per-IP limits barely applied.
- ⚠️ **Known gap (accepted for this learning project, 2026-12-10):** the Render URL is public. A client that calls `https://forgestack-api.onrender.com` directly, bypassing Vercel, can put any address in `X-Forwarded-For` and so evade the **per-IP** limits. Per-account and per-user limits still apply. The fix, not implemented: Vercel adds a secret header to every proxied request (a `routes` transform reading an environment variable) and the API refuses `/api` requests without it.
- Responses: `429 RATE_LIMITED` + `Retry-After`. Auth-limit messages do not reveal whether the account exists.
- Rate-limit rejections are logged (`Rate limit exceeded`, with the rule name). Metrics come with OpenTelemetry (Phase 6).
- The per-account login limit counts every attempt, so it can also lock out a real user for up to 15 minutes (longer with backoff) while an attack runs. This is the accepted trade-off of account-keyed limits.

---

## HTTP security headers and CSP

### API responses (`@fastify/helmet`)

```text
Content-Security-Policy: default-src 'none'; frame-ancestors 'none'
X-Content-Type-Options: nosniff
X-Frame-Options: DENY
Referrer-Policy: no-referrer
Cross-Origin-Resource-Policy: same-origin
Cross-Origin-Opener-Policy: same-origin
Strict-Transport-Security: max-age=31536000; includeSubDomains   (prod, also set at proxy)
Cache-Control: private, no-store                                  (default for /api)
```

### SPA `index.html` (set by the reverse proxy)

```text
Content-Security-Policy:
  default-src 'self';
  script-src 'self';
  style-src 'self';
  img-src 'self' data:;
  font-src 'self';
  connect-src 'self';
  object-src 'none';
  base-uri 'self';
  form-action 'self';
  frame-ancestors 'none';
  upgrade-insecure-requests
Referrer-Policy: strict-origin-when-cross-origin   (no-referrer on /verify-email, /reset-password and /confirm-email-change)
Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()
X-Content-Type-Options: nosniff
Cross-Origin-Opener-Policy: same-origin
```

Notes:

- Vite **dev** mode injects inline styles and uses HMR websockets, so the dev CSP is relaxed. The strict CSP is validated against the **production build** (`vite preview`) in CI/E2E.
- React sets `style` props through the CSSOM, which `style-src 'self'` does not block. The UI uses this only for computed sizes (the dashboard status bars).
- The theme is applied before the first paint by `/theme-init.js`, an external file, so `script-src 'self'` needs no hash or nonce. Inter is bundled into `/assets`, so `font-src 'self'` holds.
- Roll out with `Content-Security-Policy-Report-Only` first in a new environment.
- Stretch goal: `require-trusted-types-for 'script'`.

### CORS

Production is same-origin, so **no CORS headers** are sent. If a cross-origin client is approved, use an explicit allowlist, `credentials: true`, limited methods and headers, and never `*` or origin reflection.

---

## Database and infrastructure security

### PostgreSQL

- Not published to the host in prod. In dev it is bound to `127.0.0.1`.
- Separate roles: migrator, app, readonly (see [STACK.md §9](../STACK.md#9-database-strategy)). The app role cannot alter schema or update/delete `audit_logs`.
- `password_encryption = scram-sha-256`. `pg_hba.conf` restricts to the internal network. TLS with `sslmode=verify-full` in prod when the DB is remote.
- Credentials come only from env/secrets. Separate per environment.
- Backups are encrypted at rest. Restore drills are run. Backups are access-controlled like production data.

### Redis

- No published port in prod. `127.0.0.1` binding in dev.
- `protected-mode yes`. ACL: the default user is disabled, and the app user has `+@all -@dangerous +info` (adjusted to the minimum needed) with key pattern `~*`. Strong password.
- TLS if Redis is on a different host.
- No sensitive plaintext stored: session cache entries hold IDs and roles, not tokens.

### Containers

- Multi-stage builds. Runtime image without compilers, package managers or (ideally) a shell (distroless).
- Run as non-root (`USER node` / distroless `nonroot`), read-only root filesystem, `cap_drop: [ALL]`, `no-new-privileges:true`.
- Pin base images by digest in production. Scan images in CI (Trivy ❓).
- Compose networks: `edge` (proxy ↔ api) and `internal` (api/worker ↔ postgres/redis, `internal: true`).

### Transport

HTTPS only in production. TLS 1.2+ at the proxy. HSTS. HTTP→HTTPS redirect.

---

## Secrets management

- **Never** commit secrets. `.env` is in `.gitignore`. `.env.example` contains placeholders only.
- CI runs **gitleaks** ❓ on every push, and a pre-commit hook is recommended.
- Secret categories: `DATABASE_URL` (app), `MIGRATOR_DATABASE_URL`, `REDIS_URL`, `SMTP_*`, `MFA_ENCRYPTION_KEY` (Phase 8), `PASSWORD_PEPPER` (optional).
- Production uses a secret manager or Docker/orchestrator secrets mounted as files (`*_FILE` env convention supported by the config loader).
- **Rotation procedure** (to rehearse in Phase 7): create the new credential → deploy config that accepts it → switch → revoke the old one → verify. Rotation of a leaked credential is P1 (see incident response).
- Separate dev, test and prod credentials. Prod credentials never reach developer machines.

---

## Logging and sensitive data

Pino `redact` configuration (minimum):

```ts
redact: {
  paths: [
    'req.headers.cookie',
    'req.headers.authorization',
    'req.headers["x-csrf-token"]',
    'res.headers["set-cookie"]',
    '*.password', '*.newPassword', '*.currentPassword',
    '*.token', '*.csrfToken', '*.passwordHash', '*.tokenHash',
  ],
  censor: '[REDACTED]',
}
```

Rules:

- Request and response **bodies are never logged**. Query strings are logged only for routes without token parameters.
- Log `userId`, never email, in routine request logs. Emails may appear in **audit logs** where needed.
- IP addresses are personal data: retain access logs for at most 30 days and audit logs for 1 year (provisional).
- A unit test asserts that redaction works for each path.

Audit events (minimum): `auth.register`, `auth.login.success`, `auth.login.failure` (without password), `auth.logout`, `auth.password.reset.request`, `auth.password.reset.complete`, `auth.password.change`, `auth.session.revoke`, `auth.reauthenticate`, `auth.reauthenticate.failure`, `auth.email.verify`, `project.create|update|archive|delete`, `project.member.add|role_change|remove`, `task.delete`, `admin.*` (`admin.user.bootstrap`, written by the super admin command; `admin.user.list` and `admin.audit.list`, one per admin read, with filter names only).

---

## Supply-chain security

- `pnpm` ❓ with a frozen lockfile in CI. Disable dependency lifecycle scripts by default, with an allowlist for native modules such as `argon2` (`onlyBuiltDependencies`).
- Dependabot ❓ (or Renovate) for npm, Docker and GitHub Actions. Weekly cadence, grouped minor/patch updates.
- CI: `pnpm audit --audit-level=high` and OSV-Scanner ❓. A high/critical finding fails the build unless an exception is documented (with an expiry date) in `docs/security-exceptions.md`.
- GitHub Actions pinned to commit SHAs, `permissions: contents: read` by default, no `pull_request_target` with checkout of untrusted code.
- CodeQL for JS/TS (free on public repos; private repos need GitHub Advanced Security).
- Minimal dependency policy: see [STACK.md §18](../STACK.md#18-development-standards).

---

## Security testing

All tests live in `apps/api/test/security/**` (Vitest integration, real Postgres + Redis) and run on every PR. Each row becomes a test case. A control is ✅ only when its test passes.

| Area                   | Test cases                                                                                                                                                                                                                                                                                  |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Authentication bypass  | Requests without cookie → 401 on every `auth:'required'` route (auto-generated from the route table). Forged/random token → 401. Expired (idle and absolute) session → 401. Token from a deleted/revoked session → 401.                                                                     |
| Session                | Cookie flags asserted (`HttpOnly`, `Secure` in prod config, `SameSite=Lax`, `Path=/`). New token on login (fixation). Rotation on password change. All sessions revoked on reset. Logout invalidates the server-side session (replay old cookie → 401).                                     |
| IDOR / access control  | Matrix test: for each role ∈ {non-member, viewer, member, admin, owner} × each endpoint × each action → expected status (404/403/2xx). Cross-project task ID in path → 404. Mass-assignment fields (`role`, `projectId`, `createdBy`) → 400 (strict schema). Demoting the last owner → 422. |
| SQL injection          | Payload corpus (`' OR 1=1--`, `'; DROP TABLE`, UNION-based, time-based `pg_sleep`) in every string filter, search and path param → no 500, no cross-tenant rows, no measurable delay.                                                                                                       |
| XSS                    | Store `<script>`, `<img onerror>`, `javascript:` payloads in titles and descriptions → API returns them as inert JSON strings. Frontend component tests assert they render as text. CSP header present on the SPA build.                                                                    |
| CSRF                   | State-changing request without `X-CSRF-Token` → 403. Wrong token → 403. `Origin: https://evil.example` → 403. `Sec-Fetch-Site: cross-site` → 403. `Content-Type: text/plain` → 415.                                                                                                         |
| Rate limiting          | 11th login per minute from the same IP → 429 + `Retry-After`. Per-account limit triggers for both existing and non-existing emails identically. Redis down → auth endpoints 503 (fail closed).                                                                                              |
| Enumeration            | Register, reset request and resend return byte-identical bodies and status for existing vs non-existing email. Login timing difference between existing and non-existing users is within a tolerance (statistical test, many samples, run in a nightly job to avoid flakiness).             |
| Password reset         | Token reuse → 400. Expired token → 400. Older token after a newer request → 400. Token is not present in DB in plaintext (assert the stored value ≠ token).                                                                                                                                 |
| Information disclosure | Forced DB error → 500 with generic body and no SQL or stack. Response never contains `passwordHash`/`tokenHash` (schema snapshot test).                                                                                                                                                     |
| Headers                | Helmet headers present on API responses. No `X-Powered-By`.                                                                                                                                                                                                                                 |
| Logging                | Login request logs contain no password, cookie or CSRF token (capture the log stream in the test).                                                                                                                                                                                          |

Additional periodic activities:

- **OWASP ZAP baseline scan** ❓ against a staging deployment (Phase 6).
- An ASVS L2 checklist walkthrough per phase, recorded in `docs/asvs-checklist.md` (created in Phase 3).

---

## Incident response basics

Lightweight process suitable for a learning project. It doubles as practice for real-world procedures.

### Severity

| Level  | Examples                                                                                           | Target response |
| ------ | -------------------------------------------------------------------------------------------------- | --------------- |
| **P1** | Leaked secret, confirmed unauthorized data access, RCE                                             | Immediately     |
| **P2** | Exploitable vulnerability without evidence of exploitation; sustained credential-stuffing campaign | 24 h            |
| **P3** | Low-impact vulnerability, dependency advisory (moderate)                                           | Next sprint     |

### Playbook

1. **Detect:** alerts (error-rate spike, 401/429 spikes, rate-limit rejection surge, unusual admin actions in audit logs), dependency advisories, reports.
2. **Triage:** assign severity and open a private incident record (`docs/incidents/YYYY-MM-DD-title.md`, or a private issue).
3. **Contain:**
   - Leaked secret → rotate immediately ([Secrets management](#secrets-management)).
   - Account takeover → revoke all sessions for affected users (`revokeAllSessions`), force a password reset.
   - Mass compromise → revoke **all** sessions globally (`TRUNCATE sessions` + `FLUSHDB` of the session cache namespace) and enable stricter rate limits via config.
   - Vulnerable endpoint → disable it via a feature flag/config or deploy a hotfix.
4. **Eradicate & recover:** fix the root cause, add a regression test, redeploy, verify.
5. **Notify:** affected users when their data or accounts were impacted (and regulators where legally required, for example under GDPR within 72 h when applicable).
6. **Post-incident review:** blameless write-up covering timeline, root cause, what went well and badly, and action items with owners.

### Preparedness checklist (Phase 7)

- [ ] Runbook commands tested: revoke a user's sessions, revoke all sessions, rotate the DB password, rotate the Redis password.
- [ ] Audit log query snippets for "what did user X do between T1 and T2".
- [ ] Backup restore tested within the last quarter.
- [ ] Contact/escalation list (even if it is one person).
