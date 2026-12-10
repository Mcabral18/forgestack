import type { FastifyBaseLogger } from 'fastify';
import type { Redis } from 'ioredis';
import { createHmac } from 'node:crypto';
import type { Db, DbExecutor } from '../../infrastructure/database/client.js';
import type { Clock } from '../../shared/clock.js';
import { generateToken, sha256 } from '../../shared/crypto.js';
import {
  deleteSessionByTokenHash,
  insertSession,
  selectSessionByTokenHash,
  touchSession,
  type SessionRow,
} from './repository.js';

/** STACK.md §11.2. */
export const SESSION_IDLE_TIMEOUT_MS = 24 * 60 * 60 * 1000;
export const SESSION_ABSOLUTE_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
/** `last_seen_at` is written at most this often, to limit writes on busy sessions. */
export const SESSION_TOUCH_INTERVAL_MS = 5 * 60 * 1000;
/** Upper bound of the Redis cache TTL (a revocation is visible everywhere within this time). */
export const SESSION_CACHE_MAX_TTL_MS = 60 * 1000;

const CSRF_DERIVATION_LABEL = 'forgestack-csrf-v1';

/**
 * The CSRF token is derived from the session token (HMAC keyed with it), so `GET /auth/session`
 * can return it again after a page reload without the server storing it in plaintext. Only its
 * SHA-256 is stored (`sessions.csrf_hash`). See docs/SECURITY.md → Secure session handling.
 */
export function deriveCsrfToken(sessionToken: string): string {
  return createHmac('sha256', sessionToken).update(CSRF_DERIVATION_LABEL).digest('base64url');
}

export type ActiveSession = {
  id: string;
  userId: string;
  role: 'user' | 'admin';
  csrfHash: Buffer;
  reauthenticatedAt: Date;
};

export type SessionLookup =
  { status: 'active'; session: ActiveSession } | { status: 'expired' } | { status: 'invalid' };

export type SessionService = {
  /** Creates a session and returns the raw token (for the cookie) and its CSRF token. */
  create: (
    db: DbExecutor,
    input: { userId: string; userAgent: string | null; ip: string | null },
  ) => Promise<{ id: string; token: string; csrfToken: string }>;
  /** Resolves a raw cookie token. Expired sessions are deleted. */
  resolve: (token: string) => Promise<SessionLookup>;
  /** Deletes the session identified by a raw token (logout, rotation). */
  revokeByToken: (token: string) => Promise<void>;
};

type CachedSession = {
  id: string;
  userId: string;
  role: 'user' | 'admin';
  csrfHash: string;
  lastSeenAt: string;
  idleExpiresAt: string;
  absoluteExpiresAt: string;
  reauthenticatedAt: string;
};

function cacheKey(tokenHash: Buffer): string {
  return `sess:${tokenHash.toString('hex')}`;
}

function toCache(row: SessionRow): CachedSession {
  return {
    id: row.id,
    userId: row.userId,
    role: row.role,
    csrfHash: row.csrfHash.toString('base64'),
    lastSeenAt: row.lastSeenAt.toISOString(),
    idleExpiresAt: row.idleExpiresAt.toISOString(),
    absoluteExpiresAt: row.absoluteExpiresAt.toISOString(),
    reauthenticatedAt: row.reauthenticatedAt.toISOString(),
  };
}

function fromCache(value: CachedSession) {
  return {
    id: value.id,
    userId: value.userId,
    role: value.role,
    csrfHash: Buffer.from(value.csrfHash, 'base64'),
    lastSeenAt: new Date(value.lastSeenAt),
    idleExpiresAt: new Date(value.idleExpiresAt),
    absoluteExpiresAt: new Date(value.absoluteExpiresAt),
    reauthenticatedAt: new Date(value.reauthenticatedAt),
  };
}

export function createSessionService(deps: {
  db: Db;
  redis: Redis;
  clock: Clock;
  logger: Pick<FastifyBaseLogger, 'warn'>;
}): SessionService {
  const { db, redis, clock, logger } = deps;

  // Redis is an accelerator only (STACK.md §10): every failure falls back to PostgreSQL.
  async function cacheGet(key: string): Promise<CachedSession | null> {
    try {
      const raw = await redis.get(key);
      return raw ? (JSON.parse(raw) as CachedSession) : null;
    } catch (err) {
      logger.warn({ err }, 'Session cache read failed; using PostgreSQL');
      return null;
    }
  }

  async function cacheSet(key: string, value: CachedSession, ttlMs: number): Promise<void> {
    if (ttlMs <= 0) return;
    try {
      await redis.set(key, JSON.stringify(value), 'PX', Math.round(ttlMs));
    } catch (err) {
      logger.warn({ err }, 'Session cache write failed');
    }
  }

  async function cacheDelete(key: string): Promise<void> {
    try {
      await redis.del(key);
    } catch (err) {
      // The entry expires on its own within SESSION_CACHE_MAX_TTL_MS.
      logger.warn({ err }, 'Session cache delete failed; entry expires within its TTL');
    }
  }

  async function revokeHash(tokenHash: Buffer): Promise<void> {
    await deleteSessionByTokenHash(db, tokenHash);
    await cacheDelete(cacheKey(tokenHash));
  }

  return {
    async create(executor, input) {
      const now = clock();
      const token = generateToken();
      const csrfToken = deriveCsrfToken(token);
      const id = await insertSession(executor, {
        userId: input.userId,
        tokenHash: sha256(token),
        csrfHash: sha256(csrfToken),
        userAgent: input.userAgent?.slice(0, 512) ?? null,
        ip: input.ip,
        now,
        idleExpiresAt: new Date(now.getTime() + SESSION_IDLE_TIMEOUT_MS),
        absoluteExpiresAt: new Date(now.getTime() + SESSION_ABSOLUTE_LIFETIME_MS),
      });
      return { id, token, csrfToken };
    },

    async resolve(token) {
      const tokenHash = sha256(token);
      const key = cacheKey(tokenHash);
      const now = clock();

      const cached = await cacheGet(key);
      let session: ReturnType<typeof fromCache>;
      if (cached) {
        session = fromCache(cached);
      } else {
        const row = await selectSessionByTokenHash(db, tokenHash);
        if (!row) return { status: 'invalid' };
        if (row.userStatus !== 'active') {
          // A disabled or locked account loses its sessions.
          await revokeHash(tokenHash);
          return { status: 'invalid' };
        }
        session = fromCache(toCache(row));
      }

      if (now >= session.idleExpiresAt || now >= session.absoluteExpiresAt) {
        await revokeHash(tokenHash);
        return { status: 'expired' };
      }

      // Sliding idle timeout, written at most once per SESSION_TOUCH_INTERVAL_MS.
      let fresh = cached === null;
      if (now.getTime() - session.lastSeenAt.getTime() >= SESSION_TOUCH_INTERVAL_MS) {
        const idleExpiresAt = new Date(
          Math.min(now.getTime() + SESSION_IDLE_TIMEOUT_MS, session.absoluteExpiresAt.getTime()),
        );
        await touchSession(db, session.id, now, idleExpiresAt);
        session = { ...session, lastSeenAt: now, idleExpiresAt };
        fresh = true;
      }

      if (fresh) {
        const ttl = Math.min(
          SESSION_CACHE_MAX_TTL_MS,
          session.idleExpiresAt.getTime() - now.getTime(),
          session.absoluteExpiresAt.getTime() - now.getTime(),
        );
        await cacheSet(
          key,
          {
            id: session.id,
            userId: session.userId,
            role: session.role,
            csrfHash: session.csrfHash.toString('base64'),
            lastSeenAt: session.lastSeenAt.toISOString(),
            idleExpiresAt: session.idleExpiresAt.toISOString(),
            absoluteExpiresAt: session.absoluteExpiresAt.toISOString(),
            reauthenticatedAt: session.reauthenticatedAt.toISOString(),
          },
          ttl,
        );
      }

      return {
        status: 'active',
        session: {
          id: session.id,
          userId: session.userId,
          role: session.role,
          csrfHash: session.csrfHash,
          reauthenticatedAt: session.reauthenticatedAt,
        },
      };
    },

    async revokeByToken(token) {
      await revokeHash(sha256(token));
    },
  };
}
