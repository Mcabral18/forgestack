import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../../src/app.js';
import { loadConfig, type Config } from '../../src/config/env.js';
import { createDatabase } from '../../src/infrastructure/database/client.js';
import { STEP_UP_WINDOW_MS } from '../../src/modules/auth/index.js';
import { createOutbox } from '../../src/outbox-handlers.js';
import { relaxedRateLimits } from '../helpers/rate-limits.js';
import {
  createSessionClient,
  errorCode,
  TEST_PASSWORD,
  type TestUser,
} from '../helpers/session-client.js';

/**
 * Phase 4c: profile and email change end to end (PostgreSQL, Redis, the worker and Mailpit).
 * Email change follows docs/SECURITY.md: step-up, a link to the new address, a notice to the
 * old one, and the change applies only when the link is opened.
 */
let now = new Date('2026-06-20T08:00:00Z');
const clock = () => now;
const advance = (ms: number) => {
  now = new Date(now.getTime() + ms);
};

const base = loadConfig();
const email = base.email;
if (!email) throw new Error('Set SMTP_HOST and EMAIL_FROM (see .env.example) for these tests.');
const mailpit = process.env['MAILPIT_API_URL'] ?? 'http://127.0.0.1:8025';
const config: Config = {
  ...base,
  argon2: { memoryCost: 1024, timeCost: 1, parallelism: 1, maxConcurrency: 4 },
};
const app: FastifyInstance = buildApp({ config, clock, rateLimitPolicy: relaxedRateLimits() });
const database = createDatabase({ connectionString: base.databaseUrl, poolMax: 2 });
const silent = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const outbox = createOutbox({ db: database.db, config, email, logger: silent, clock });
const pool = new pg.Pool({ connectionString: base.databaseUrl, max: 1 });
const client = createSessionClient({ app, db: database.db, now: clock });
const { call } = client;

beforeAll(async () => {
  await app.ready();
});
afterAll(async () => {
  await app.close();
  await outbox.stop();
  await database.close();
  await pool.end();
});

// --- helpers ----------------------------------------------------------------------------------

async function drainOutbox(): Promise<void> {
  while ((await outbox.worker.runOnce()) > 0) {
    // keep going
  }
}

type MailpitSearch = { messages: { ID: string; Subject: string }[] };

async function emailsTo(to: string, subject: string): Promise<MailpitSearch['messages']> {
  await drainOutbox();
  const query = encodeURIComponent(`to:"${to}" subject:"${subject}"`);
  const res = await fetch(`${mailpit}/api/v1/search?query=${query}`);
  return ((await res.json()) as MailpitSearch).messages;
}

async function emailText(id: string): Promise<string> {
  const res = await fetch(`${mailpit}/api/v1/message/${id}`);
  return ((await res.json()) as { Text: string }).Text;
}

/** The token of the newest confirmation link sent to `to`. */
async function confirmationToken(to: string): Promise<string> {
  const [newest] = await emailsTo(to, 'Confirm your new email address');
  if (!newest) throw new Error(`No confirmation email for ${to}`);
  const text = await emailText(newest.ID);
  const match = /\/confirm-email-change#token=([A-Za-z0-9_-]{43})/.exec(text);
  if (!match?.[1]) throw new Error('No token link in the email');
  return match[1];
}

const newAddress = () => `new-${randomUUID()}@example.com`;

function confirm(token: string) {
  return app.inject({
    method: 'POST',
    url: '/api/v1/auth/email-change/confirm',
    payload: { token },
  });
}

async function sessionUser(user: TestUser) {
  const res = await call(user, 'GET', '/auth/session');
  return res.json<{ data: { user: { email: string; displayName: string } } }>().data.user;
}

async function audits(userId: string, action: string) {
  const { rows } = await pool.query<{ metadata: Record<string, unknown> }>(
    'SELECT metadata FROM app.audit_logs WHERE actor_id = $1 AND action = $2 ORDER BY created_at, id',
    [userId, action],
  );
  return rows.map((r) => r.metadata);
}

// --- tests ------------------------------------------------------------------------------------

describe('profile', () => {
  it('changes the display name, and the session reflects it', async () => {
    const user = await client.signUp('Ana');
    const res = await call(user, 'PATCH', '/me/profile', { displayName: '  Ana Maria ' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ data: { user: { id: user.id, displayName: 'Ana Maria' } } });
    expect((await sessionUser(user)).displayName).toBe('Ana Maria');
    expect(await audits(user.id, 'auth.profile.update')).toEqual([{ fields: ['displayName'] }]);
  });

  it('rejects a blank name and fields it does not own', async () => {
    const user = await client.signUp('Bo');
    for (const body of [{ displayName: '   ' }, { displayName: 'Bo', role: 'admin' }, {}]) {
      expect((await call(user, 'PATCH', '/me/profile', body)).statusCode).toBe(400);
    }
    expect((await sessionUser(user)).displayName).toBe('Bo');
  });
});

describe('email change', () => {
  it('applies only after the link sent to the new address is opened', async () => {
    const user = await client.signUp('Carla');
    const target = newAddress();

    const res = await call(user, 'POST', '/me/email', { newEmail: target.toUpperCase() });
    expect(res.statusCode).toBe(202);
    expect((await sessionUser(user)).email).toBe(user.email); // not yet

    // The old address is told, with the new one; the new one gets the link.
    const [notice] = await emailsTo(user.email, 'Your email address is about to change');
    if (!notice) throw new Error('no notice to the old address');
    expect(await emailText(notice.ID)).toContain(target);
    const token = await confirmationToken(target);

    const confirmed = await confirm(token);
    expect(confirmed.statusCode).toBe(200);
    expect((await sessionUser(user)).email).toBe(target); // the session survives
    expect(await emailsTo(user.email, 'Your email address was changed')).toHaveLength(1);

    // Sign-in uses the new address now.
    const oldLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: user.email, password: TEST_PASSWORD },
    });
    expect(oldLogin.statusCode).toBe(401);
    await client.login(target);

    // Single use.
    const again = await confirm(token);
    expect(again.statusCode).toBe(400);
    expect(errorCode(again)).toBe('INVALID_TOKEN');

    expect(await audits(user.id, 'auth.email.change.request')).toEqual([{ outcome: 'link_sent' }]);
    expect(await audits(user.id, 'auth.email.change.complete')).toHaveLength(1);
  });

  it('needs a recent step-up', async () => {
    const user = await client.signUp('Dina');
    advance(STEP_UP_WINDOW_MS + 1000);
    const stale = await call(user, 'POST', '/me/email', { newEmail: newAddress() });
    expect(stale.statusCode).toBe(403);
    expect(errorCode(stale)).toBe('REAUTH_REQUIRED');

    const step = await call(user, 'POST', '/auth/reauthenticate', { password: TEST_PASSWORD });
    expect(step.statusCode).toBe(204);
    expect((await call(user, 'POST', '/me/email', { newEmail: newAddress() })).statusCode).toBe(
      202,
    );
  });

  it('answers the same for a taken address and sends it no link', async () => {
    const [user, owner] = await Promise.all([client.signUp('Eva'), client.signUp('Taken')]);
    const free = await call(user, 'POST', '/me/email', { newEmail: newAddress() });
    const taken = await call(user, 'POST', '/me/email', { newEmail: owner.email });
    expect(taken.statusCode).toBe(free.statusCode);
    expect(taken.json()).toEqual(free.json());

    expect(await emailsTo(owner.email, 'Confirm your new email address')).toHaveLength(0);
    expect(await audits(user.id, 'auth.email.change.request')).toEqual([
      { outcome: 'link_sent' },
      { outcome: 'address_taken' },
    ]);
  });

  it('refuses the current address', async () => {
    const user = await client.signUp('Fred');
    const res = await call(user, 'POST', '/me/email', { newEmail: user.email });
    expect(res.statusCode).toBe(422);
  });

  it('answers 409 when the address was taken before the link was opened', async () => {
    const user = await client.signUp('Gil');
    const target = newAddress();
    await call(user, 'POST', '/me/email', { newEmail: target });
    const token = await confirmationToken(target);

    // Someone registers the address in the meantime.
    const register = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email: target, password: TEST_PASSWORD, displayName: 'Squatter' },
    });
    expect(register.statusCode).toBe(202);

    const res = await confirm(token);
    expect(res.statusCode).toBe(409);
    expect(errorCode(res)).toBe('CONFLICT');
    expect((await sessionUser(user)).email).toBe(user.email);
  });

  it('expires after an hour, and a newer request supersedes an older link', async () => {
    const user = await client.signUp('Hugo');
    const first = newAddress();
    await call(user, 'POST', '/me/email', { newEmail: first });
    const firstToken = await confirmationToken(first);

    const second = newAddress();
    await call(user, 'POST', '/me/email', { newEmail: second });
    const secondToken = await confirmationToken(second);
    expect((await confirm(firstToken)).statusCode).toBe(400); // superseded

    advance(60 * 60 * 1000 + 1000);
    expect((await confirm(secondToken)).statusCode).toBe(400); // expired
    expect((await sessionUser(user)).email).toBe(user.email);
  });

  it('rejects malformed tokens before touching the database', async () => {
    for (const token of ['short', 'x'.repeat(43) + '!', '']) {
      expect((await confirm(token)).statusCode).toBe(400);
    }
  });
});
