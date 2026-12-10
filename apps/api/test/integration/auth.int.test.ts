import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import type { DestinationStream } from 'pino';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../../src/app.js';
import { loadConfig, type Config } from '../../src/config/env.js';
import { createDatabase } from '../../src/infrastructure/database/client.js';
import { cleanupExpiredAuthData, deriveCsrfToken } from '../../src/modules/auth/index.js';
import { createOutbox } from '../../src/outbox-handlers.js';
import { sha256 } from '../../src/shared/crypto.js';
import { relaxedRateLimits } from '../helpers/rate-limits.js';

/**
 * Phase 2 authentication flows end to end: real PostgreSQL, Redis and SMTP (Mailpit), with a
 * controllable clock for expiry rules.
 */
const HOUR = 60 * 60 * 1000;
const PASSWORD = 'correct horse battery staple';

const base = loadConfig();
const email = base.email;
if (!email) throw new Error('Set SMTP_HOST and EMAIL_FROM (see .env.example) for auth tests.');
const mailpit = process.env['MAILPIT_API_URL'] ?? 'http://127.0.0.1:8025';

let now = new Date();
const clock = () => now;
const advance = (ms: number) => {
  now = new Date(now.getTime() + ms);
};

const logs: string[] = [];
const logStream: DestinationStream = {
  write(line: string) {
    logs.push(line);
  },
};

const config: Config = {
  ...base,
  logLevel: 'trace',
  argon2: { memoryCost: 1024, timeCost: 1, parallelism: 1, maxConcurrency: 4 },
};
const app: FastifyInstance = buildApp({
  config,
  clock,
  logStream,
  rateLimitPolicy: relaxedRateLimits(),
});

// The worker runs in the test process, driven explicitly with runOnce().
const workerDb = createDatabase({ connectionString: base.databaseUrl, poolMax: 2 });
const silent = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const outbox = createOutbox({ db: workerDb.db, config, email, logger: silent, clock });
const pool = new pg.Pool({ connectionString: base.databaseUrl, max: 2 });

beforeAll(async () => {
  await app.ready();
});
afterAll(async () => {
  await app.close();
  await outbox.stop();
  await workerDb.close();
  await pool.end();
});

// --- helpers ----------------------------------------------------------------------------------

const uniqueEmail = () => `user-${randomUUID()}@example.com`;

/** Cookie plus the matching CSRF token, as the SPA sends them on writes. */
function sessionHeaders(cookie?: string) {
  return cookie
    ? { cookies: { fs_sid: cookie }, headers: { 'x-csrf-token': deriveCsrfToken(cookie) } }
    : {};
}

function post(url: string, payload?: object, cookie?: string) {
  return app.inject({
    method: 'POST',
    url: `/api/v1/auth${url}`,
    ...(payload ? { payload } : {}),
    ...sessionHeaders(cookie),
  });
}

function getSession(cookie?: string) {
  return app.inject({
    method: 'GET',
    url: '/api/v1/auth/session',
    ...(cookie ? { cookies: { fs_sid: cookie } } : {}),
  });
}

/** Comparable body: the request id differs on every response. */
function bodyWithoutRequestId(res: LightMyRequestResponse) {
  const body = res.json<{ error?: { requestId?: string } }>();
  if (body.error) delete body.error.requestId;
  return body;
}

async function deliverEmails(): Promise<void> {
  while ((await outbox.worker.runOnce()) > 0) {
    // drain the queue
  }
}

type MailpitSearch = { messages: { ID: string; Subject: string }[] };

/** Returns the token of the newest email to `to` whose subject matches. */
async function tokenFromEmail(to: string, subject: string): Promise<string> {
  await deliverEmails();
  const query = encodeURIComponent(`to:"${to}" subject:"${subject}"`);
  const search = (await (
    await fetch(`${mailpit}/api/v1/search?query=${query}`)
  ).json()) as MailpitSearch;
  const newest = search.messages[0];
  if (!newest) throw new Error(`No "${subject}" email for ${to}`);
  const message = (await (await fetch(`${mailpit}/api/v1/message/${newest.ID}`)).json()) as {
    Text: string;
  };
  const match = /#token=([A-Za-z0-9_-]{43})/.exec(message.Text);
  if (!match?.[1]) throw new Error('No token link in the email');
  return match[1];
}

async function registerAndVerify(address = uniqueEmail()) {
  await post('/register', { email: address, password: PASSWORD, displayName: 'Ana' });
  const token = await tokenFromEmail(address, 'Confirm your email address');
  const res = await post('/verify-email', { token });
  expect(res.statusCode).toBe(200);
  return address;
}

async function login(address: string, previousCookie?: string, password = PASSWORD) {
  const res = await post('/login', { email: address, password }, previousCookie);
  expect(res.statusCode).toBe(200);
  const cookie = res.cookies.find((c) => c.name === 'fs_sid');
  if (!cookie) throw new Error('No session cookie');
  return { res, token: cookie.value, cookie };
}

async function userIdOf(address: string): Promise<string> {
  const { rows } = await pool.query<{ id: string }>('SELECT id FROM app.users WHERE email = $1', [
    address,
  ]);
  if (!rows[0]) throw new Error('User not found');
  return rows[0].id;
}

// --- registration -----------------------------------------------------------------------------

describe('POST /auth/register', () => {
  it('stores an Argon2id hash and queues a verification job without any token', async () => {
    const address = uniqueEmail();
    const res = await post('/register', {
      email: address.toUpperCase(),
      password: PASSWORD,
      displayName: 'Ana',
    });
    expect(res.statusCode).toBe(202);

    const { rows } = await pool.query<{ id: string; password_hash: string }>(
      'SELECT id, password_hash FROM app.users WHERE email = $1',
      [address],
    );
    expect(rows[0]?.password_hash).toMatch(/^\$argon2id\$/);

    const jobs = await pool.query<{ payload: unknown }>(
      "SELECT payload FROM app.outbox WHERE type = 'auth.send-verification-email' AND payload->>'userId' = $1",
      [rows[0]?.id],
    );
    expect(jobs.rows.map((r) => r.payload)).toEqual([{ userId: rows[0]?.id }]);
  });

  it('answers identically for new, unverified and verified addresses', async () => {
    const verified = await registerAndVerify();
    const unverified = uniqueEmail();
    await post('/register', { email: unverified, password: PASSWORD, displayName: 'Ana' });

    const responses = await Promise.all(
      [uniqueEmail(), unverified, verified].map((address) =>
        post('/register', { email: address, password: PASSWORD, displayName: 'Ana' }),
      ),
    );
    expect(new Set(responses.map((r) => r.statusCode))).toEqual(new Set([202]));
    expect(new Set(responses.map((r) => r.body)).size).toBe(1);

    // The owner of the verified address is told (by email), not the requester.
    await deliverEmails();
    const query = encodeURIComponent(`to:"${verified}" subject:"Someone tried to sign up"`);
    const found = (await (
      await fetch(`${mailpit}/api/v1/search?query=${query}`)
    ).json()) as MailpitSearch;
    expect(found.messages).toHaveLength(1);
  });

  it.each([
    ['short', 'too_short'],
    ['password1234', 'too_common'],
  ])('rejects the password %s (%s)', async (password, issue) => {
    const res = await post('/register', { email: uniqueEmail(), password, displayName: 'Ana' });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({
      error: { code: 'VALIDATION_FAILED', details: [{ path: 'body.password', issue }] },
    });
  });
});

// --- email verification -------------------------------------------------------------------------

describe('email verification', () => {
  it('stores only the token hash; the plaintext exists only in the email', async () => {
    const address = uniqueEmail();
    await post('/register', { email: address, password: PASSWORD, displayName: 'Ana' });
    const token = await tokenFromEmail(address, 'Confirm your email address');

    const stored = await pool.query<{ token_hash: Buffer }>(
      'SELECT token_hash FROM app.email_verification_tokens WHERE user_id = $1 AND used_at IS NULL',
      [await userIdOf(address)],
    );
    expect(stored.rows).toHaveLength(1);
    expect(stored.rows[0]?.token_hash.equals(sha256(token))).toBe(true);

    const leaks = await pool.query<{ n: number }>(
      "SELECT (SELECT count(*) FROM app.outbox WHERE payload::text LIKE '%' || $1 || '%')::int + (SELECT count(*) FROM app.audit_logs WHERE metadata::text LIKE '%' || $1 || '%')::int AS n",
      [token],
    );
    expect(leaks.rows[0]?.n).toBe(0);
  });

  it('is single use', async () => {
    const address = uniqueEmail();
    await post('/register', { email: address, password: PASSWORD, displayName: 'Ana' });
    const token = await tokenFromEmail(address, 'Confirm your email address');
    expect((await post('/verify-email', { token })).statusCode).toBe(200);
    const again = await post('/verify-email', { token });
    expect(again.statusCode).toBe(400);
    expect(again.json()).toMatchObject({ error: { code: 'INVALID_TOKEN' } });
  });

  it('expires after 24 hours', async () => {
    const address = uniqueEmail();
    await post('/register', { email: address, password: PASSWORD, displayName: 'Ana' });
    const token = await tokenFromEmail(address, 'Confirm your email address');
    advance(24 * HOUR + 1000);
    expect((await post('/verify-email', { token })).statusCode).toBe(400);
  });

  it('a resent email supersedes the previous link', async () => {
    const address = uniqueEmail();
    await post('/register', { email: address, password: PASSWORD, displayName: 'Ana' });
    const first = await tokenFromEmail(address, 'Confirm your email address');
    expect((await post('/verify-email/resend', { email: address })).statusCode).toBe(202);
    const second = await tokenFromEmail(address, 'Confirm your email address');
    expect(second).not.toBe(first);
    expect((await post('/verify-email', { token: first })).statusCode).toBe(400);
    expect((await post('/verify-email', { token: second })).statusCode).toBe(200);
  });

  it('resend answers identically for unknown and verified addresses', async () => {
    const verified = await registerAndVerify();
    const [a, b] = await Promise.all([
      post('/verify-email/resend', { email: uniqueEmail() }),
      post('/verify-email/resend', { email: verified }),
    ]);
    expect(a.statusCode).toBe(202);
    expect(a.body).toBe(b.body);
  });
});

// --- login --------------------------------------------------------------------------------------

describe('POST /auth/login', () => {
  it('gives the same 401 for an unknown email and a wrong password', async () => {
    const address = await registerAndVerify();
    const unknown = await post('/login', { email: uniqueEmail(), password: PASSWORD });
    const wrong = await post('/login', { email: address, password: 'wrong horse battery staple' });
    expect(unknown.statusCode).toBe(401);
    expect(wrong.statusCode).toBe(401);
    expect(bodyWithoutRequestId(unknown)).toEqual(bodyWithoutRequestId(wrong));
    expect(bodyWithoutRequestId(wrong)).toMatchObject({ error: { code: 'INVALID_CREDENTIALS' } });
  });

  it('tells a user with the right password to verify their email first', async () => {
    const address = uniqueEmail();
    await post('/register', { email: address, password: PASSWORD, displayName: 'Ana' });
    const res = await post('/login', { email: address, password: PASSWORD });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ error: { code: 'EMAIL_NOT_VERIFIED' } });
    expect(res.cookies).toHaveLength(0);
  });

  it('sets an HttpOnly, SameSite=Lax session cookie and returns a CSRF token', async () => {
    const address = await registerAndVerify();
    const { res, token, cookie } = await login(address);

    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/' });
    expect(cookie.secure).toBeFalsy(); // development config (HTTP)
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.json()).toMatchObject({
      success: true,
      data: { user: { email: address, displayName: 'Ana', role: 'user' } },
    });
    const body = res.json<{ data: { csrfToken: string } }>();
    expect(body.data.csrfToken).toBe(deriveCsrfToken(token));

    const stored = await pool.query<{ token_hash: Buffer; csrf_hash: Buffer }>(
      'SELECT token_hash, csrf_hash FROM app.sessions WHERE user_id = $1',
      [await userIdOf(address)],
    );
    expect(stored.rows[0]?.token_hash.equals(sha256(token))).toBe(true);
    expect(stored.rows[0]?.csrf_hash.equals(sha256(body.data.csrfToken))).toBe(true);
  });

  it('issues a new token on every login and deletes the session it replaces', async () => {
    const address = await registerAndVerify();
    const first = await login(address);
    const second = await login(address, first.token);
    expect(second.token).not.toBe(first.token);
    expect((await getSession(first.token)).statusCode).toBe(401);
    expect((await getSession(second.token)).statusCode).toBe(200);
  });
});

// --- session lifecycle --------------------------------------------------------------------------

describe('GET /auth/session and expiry', () => {
  it('requires a valid cookie', async () => {
    const none = await getSession();
    expect(none.statusCode).toBe(401);
    expect(none.json()).toMatchObject({ error: { code: 'UNAUTHENTICATED' } });

    const forged = await getSession('not-a-real-session-token');
    expect(forged.statusCode).toBe(401);
    expect(forged.cookies.find((c) => c.name === 'fs_sid')?.maxAge).toBe(0);
  });

  it('returns the user and the same CSRF token as login', async () => {
    const address = await registerAndVerify();
    const { res, token } = await login(address);
    const session = await getSession(token);
    expect(session.statusCode).toBe(200);
    expect(session.json()).toEqual(res.json());
  });

  it('slides the 24 h idle timeout with activity, and expires after 24 h of inactivity', async () => {
    const address = await registerAndVerify();
    const { token } = await login(address);

    advance(23 * HOUR);
    expect((await getSession(token)).statusCode).toBe(200);
    advance(23 * HOUR);
    expect((await getSession(token)).statusCode).toBe(200);

    advance(24 * HOUR + 1000);
    const expired = await getSession(token);
    expect(expired.statusCode).toBe(401);
    expect(expired.json()).toMatchObject({ error: { code: 'SESSION_EXPIRED' } });
    const { rowCount } = await pool.query('SELECT 1 FROM app.sessions WHERE token_hash = $1', [
      sha256(token),
    ]);
    expect(rowCount).toBe(0);
  });

  it('ends after the 30-day absolute lifetime even with constant activity', async () => {
    const address = await registerAndVerify();
    const { token } = await login(address);
    for (let elapsed = 0; elapsed < 29 * 24 * HOUR; elapsed += 20 * HOUR) {
      advance(20 * HOUR);
      expect((await getSession(token)).statusCode).toBe(200);
    }
    advance(2 * 24 * HOUR); // past day 30, inside the idle window had it been sliding
    expect((await getSession(token)).statusCode).toBe(401);
  });
});

describe('POST /auth/logout', () => {
  it('deletes the session server-side and clears the cookie', async () => {
    const address = await registerAndVerify();
    const { token } = await login(address);

    const res = await post('/logout', undefined, token);
    expect(res.statusCode).toBe(204);
    expect(res.cookies.find((c) => c.name === 'fs_sid')?.maxAge).toBe(0);
    expect((await getSession(token)).statusCode).toBe(401);
  });

  it('is idempotent without a session', async () => {
    expect((await post('/logout')).statusCode).toBe(204);
  });

  it('refuses a session without its CSRF token and keeps it signed in', async () => {
    const address = await registerAndVerify();
    const { token } = await login(address);

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/logout',
      cookies: { fs_sid: token },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ error: { code: 'CSRF_INVALID' } });
    expect((await getSession(token)).statusCode).toBe(200);
  });
});

// --- Phase 3a: CSRF ------------------------------------------------------------------------------

describe('CSRF defence on real sessions', () => {
  it('needs the token of this session on authenticated writes', async () => {
    const address = await registerAndVerify();
    const { token } = await login(address);
    const other = await login(address);
    const write = (headers: Record<string, string>) =>
      app.inject({
        method: 'DELETE',
        url: '/api/v1/me/sessions',
        cookies: { fs_sid: token },
        headers,
      });

    for (const headers of [
      {},
      { 'x-csrf-token': 'x'.repeat(43) },
      { 'x-csrf-token': deriveCsrfToken(other.token) },
    ]) {
      const res = await write(headers);
      expect(res.statusCode).toBe(403);
      expect(res.json()).toMatchObject({ error: { code: 'CSRF_INVALID' } });
    }
    // Nothing was revoked by the refused requests.
    expect((await getSession(other.token)).statusCode).toBe(200);

    const ok = await write({ 'x-csrf-token': deriveCsrfToken(token) });
    expect(ok.statusCode).toBe(200);
  });

  it('refuses a login posted from another site', async () => {
    const address = await registerAndVerify();
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' },
      payload: { email: address, password: PASSWORD },
    });
    expect(res.statusCode).toBe(403);
    expect(res.cookies).toHaveLength(0);
  });

  it('accepts a login from the app origin', async () => {
    const address = await registerAndVerify();
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { origin: config.appOrigin, 'sec-fetch-site': 'same-origin' },
      payload: { email: address, password: PASSWORD },
    });
    expect(res.statusCode).toBe(200);
  });
});

// --- cross-cutting ------------------------------------------------------------------------------

describe('audit and logging', () => {
  it('records the security events of a full journey', async () => {
    const address = await registerAndVerify();
    await post('/login', { email: address, password: 'wrong horse battery staple' });
    const { token } = await login(address);
    await post('/logout', undefined, token);

    const { rows } = await pool.query<{ action: string }>(
      'SELECT action FROM app.audit_logs WHERE actor_id = $1 ORDER BY created_at, id',
      [await userIdOf(address)],
    );
    expect(rows.map((r) => r.action)).toEqual([
      'auth.register',
      'auth.email.verify',
      'auth.login.failure',
      'auth.login.success',
      'auth.logout',
    ]);
  });

  it('never writes passwords, tokens or cookies to the logs', async () => {
    logs.length = 0;
    const address = uniqueEmail();
    await post('/register', { email: address, password: PASSWORD, displayName: 'Ana' });
    const verificationToken = await tokenFromEmail(address, 'Confirm your email address');
    await post('/verify-email', { token: verificationToken });
    const { token, res } = await login(address);
    await getSession(token);
    await post('/logout', undefined, token);

    const output = logs.join('\n');
    expect(logs.length).toBeGreaterThan(0);
    for (const secret of [
      PASSWORD,
      verificationToken,
      token,
      res.json<{ data: { csrfToken: string } }>().data.csrfToken,
    ]) {
      expect(output).not.toContain(secret);
    }
  });
});

describe('production cookie', () => {
  it('uses __Host-fs_sid with Secure', async () => {
    const address = await registerAndVerify();
    const prodApp = buildApp({
      config: { ...config, nodeEnv: 'production', isProduction: true, logLevel: 'silent' },
      clock,
      rateLimitPolicy: relaxedRateLimits(),
    });
    try {
      const res = await prodApp.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: address, password: PASSWORD },
      });
      expect(res.statusCode).toBe(200);
      expect(res.cookies[0]).toMatchObject({
        name: '__Host-fs_sid',
        secure: true,
        httpOnly: true,
        sameSite: 'Lax',
        path: '/',
      });
    } finally {
      await prodApp.close();
    }
  });
});

// --- Phase 2c: password reset, password change, step-up, sessions ------------------------------

const NEW_PASSWORD = 'a brand new passphrase 2026';
const MINUTE = 60 * 1000;
const RESET_SUBJECT = 'Reset your password';

function me(method: 'GET' | 'POST' | 'DELETE', url: string, cookie?: string, payload?: object) {
  return app.inject({
    method,
    url: `/api/v1/me${url}`,
    ...(payload ? { payload } : {}),
    ...(method === 'GET'
      ? cookie
        ? { cookies: { fs_sid: cookie } }
        : {}
      : sessionHeaders(cookie)),
  });
}

async function sessionIdOf(token: string): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    'SELECT id FROM app.sessions WHERE token_hash = $1',
    [sha256(token)],
  );
  if (!rows[0]) throw new Error('Session not found');
  return rows[0].id;
}

async function resetToken(address: string): Promise<string> {
  const res = await post('/password-reset/request', { email: address });
  expect(res.statusCode).toBe(202);
  return tokenFromEmail(address, RESET_SUBJECT);
}

async function countEmails(to: string, subject: string): Promise<number> {
  await deliverEmails();
  const query = encodeURIComponent(`to:"${to}" subject:"${subject}"`);
  const found = (await (
    await fetch(`${mailpit}/api/v1/search?query=${query}`)
  ).json()) as MailpitSearch;
  return found.messages.length;
}

describe('password reset', () => {
  it('answers identically for unknown, unverified and verified addresses', async () => {
    const verified = await registerAndVerify();
    const unverified = uniqueEmail();
    await post('/register', { email: unverified, password: PASSWORD, displayName: 'Ana' });
    const unknown = uniqueEmail();

    const responses = await Promise.all(
      [unknown, unverified, verified].map((address) =>
        post('/password-reset/request', { email: address }),
      ),
    );
    expect(new Set(responses.map((r) => r.statusCode))).toEqual(new Set([202]));
    expect(new Set(responses.map((r) => r.body)).size).toBe(1);

    expect(await countEmails(verified, RESET_SUBJECT)).toBe(1);
    expect(await countEmails(unverified, RESET_SUBJECT)).toBe(1);
    expect(await countEmails(unknown, RESET_SUBJECT)).toBe(0);
  });

  it('sets the new password, revokes every session and notifies the owner', async () => {
    const address = await registerAndVerify();
    const a = await login(address);
    const b = await login(address);
    const token = await resetToken(address);

    const stored = await pool.query<{ token_hash: Buffer }>(
      'SELECT token_hash FROM app.password_reset_tokens WHERE user_id = $1 AND used_at IS NULL',
      [await userIdOf(address)],
    );
    expect(stored.rows).toHaveLength(1);
    expect(stored.rows[0]?.token_hash.equals(sha256(token))).toBe(true);

    const res = await post('/password-reset/confirm', { token, password: NEW_PASSWORD }, a.token);
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.cookies.find((c) => c.name === 'fs_sid')?.maxAge).toBe(0);

    expect((await getSession(a.token)).statusCode).toBe(401);
    expect((await getSession(b.token)).statusCode).toBe(401);
    expect((await post('/login', { email: address, password: PASSWORD })).statusCode).toBe(401);
    expect((await post('/login', { email: address, password: NEW_PASSWORD })).statusCode).toBe(200);

    const { rows } = await pool.query<{ password_hash: string }>(
      'SELECT password_hash FROM app.users WHERE email = $1',
      [address],
    );
    expect(rows[0]?.password_hash.startsWith('$argon2id$')).toBe(true);
    expect(await countEmails(address, 'Your password was changed')).toBe(1);
  });

  it('is single use', async () => {
    const address = await registerAndVerify();
    const token = await resetToken(address);
    expect(
      (await post('/password-reset/confirm', { token, password: NEW_PASSWORD })).statusCode,
    ).toBe(200);
    const again = await post('/password-reset/confirm', { token, password: NEW_PASSWORD });
    expect(again.statusCode).toBe(400);
    expect(again.json()).toMatchObject({ error: { code: 'INVALID_TOKEN' } });
  });

  it('expires after 30 minutes', async () => {
    const address = await registerAndVerify();
    const token = await resetToken(address);
    advance(30 * MINUTE + 1000);
    const res = await post('/password-reset/confirm', { token, password: NEW_PASSWORD });
    expect(res.statusCode).toBe(400);
  });

  it('a newer request supersedes the previous link', async () => {
    const address = await registerAndVerify();
    const first = await resetToken(address);
    const second = await resetToken(address);
    expect(second).not.toBe(first);
    const old = await post('/password-reset/confirm', { token: first, password: NEW_PASSWORD });
    expect(old.statusCode).toBe(400);
    const fresh = await post('/password-reset/confirm', { token: second, password: NEW_PASSWORD });
    expect(fresh.statusCode).toBe(200);
  });

  it('rejects a weak password without spending the token', async () => {
    const address = await registerAndVerify();
    const token = await resetToken(address);
    const weak = await post('/password-reset/confirm', { token, password: 'password1234' });
    expect(weak.statusCode).toBe(400);
    expect(weak.json()).toMatchObject({
      error: { code: 'VALIDATION_FAILED', details: [{ path: 'body.password' }] },
    });
    const ok = await post('/password-reset/confirm', { token, password: NEW_PASSWORD });
    expect(ok.statusCode).toBe(200);
  });

  it('confirms the email of an unverified account (the link proved inbox control)', async () => {
    const address = uniqueEmail();
    await post('/register', { email: address, password: PASSWORD, displayName: 'Ana' });
    const token = await resetToken(address);
    await post('/password-reset/confirm', { token, password: NEW_PASSWORD });
    expect((await post('/login', { email: address, password: NEW_PASSWORD })).statusCode).toBe(200);
  });
});

describe('POST /me/password', () => {
  it('requires a session', async () => {
    const res = await me('POST', '/password', undefined, {
      currentPassword: PASSWORD,
      newPassword: NEW_PASSWORD,
    });
    expect(res.statusCode).toBe(401);
  });

  it('refuses a wrong current password and keeps the old one', async () => {
    const address = await registerAndVerify();
    const { token } = await login(address);
    const res = await me('POST', '/password', token, {
      currentPassword: 'wrong horse battery staple',
      newPassword: NEW_PASSWORD,
    });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ error: { code: 'REAUTH_REQUIRED' } });
    expect((await getSession(token)).statusCode).toBe(200);
    expect((await post('/login', { email: address, password: PASSWORD })).statusCode).toBe(200);
  });

  it('checks the password policy on the new password', async () => {
    const address = await registerAndVerify();
    const { token } = await login(address);
    const res = await me('POST', '/password', token, {
      currentPassword: PASSWORD,
      newPassword: 'short',
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({
      error: { details: [{ path: 'body.newPassword', issue: 'too_short' }] },
    });
  });

  it('rotates this session, revokes the others and notifies the owner', async () => {
    const address = await registerAndVerify();
    const current = await login(address);
    const other = await login(address);

    const res = await me('POST', '/password', current.token, {
      currentPassword: PASSWORD,
      newPassword: NEW_PASSWORD,
    });
    expect(res.statusCode).toBe(200);
    const rotated = res.cookies.find((c) => c.name === 'fs_sid');
    if (!rotated) throw new Error('No rotated cookie');
    expect(rotated.value).not.toBe(current.token);
    expect(rotated).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/' });
    expect(res.json<{ data: { csrfToken: string } }>().data.csrfToken).toBe(
      deriveCsrfToken(rotated.value),
    );

    expect((await getSession(current.token)).statusCode).toBe(401);
    expect((await getSession(other.token)).statusCode).toBe(401);
    expect((await getSession(rotated.value)).statusCode).toBe(200);
    expect((await post('/login', { email: address, password: NEW_PASSWORD })).statusCode).toBe(200);
    expect(await countEmails(address, 'Your password was changed')).toBe(1);
  });
});

describe('/me/sessions and step-up', () => {
  it('lists only my live sessions, marks the current one and exposes no secrets', async () => {
    const address = await registerAndVerify();
    const a = await login(address);
    const b = await login(address);
    const stranger = await login(await registerAndVerify());

    const res = await me('GET', '/sessions', b.token);
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const { sessions } = res.json<{
      data: { sessions: { id: string; current: boolean }[] };
    }>().data;
    expect(sessions.map((s) => s.id).sort()).toEqual(
      [await sessionIdOf(a.token), await sessionIdOf(b.token)].sort(),
    );
    expect(sessions.find((s) => s.current)?.id).toBe(await sessionIdOf(b.token));
    expect(res.body).not.toContain(a.token);
    expect(res.body).not.toContain(await sessionIdOf(stranger.token));
    expect(Object.keys(sessions[0] ?? {}).sort()).toEqual(
      ['createdAt', 'current', 'id', 'ip', 'lastSeenAt', 'userAgent'].sort(),
    );
  });

  it('revoking another session needs a step-up after 10 minutes', async () => {
    const address = await registerAndVerify();
    const a = await login(address);
    const b = await login(address);
    const aId = await sessionIdOf(a.token);

    advance(11 * MINUTE);
    const refused = await me('DELETE', `/sessions/${aId}`, b.token);
    expect(refused.statusCode).toBe(403);
    expect(refused.json()).toMatchObject({ error: { code: 'REAUTH_REQUIRED' } });
    expect((await getSession(a.token)).statusCode).toBe(200);

    const wrong = await post(
      '/reauthenticate',
      { password: 'wrong horse battery staple' },
      b.token,
    );
    expect(wrong.statusCode).toBe(403);
    expect((await post('/reauthenticate', { password: PASSWORD }, b.token)).statusCode).toBe(204);

    expect((await me('DELETE', `/sessions/${aId}`, b.token)).statusCode).toBe(204);
    expect((await getSession(a.token)).statusCode).toBe(401);
    expect((await getSession(b.token)).statusCode).toBe(200);
  });

  it("answers 404 for another user's session and leaves it alone", async () => {
    const mine = await login(await registerAndVerify());
    const theirs = await login(await registerAndVerify());
    const res = await me('DELETE', `/sessions/${await sessionIdOf(theirs.token)}`, mine.token);
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ error: { code: 'RESOURCE_NOT_FOUND' } });
    expect((await getSession(theirs.token)).statusCode).toBe(200);
    expect((await me('DELETE', `/sessions/${randomUUID()}`, mine.token)).statusCode).toBe(404);
  });

  it('revoking the current session signs out and clears the cookie, without step-up', async () => {
    const { token } = await login(await registerAndVerify());
    advance(11 * MINUTE);
    const res = await me('DELETE', `/sessions/${await sessionIdOf(token)}`, token);
    expect(res.statusCode).toBe(204);
    expect(res.cookies.find((c) => c.name === 'fs_sid')?.maxAge).toBe(0);
    expect((await getSession(token)).statusCode).toBe(401);
  });

  it('"sign out everywhere else" keeps only the current session', async () => {
    const address = await registerAndVerify();
    const a = await login(address);
    const b = await login(address);
    const current = await login(address);

    const res = await me('DELETE', '/sessions', current.token);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ success: true, data: { revoked: 2 } });
    expect((await getSession(a.token)).statusCode).toBe(401);
    expect((await getSession(b.token)).statusCode).toBe(401);
    expect((await getSession(current.token)).statusCode).toBe(200);

    advance(11 * MINUTE);
    expect((await me('DELETE', '/sessions', current.token)).statusCode).toBe(403);
  });

  it('rejects a malformed session id', async () => {
    const { token } = await login(await registerAndVerify());
    expect((await me('DELETE', '/sessions/not-a-uuid', token)).statusCode).toBe(400);
  });
});

describe('cleanup of expired sessions and tokens', () => {
  it('deletes expired sessions and spent tokens, and keeps live ones', async () => {
    const address = await registerAndVerify(); // its verification token is now used
    const expiring = await login(address);
    await resetToken(address); // unused reset token, 30 min
    advance(25 * HOUR); // the first session is idle-expired, the reset token expired

    const live = await login(address);
    const result = await cleanupExpiredAuthData(workerDb.db, clock);
    expect(result.sessions).toBeGreaterThanOrEqual(1);

    const userId = await userIdOf(address);
    const sessions = await pool.query<{ token_hash: Buffer }>(
      'SELECT token_hash FROM app.sessions WHERE user_id = $1',
      [userId],
    );
    expect(sessions.rows.map((r) => r.token_hash.toString('hex'))).toEqual([
      sha256(live.token).toString('hex'),
    ]);
    expect(sessions.rows.some((r) => r.token_hash.equals(sha256(expiring.token)))).toBe(false);
    const tokens = await pool.query<{ n: number }>(
      `SELECT (SELECT count(*) FROM app.email_verification_tokens WHERE user_id = $1)::int
            + (SELECT count(*) FROM app.password_reset_tokens WHERE user_id = $1)::int AS n`,
      [userId],
    );
    expect(tokens.rows[0]?.n).toBe(0);
  });
});

describe('Phase 2c audit and logging', () => {
  it('records reset, change, step-up and revocation events', async () => {
    const address = await registerAndVerify();
    const token = await resetToken(address);
    await post('/password-reset/confirm', { token, password: NEW_PASSWORD });
    const { token: session } = await login(address, undefined, NEW_PASSWORD);
    await post('/reauthenticate', { password: 'wrong horse battery staple' }, session);
    await post('/reauthenticate', { password: NEW_PASSWORD }, session);
    const changed = await me('POST', '/password', session, {
      currentPassword: NEW_PASSWORD,
      newPassword: PASSWORD,
    });
    const rotated = changed.cookies.find((c) => c.name === 'fs_sid')?.value ?? '';
    await me('DELETE', '/sessions', rotated);

    const { rows } = await pool.query<{ action: string }>(
      `SELECT action FROM app.audit_logs WHERE actor_id = $1 AND action NOT IN
         ('auth.register', 'auth.email.verify', 'auth.login.success') ORDER BY created_at, id`,
      [await userIdOf(address)],
    );
    expect(rows.map((r) => r.action)).toEqual([
      'auth.password.reset.request',
      'auth.password.reset.complete',
      'auth.reauthenticate.failure',
      'auth.reauthenticate',
      'auth.password.change',
      'auth.session.revoke',
    ]);
  });

  it('never writes reset tokens or passwords to the logs', async () => {
    logs.length = 0;
    const address = await registerAndVerify();
    const token = await resetToken(address);
    await post('/password-reset/confirm', { token, password: NEW_PASSWORD });
    const { token: session } = await login(address, undefined, NEW_PASSWORD);
    await post('/reauthenticate', { password: NEW_PASSWORD }, session);
    const changed = await me('POST', '/password', session, {
      currentPassword: NEW_PASSWORD,
      newPassword: PASSWORD,
    });

    const output = logs.join('\n');
    expect(logs.length).toBeGreaterThan(0);
    for (const secret of [
      token,
      NEW_PASSWORD,
      PASSWORD,
      session,
      changed.cookies.find((c) => c.name === 'fs_sid')?.value ?? 'missing',
    ]) {
      expect(output).not.toContain(secret);
    }
  });
});
