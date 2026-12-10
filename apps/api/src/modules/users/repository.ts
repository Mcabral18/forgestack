import { and, eq, isNull } from 'drizzle-orm';
import type { DbExecutor } from '../../infrastructure/database/client.js';
import { users } from '../../infrastructure/database/schema/index.js';

export type UserRecord = {
  id: string;
  email: string;
  displayName: string;
  role: 'user' | 'admin';
  status: 'active' | 'locked' | 'disabled';
  emailVerifiedAt: Date | null;
};

export type UserWithPassword = UserRecord & { passwordHash: string };

const publicColumns = {
  id: users.id,
  email: users.email,
  displayName: users.displayName,
  role: users.role,
  status: users.status,
  emailVerifiedAt: users.emailVerifiedAt,
};

export async function selectUserById(db: DbExecutor, id: string): Promise<UserRecord | null> {
  const [row] = await db.select(publicColumns).from(users).where(eq(users.id, id)).limit(1);
  return row ?? null;
}

export async function selectUserByEmail(
  db: DbExecutor,
  email: string,
): Promise<UserWithPassword | null> {
  const [row] = await db
    .select({ ...publicColumns, passwordHash: users.passwordHash })
    .from(users)
    .where(eq(users.email, email))
    .limit(1);
  return row ?? null;
}

/** Returns null when the email is already taken (concurrent registration). */
export async function insertUser(
  db: DbExecutor,
  input: { email: string; passwordHash: string; displayName: string; now: Date },
): Promise<string | null> {
  const [row] = await db
    .insert(users)
    .values({
      email: input.email,
      passwordHash: input.passwordHash,
      displayName: input.displayName,
      createdAt: input.now,
      updatedAt: input.now,
    })
    .onConflictDoNothing({ target: users.email })
    .returning({ id: users.id });
  return row?.id ?? null;
}

export async function updateEmailVerifiedAt(db: DbExecutor, id: string, now: Date): Promise<void> {
  await db
    .update(users)
    .set({ emailVerifiedAt: now, updatedAt: now })
    .where(and(eq(users.id, id), isNull(users.emailVerifiedAt)));
}

export async function updatePasswordHash(
  db: DbExecutor,
  id: string,
  passwordHash: string,
  now: Date,
): Promise<void> {
  await db.update(users).set({ passwordHash, updatedAt: now }).where(eq(users.id, id));
}

export async function selectUserWithPasswordById(
  db: DbExecutor,
  id: string,
): Promise<UserWithPassword | null> {
  const [row] = await db
    .select({ ...publicColumns, passwordHash: users.passwordHash })
    .from(users)
    .where(eq(users.id, id))
    .limit(1);
  return row ?? null;
}
