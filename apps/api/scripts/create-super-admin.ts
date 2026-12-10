/**
 * Creates the super admin account, or promotes an existing one (operator command, not an
 * HTTP endpoint):
 *
 *   pnpm --filter @forgestack/api admin:super-admin --email you@example.com --name "Your Name" \
 *     --out C:/Users/you/forgestack-super-admin.txt
 *
 * Uses DATABASE_URL (the application role: no DDL needed). A new account gets a random password
 * that is written only to the --out file (created new, never overwritten) and never printed.
 * Sign in, then change it on /account and delete the file. An existing account keeps its
 * password. Audited as `admin.user.bootstrap`.
 */
import { emailSchema } from '@forgestack/shared';
import { open, unlink } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { createDatabase } from '../src/infrastructure/database/client.js';
import { createPasswordHasher } from '../src/modules/auth/password.js';
import { bootstrapSuperAdmin } from '../src/modules/users/super-admin.js';

const { values } = parseArgs({
  // Tolerate a literal "--" forwarded by the package manager.
  args: process.argv.slice(2).filter((arg) => arg !== '--'),
  options: {
    email: { type: 'string' },
    name: { type: 'string' },
    out: { type: 'string' },
  },
});

const email = emailSchema.safeParse(values.email ?? '');
const displayName = values.name?.trim() ?? '';
const connectionString = process.env['DATABASE_URL'];
if (!email.success || displayName.length < 1 || displayName.length > 100 || !values.out) {
  console.error('Usage: --email <address> --name <display name, 1-100 chars> --out <file path>');
  process.exit(1);
}
if (!connectionString) {
  console.error('DATABASE_URL is required.');
  process.exit(1);
}

const database = createDatabase({ connectionString, poolMax: 1 });
// OWASP baseline. A login re-hashes automatically if the server uses stronger parameters.
const hasher = createPasswordHasher({
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
  maxConcurrency: 1,
});

// Claim the output file first ('wx': fail if it exists), so a new password is never lost.
const out = values.out;
const file = await open(out, 'wx', 0o600);
let keepFile = false;

try {
  const result = await bootstrapSuperAdmin(
    database.db,
    { hashPassword: (password) => hasher.hash(password), now: new Date() },
    { email: email.data, displayName },
  );
  if (result.outcome === 'created') {
    const lines = [
      'ForgeStack super admin (initial credentials). Change the password on /account, then delete this file.',
      `email: ${email.data}`,
      `password: ${result.password}`,
      '',
    ];
    await file.writeFile(lines.join('\n'));
    keepFile = true;
    console.log(`Created super admin ${result.userId}. Credentials written to ${out}`);
  } else {
    console.log(`Super admin ${result.userId}: ${result.outcome} (password unchanged).`);
  }
} catch (error) {
  const cause = error instanceof Error && error.cause instanceof Error ? error.cause.message : '';
  console.error('Failed:', error instanceof Error ? error.message : error, cause);
  process.exitCode = 1;
} finally {
  await file.close();
  if (!keepFile) await unlink(out);
  await database.close();
}
