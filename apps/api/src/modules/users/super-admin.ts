import { randomBytes } from 'node:crypto';
import type { Db } from '../../infrastructure/database/client.js';
import { recordAuditEvent } from '../audit/index.js';
import { insertVerifiedUser, selectUserByEmail, updateRoleAndVerify } from './repository.js';

export type SuperAdminResult =
  /** A new account. `password` is shown to the operator once and never stored in clear. */
  | { outcome: 'created'; userId: string; password: string }
  /** An existing account now has `super_admin`. Its password is unchanged. */
  | { outcome: 'promoted'; userId: string }
  | { outcome: 'unchanged'; userId: string };

/** 24 random bytes, base64url: 32 characters, well inside the 12–128 policy. */
export function generateInitialPassword(): string {
  return randomBytes(24).toString('base64url');
}

/**
 * Operator bootstrap (not an HTTP endpoint): gives `email` the `super_admin` role, creating the
 * account when it does not exist. The email is marked verified, because the operator vouches for
 * it. Audited as `admin.user.bootstrap`. `email` must already be normalized (trimmed, lower case).
 */
export async function bootstrapSuperAdmin(
  db: Db,
  deps: { hashPassword: (password: string) => Promise<string>; now: Date },
  input: { email: string; displayName: string },
): Promise<SuperAdminResult> {
  const existing = await selectUserByEmail(db, input.email);
  if (existing) {
    if (existing.role === 'super_admin' && existing.emailVerifiedAt) {
      return { outcome: 'unchanged', userId: existing.id };
    }
    await db.transaction(async (tx) => {
      await updateRoleAndVerify(tx, existing.id, 'super_admin', deps.now);
      await recordAuditEvent(tx, {
        action: 'admin.user.bootstrap',
        resourceType: 'user',
        resourceId: existing.id,
        metadata: { outcome: 'promoted', previousRole: existing.role },
      });
    });
    return { outcome: 'promoted', userId: existing.id };
  }

  const password = generateInitialPassword();
  const passwordHash = await deps.hashPassword(password);
  const userId = await db.transaction(async (tx) => {
    const id = await insertVerifiedUser(tx, {
      email: input.email,
      passwordHash,
      displayName: input.displayName,
      role: 'super_admin',
      now: deps.now,
    });
    if (!id) throw new Error('The email was registered concurrently; run the command again.');
    await recordAuditEvent(tx, {
      action: 'admin.user.bootstrap',
      resourceType: 'user',
      resourceId: id,
      metadata: { outcome: 'created' },
    });
    return id;
  });
  return { outcome: 'created', userId, password };
}
