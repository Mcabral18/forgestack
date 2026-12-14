import { and, desc, eq, ilike, isNull, lt, or, sql } from 'drizzle-orm';
import type { DbExecutor } from '../../infrastructure/database/client.js';
import { users, type UserRole } from '../../infrastructure/database/schema/index.js';

export type UserRecord = {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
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

/** Sets the global role and marks the email verified (keeps an earlier verification time). */
export async function updateRoleAndVerify(
  db: DbExecutor,
  id: string,
  role: UserRole,
  now: Date,
): Promise<void> {
  await db
    .update(users)
    .set({ role, emailVerifiedAt: sql`coalesce(${users.emailVerifiedAt}, ${now})`, updatedAt: now })
    .where(eq(users.id, id));
}

/** Inserts a user with a given role and a verified email. Null when the email is taken. */
export async function insertVerifiedUser(
  db: DbExecutor,
  input: { email: string; passwordHash: string; displayName: string; role: UserRole; now: Date },
): Promise<string | null> {
  const [row] = await db
    .insert(users)
    .values({
      email: input.email,
      passwordHash: input.passwordHash,
      displayName: input.displayName,
      role: input.role,
      emailVerifiedAt: input.now,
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

export async function updateDisplayName(
  db: DbExecutor,
  id: string,
  displayName: string,
  now: Date,
): Promise<void> {
  await db.update(users).set({ displayName, updatedAt: now }).where(eq(users.id, id));
}

/** Sets a new, verified email. Throws a unique violation when another account has it. */
export async function updateEmail(
  db: DbExecutor,
  id: string,
  email: string,
  now: Date,
): Promise<void> {
  await db
    .update(users)
    .set({ email, emailVerifiedAt: now, updatedAt: now })
    .where(eq(users.id, id));
}

export type AdminUserRow = UserRecord & { createdAt: Date };

/** `%`, `_` and `\` are literal in a search term. */
function likePattern(term: string): string {
  return `%${term.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

/** Admin user list, newest first (uuidv7 ids sort by creation). Bounded by `limit`. */
export function selectUsersForAdmin(
  db: DbExecutor,
  input: {
    q?: string;
    role?: UserRole;
    status?: UserRecord['status'];
    limit: number;
    afterId?: string;
  },
): Promise<AdminUserRow[]> {
  const pattern = input.q === undefined ? undefined : likePattern(input.q);
  return db
    .select({ ...publicColumns, createdAt: users.createdAt })
    .from(users)
    .where(
      and(
        pattern === undefined
          ? undefined
          : or(ilike(users.email, pattern), ilike(users.displayName, pattern)),
        input.role === undefined ? undefined : eq(users.role, input.role),
        input.status === undefined ? undefined : eq(users.status, input.status),
        input.afterId === undefined ? undefined : lt(users.id, input.afterId),
      ),
    )
    .orderBy(desc(users.id))
    .limit(input.limit);
}
