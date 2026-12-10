import { and, eq, gt, isNull } from 'drizzle-orm';
import type { DbExecutor } from '../../infrastructure/database/client.js';
import {
  emailVerificationTokens,
  sessions,
  users,
} from '../../infrastructure/database/schema/index.js';

export type SessionRow = {
  id: string;
  userId: string;
  role: 'user' | 'admin';
  userStatus: 'active' | 'locked' | 'disabled';
  csrfHash: Buffer;
  lastSeenAt: Date;
  idleExpiresAt: Date;
  absoluteExpiresAt: Date;
  reauthenticatedAt: Date;
};

export async function insertSession(
  db: DbExecutor,
  input: {
    userId: string;
    tokenHash: Buffer;
    csrfHash: Buffer;
    userAgent: string | null;
    ip: string | null;
    now: Date;
    idleExpiresAt: Date;
    absoluteExpiresAt: Date;
  },
): Promise<string> {
  const [row] = await db
    .insert(sessions)
    .values({
      userId: input.userId,
      tokenHash: input.tokenHash,
      csrfHash: input.csrfHash,
      userAgent: input.userAgent,
      ip: input.ip,
      createdAt: input.now,
      lastSeenAt: input.now,
      idleExpiresAt: input.idleExpiresAt,
      absoluteExpiresAt: input.absoluteExpiresAt,
      reauthenticatedAt: input.now,
    })
    .returning({ id: sessions.id });
  if (!row) throw new Error('Session insert returned no row');
  return row.id;
}

/** The session plus the owner's current role and status (re-checked on every cache miss). */
export async function selectSessionByTokenHash(
  db: DbExecutor,
  tokenHash: Buffer,
): Promise<SessionRow | null> {
  const [row] = await db
    .select({
      id: sessions.id,
      userId: sessions.userId,
      role: users.role,
      userStatus: users.status,
      csrfHash: sessions.csrfHash,
      lastSeenAt: sessions.lastSeenAt,
      idleExpiresAt: sessions.idleExpiresAt,
      absoluteExpiresAt: sessions.absoluteExpiresAt,
      reauthenticatedAt: sessions.reauthenticatedAt,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(eq(sessions.tokenHash, tokenHash))
    .limit(1);
  return row ?? null;
}

export async function touchSession(
  db: DbExecutor,
  id: string,
  now: Date,
  idleExpiresAt: Date,
): Promise<void> {
  await db.update(sessions).set({ lastSeenAt: now, idleExpiresAt }).where(eq(sessions.id, id));
}

export async function deleteSessionByTokenHash(db: DbExecutor, tokenHash: Buffer): Promise<void> {
  await db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
}

// --- Email verification tokens --------------------------------------------------------------

/** Marks the user's unused tokens as used, so only the newest link works (supersession). */
export async function supersedeVerificationTokens(
  db: DbExecutor,
  userId: string,
  now: Date,
): Promise<void> {
  await db
    .update(emailVerificationTokens)
    .set({ usedAt: now })
    .where(and(eq(emailVerificationTokens.userId, userId), isNull(emailVerificationTokens.usedAt)));
}

export async function insertVerificationToken(
  db: DbExecutor,
  input: { userId: string; tokenHash: Buffer; now: Date; expiresAt: Date },
): Promise<void> {
  await db.insert(emailVerificationTokens).values({
    userId: input.userId,
    tokenHash: input.tokenHash,
    createdAt: input.now,
    expiresAt: input.expiresAt,
  });
}

/**
 * Atomically consumes a valid token: single use and expiry are enforced by one conditional
 * UPDATE, so two concurrent requests cannot both succeed. Returns the user id or null.
 */
export async function consumeVerificationToken(
  db: DbExecutor,
  tokenHash: Buffer,
  now: Date,
): Promise<string | null> {
  const [row] = await db
    .update(emailVerificationTokens)
    .set({ usedAt: now })
    .where(
      and(
        eq(emailVerificationTokens.tokenHash, tokenHash),
        isNull(emailVerificationTokens.usedAt),
        gt(emailVerificationTokens.expiresAt, now),
      ),
    )
    .returning({ userId: emailVerificationTokens.userId });
  return row?.userId ?? null;
}
