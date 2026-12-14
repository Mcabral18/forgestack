import type { DbExecutor } from '../../infrastructure/database/client.js';
import { PG_UNIQUE_VIOLATION, pgErrorCode } from '../../shared/pg-errors.js';
import {
  insertUser,
  selectUserByEmail,
  selectUserById,
  selectUsersForAdmin,
  selectUserWithPasswordById,
  updateDisplayName,
  updateEmail,
  updateEmailVerifiedAt,
  updatePasswordHash,
  type AdminUserRow,
  type UserRecord,
  type UserWithPassword,
} from './repository.js';

export type { UserRecord, UserWithPassword };

/** Public, safe fields of a user (no password hash). */
export function findUserById(db: DbExecutor, id: string): Promise<UserRecord | null> {
  return selectUserById(db, id);
}

/** Includes the password hash: for authentication only. `email` must be normalized. */
export function findUserByEmailForAuth(
  db: DbExecutor,
  email: string,
): Promise<UserWithPassword | null> {
  return selectUserByEmail(db, email);
}

export function createUser(
  db: DbExecutor,
  input: { email: string; passwordHash: string; displayName: string; now: Date },
): Promise<string | null> {
  return insertUser(db, input);
}

export function markEmailVerified(db: DbExecutor, id: string, now: Date): Promise<void> {
  return updateEmailVerifiedAt(db, id, now);
}

export function setPasswordHash(
  db: DbExecutor,
  id: string,
  passwordHash: string,
  now: Date,
): Promise<void> {
  return updatePasswordHash(db, id, passwordHash, now);
}

/** Includes the password hash: for step-up and password change only. */
export function findUserByIdForAuth(db: DbExecutor, id: string): Promise<UserWithPassword | null> {
  return selectUserWithPasswordById(db, id);
}

/**
 * A verified, active account by normalized email, without the password hash. Used to add
 * members to a project; unverified or blocked accounts are treated as absent.
 */
export async function findActiveUserByEmail(
  db: DbExecutor,
  email: string,
): Promise<UserRecord | null> {
  const user = await selectUserByEmail(db, email);
  if (!user || user.status !== 'active' || !user.emailVerifiedAt) return null;
  const { passwordHash: _passwordHash, ...record } = user;
  return record;
}

export function setDisplayName(
  db: DbExecutor,
  id: string,
  displayName: string,
  now: Date,
): Promise<void> {
  return updateDisplayName(db, id, displayName, now);
}

/**
 * Replaces the email with an address whose inbox was just proven (email change). False when
 * another account took the address in the meantime: inside a transaction, the transaction is
 * then aborted, so the caller must throw.
 */
export async function setVerifiedEmail(
  db: DbExecutor,
  id: string,
  email: string,
  now: Date,
): Promise<boolean> {
  try {
    await updateEmail(db, id, email, now);
    return true;
  } catch (error) {
    if (pgErrorCode(error) === PG_UNIQUE_VIOLATION) return false;
    throw error;
  }
}

/** For the admin user list (Phase 4d): no password hash, bounded page. */
export function listUsersForAdmin(
  db: DbExecutor,
  input: Parameters<typeof selectUsersForAdmin>[1],
): Promise<AdminUserRow[]> {
  return selectUsersForAdmin(db, input);
}
export type { AdminUserRow } from './repository.js';
