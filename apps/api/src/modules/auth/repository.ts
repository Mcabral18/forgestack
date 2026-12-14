import { and, desc, eq, gt, inArray, isNotNull, isNull, lte, ne, or } from 'drizzle-orm';
import type { DbExecutor } from '../../infrastructure/database/client.js';
import {
  emailChangeTokens,
  emailVerificationTokens,
  passwordResetTokens,
  sessions,
  users,
  type UserRole,
} from '../../infrastructure/database/schema/index.js';

export type SessionRow = {
  id: string;
  userId: string;
  role: UserRole;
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

/** Deletes every session of a user (optionally keeping one) and returns their token hashes. */
export async function deleteSessionsOfUser(
  db: DbExecutor,
  userId: string,
  exceptSessionId?: string,
): Promise<Buffer[]> {
  const rows = await db
    .delete(sessions)
    .where(
      exceptSessionId
        ? and(eq(sessions.userId, userId), ne(sessions.id, exceptSessionId))
        : eq(sessions.userId, userId),
    )
    .returning({ tokenHash: sessions.tokenHash });
  return rows.map((row) => row.tokenHash);
}

/** Deletes one session, only if it belongs to the user (no IDOR). Returns its token hash. */
export async function deleteSessionOfUser(
  db: DbExecutor,
  userId: string,
  sessionId: string,
): Promise<Buffer | null> {
  const [row] = await db
    .delete(sessions)
    .where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId)))
    .returning({ tokenHash: sessions.tokenHash });
  return row?.tokenHash ?? null;
}

export type SessionSummaryRow = {
  id: string;
  userAgent: string | null;
  ip: string | null;
  createdAt: Date;
  lastSeenAt: Date;
};

/** The user's live sessions, most recently used first, bounded by `limit`. */
export async function listSessionsOfUser(
  db: DbExecutor,
  userId: string,
  now: Date,
  limit: number,
): Promise<SessionSummaryRow[]> {
  return db
    .select({
      id: sessions.id,
      userAgent: sessions.userAgent,
      ip: sessions.ip,
      createdAt: sessions.createdAt,
      lastSeenAt: sessions.lastSeenAt,
    })
    .from(sessions)
    .where(
      and(
        eq(sessions.userId, userId),
        gt(sessions.idleExpiresAt, now),
        gt(sessions.absoluteExpiresAt, now),
      ),
    )
    .orderBy(desc(sessions.lastSeenAt), desc(sessions.id))
    .limit(limit);
}

export async function updateReauthenticatedAt(
  db: DbExecutor,
  sessionId: string,
  now: Date,
): Promise<void> {
  await db.update(sessions).set({ reauthenticatedAt: now }).where(eq(sessions.id, sessionId));
}

/** Deletes up to `batchSize` expired sessions. Returns how many were deleted. */
export async function deleteExpiredSessions(
  db: DbExecutor,
  now: Date,
  batchSize: number,
): Promise<number> {
  const expired = db
    .select({ id: sessions.id })
    .from(sessions)
    .where(or(lte(sessions.idleExpiresAt, now), lte(sessions.absoluteExpiresAt, now)))
    .limit(batchSize);
  const rows = await db
    .delete(sessions)
    .where(inArray(sessions.id, expired))
    .returning({ id: sessions.id });
  return rows.length;
}

// --- Single-use email tokens (verification, password reset, email change) --------------------

export type EmailTokenKind = 'verification' | 'reset' | 'email_change';

function tokenTable(kind: EmailTokenKind) {
  switch (kind) {
    case 'verification':
      return emailVerificationTokens;
    case 'reset':
      return passwordResetTokens;
    case 'email_change':
      return emailChangeTokens;
  }
}

/** Marks the user's unused tokens as used, so only the newest link works (supersession). */
export async function supersedeTokens(
  db: DbExecutor,
  kind: EmailTokenKind,
  userId: string,
  now: Date,
): Promise<void> {
  const table = tokenTable(kind);
  await db
    .update(table)
    .set({ usedAt: now })
    .where(and(eq(table.userId, userId), isNull(table.usedAt)));
}

export async function insertToken(
  db: DbExecutor,
  kind: EmailTokenKind,
  input: { userId: string; tokenHash: Buffer; now: Date; expiresAt: Date },
): Promise<void> {
  await db.insert(tokenTable(kind)).values({
    userId: input.userId,
    tokenHash: input.tokenHash,
    createdAt: input.now,
    expiresAt: input.expiresAt,
  });
}

/** Read-only validity check (no side effect). Returns the user id or null. */
export async function findValidToken(
  db: DbExecutor,
  kind: EmailTokenKind,
  tokenHash: Buffer,
  now: Date,
): Promise<string | null> {
  const table = tokenTable(kind);
  const [row] = await db
    .select({ userId: table.userId })
    .from(table)
    .where(and(eq(table.tokenHash, tokenHash), isNull(table.usedAt), gt(table.expiresAt, now)))
    .limit(1);
  return row?.userId ?? null;
}

/**
 * Atomically consumes a valid token: single use and expiry are enforced by one conditional
 * UPDATE, so two concurrent requests cannot both succeed. Returns the user id or null.
 */
export async function consumeToken(
  db: DbExecutor,
  kind: EmailTokenKind,
  tokenHash: Buffer,
  now: Date,
): Promise<string | null> {
  const table = tokenTable(kind);
  const [row] = await db
    .update(table)
    .set({ usedAt: now })
    .where(and(eq(table.tokenHash, tokenHash), isNull(table.usedAt), gt(table.expiresAt, now)))
    .returning({ userId: table.userId });
  return row?.userId ?? null;
}

/** Deletes up to `batchSize` used or expired tokens. Returns how many were deleted. */
export async function deleteSpentTokens(
  db: DbExecutor,
  kind: EmailTokenKind,
  now: Date,
  batchSize: number,
): Promise<number> {
  const table = tokenTable(kind);
  const spent = db
    .select({ id: table.id })
    .from(table)
    .where(or(isNotNull(table.usedAt), lte(table.expiresAt, now)))
    .limit(batchSize);
  const rows = await db.delete(table).where(inArray(table.id, spent)).returning({ id: table.id });
  return rows.length;
}

/** An email change token also records the address it confirms. */
export async function insertEmailChangeToken(
  db: DbExecutor,
  input: { userId: string; newEmail: string; tokenHash: Buffer; now: Date; expiresAt: Date },
): Promise<void> {
  await db.insert(emailChangeTokens).values({
    userId: input.userId,
    newEmail: input.newEmail,
    tokenHash: input.tokenHash,
    createdAt: input.now,
    expiresAt: input.expiresAt,
  });
}

/** Consumes a valid email change token (conditional UPDATE: a concurrent confirm loses). */
export async function consumeEmailChangeToken(
  db: DbExecutor,
  tokenHash: Buffer,
  now: Date,
): Promise<{ userId: string; newEmail: string } | null> {
  const [row] = await db
    .update(emailChangeTokens)
    .set({ usedAt: now })
    .where(
      and(
        eq(emailChangeTokens.tokenHash, tokenHash),
        isNull(emailChangeTokens.usedAt),
        gt(emailChangeTokens.expiresAt, now),
      ),
    )
    .returning({ userId: emailChangeTokens.userId, newEmail: emailChangeTokens.newEmail });
  return row ?? null;
}
