import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config/env.js';
import { createDatabase } from '../../src/infrastructure/database/client.js';
import { createPasswordHasher } from '../../src/modules/auth/password.js';
import { createUser } from '../../src/modules/users/index.js';
import { bootstrapSuperAdmin } from '../../src/modules/users/super-admin.js';

/** The operator command runs as the application role: no DDL, audited. */
const config = loadConfig();
const database = createDatabase({ connectionString: config.databaseUrl, poolMax: 2 });
const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 1 });
const hasher = createPasswordHasher({
  memoryCost: 1024,
  timeCost: 1,
  parallelism: 1,
  maxConcurrency: 2,
});
const deps = { hashPassword: (p: string) => hasher.hash(p), now: new Date() };

afterAll(async () => {
  await database.close();
  await pool.end();
});

async function userRow(id: string) {
  const { rows } = await pool.query<{
    role: string;
    verified: boolean;
    password_hash: string;
    display_name: string;
  }>(
    'SELECT role, email_verified_at IS NOT NULL AS verified, password_hash, display_name FROM app.users WHERE id = $1',
    [id],
  );
  return rows[0];
}

async function bootstrapAudits(id: string) {
  const { rows } = await pool.query<{ metadata: Record<string, unknown>; actor_id: null }>(
    "SELECT metadata, actor_id FROM app.audit_logs WHERE action = 'admin.user.bootstrap' AND resource_id = $1 ORDER BY created_at, id",
    [id],
  );
  return rows;
}

describe('bootstrapSuperAdmin', () => {
  it('creates a verified super_admin whose generated password verifies', async () => {
    const email = `root-${randomUUID()}@example.com`;
    const result = await bootstrapSuperAdmin(database.db, deps, { email, displayName: 'Root' });
    if (result.outcome !== 'created') throw new Error(`unexpected ${result.outcome}`);

    const row = await userRow(result.userId);
    expect(row).toMatchObject({ role: 'super_admin', verified: true, display_name: 'Root' });
    expect(row?.password_hash).not.toContain(result.password);
    expect(await hasher.verify(row?.password_hash ?? '', result.password)).toBe(true);

    const audits = await bootstrapAudits(result.userId);
    expect(audits).toEqual([{ metadata: { outcome: 'created' }, actor_id: null }]);
    expect(JSON.stringify(audits)).not.toContain(result.password);
  });

  it('promotes an existing user without changing the password, then is idempotent', async () => {
    const email = `member-${randomUUID()}@example.com`;
    const passwordHash = await hasher.hash('correct horse battery staple');
    const id = await createUser(database.db, {
      email,
      passwordHash,
      displayName: 'Member',
      now: new Date(),
    });
    if (!id) throw new Error('user not created');

    const first = await bootstrapSuperAdmin(database.db, deps, { email, displayName: 'Ignored' });
    expect(first).toEqual({ outcome: 'promoted', userId: id });
    expect(await userRow(id)).toEqual({
      role: 'super_admin',
      verified: true,
      password_hash: passwordHash,
      display_name: 'Member',
    });

    const second = await bootstrapSuperAdmin(database.db, deps, { email, displayName: 'Ignored' });
    expect(second).toEqual({ outcome: 'unchanged', userId: id });

    const audits = await bootstrapAudits(id);
    expect(audits).toEqual([
      { metadata: { outcome: 'promoted', previousRole: 'user' }, actor_id: null },
    ]);
  });

  it('the database rejects unknown roles', async () => {
    await expect(
      pool.query(
        "INSERT INTO app.users (email, password_hash, display_name, role) VALUES ($1, 'x', 'X', 'root')",
        [`bad-${randomUUID()}@example.com`],
      ),
    ).rejects.toMatchObject({ code: '23514' }); // check_violation
  });
});
