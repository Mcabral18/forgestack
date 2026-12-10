import type { DbExecutor } from '../../infrastructure/database/client.js';
import {
  insertUser,
  selectUserByEmail,
  selectUserById,
  selectUserWithPasswordById,
  updateEmailVerifiedAt,
  updatePasswordHash,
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
