import type { SessionListItem, SessionUser } from '@forgestack/shared';
import type { Db } from '../../infrastructure/database/client.js';
import { sendEmailJob } from '../../infrastructure/email/index.js';
import { enqueueOutboxJob } from '../../infrastructure/outbox/index.js';
import { AppError } from '../../shared/app-error.js';
import type { Clock } from '../../shared/clock.js';
import { recordAuditEvent } from '../audit/index.js';
import {
  findUserByEmailForAuth,
  findUserByIdForAuth,
  setDisplayName,
  setPasswordHash,
} from '../users/index.js';
import { SEND_EMAIL_CHANGE_JOB } from './emails.js';
import type { PasswordHasher } from './password.js';
import { deleteSessionsOfUser } from './repository.js';
import { assertPasswordPolicy, type RequestContext } from './service.js';
import { STEP_UP_WINDOW_MS, type SessionService } from './sessions.js';

/** The caller's session, as `authenticate` resolved it. */
export type CurrentSession = {
  id: string;
  userId: string;
  reauthenticatedAt: Date;
  token: string;
};

const wrongPassword = () => new AppError('REAUTH_REQUIRED', 403, 'The password is incorrect.');

export type AccountService = ReturnType<typeof createAccountService>;

/**
 * Account actions of a signed-in user (/api/v1/me and step-up). Sensitive actions follow
 * STACK.md §11.2: a password change always asks for the current password, and revoking other
 * sessions needs a password entered within the step-up window.
 */
export function createAccountService(deps: {
  db: Db;
  hasher: PasswordHasher;
  sessions: SessionService;
  clock: Clock;
}) {
  const { db, hasher, sessions, clock } = deps;

  async function loadUser(userId: string) {
    const user = await findUserByIdForAuth(db, userId);
    if (user?.status !== 'active') {
      throw new AppError('UNAUTHENTICATED', 401, 'Authentication required');
    }
    return user;
  }

  function assertRecentStepUp(session: CurrentSession): void {
    if (clock().getTime() - session.reauthenticatedAt.getTime() > STEP_UP_WINDOW_MS) {
      throw new AppError('REAUTH_REQUIRED', 403, 'Please enter your password again to continue.');
    }
  }

  return {
    /** Step-up: proves the password again, which opens the step-up window on this session. */
    async reauthenticate(
      session: CurrentSession,
      password: string,
      ctx: RequestContext,
    ): Promise<void> {
      const user = await loadUser(session.userId);
      const ok = await hasher.verify(user.passwordHash, password);
      await recordAuditEvent(db, {
        action: ok ? 'auth.reauthenticate' : 'auth.reauthenticate.failure',
        actorId: user.id,
        resourceType: 'session',
        resourceId: session.id,
        ip: ctx.ip,
        requestId: ctx.requestId,
      });
      if (!ok) throw wrongPassword();
      await sessions.markReauthenticated(session.id, session.token);
    },

    /**
     * Changes the password. Every session of the user is revoked and a new one replaces the
     * current one (rotation). The owner is told by email.
     */
    async changePassword(
      session: CurrentSession,
      input: { currentPassword: string; newPassword: string },
      ctx: RequestContext,
    ): Promise<{ token: string; csrfToken: string; user: SessionUser }> {
      const user = await loadUser(session.userId);
      if (!(await hasher.verify(user.passwordHash, input.currentPassword))) {
        await recordAuditEvent(db, {
          action: 'auth.reauthenticate.failure',
          actorId: user.id,
          metadata: { reason: 'password_change' },
          ip: ctx.ip,
          requestId: ctx.requestId,
        });
        throw wrongPassword();
      }
      assertPasswordPolicy(input.newPassword, 'body.newPassword');
      const passwordHash = await hasher.hash(input.newPassword);

      const now = clock();
      const { revoked, created } = await db.transaction(async (tx) => {
        await setPasswordHash(tx, user.id, passwordHash, now);
        const hashes = await deleteSessionsOfUser(tx, user.id);
        const newSession = await sessions.create(tx, {
          userId: user.id,
          userAgent: ctx.userAgent,
          ip: ctx.ip,
        });
        await enqueueOutboxJob(
          tx,
          sendEmailJob({
            template: 'password-changed',
            to: user.email,
            displayName: user.displayName,
          }),
        );
        await recordAuditEvent(tx, {
          action: 'auth.password.change',
          actorId: user.id,
          resourceType: 'session',
          resourceId: newSession.id,
          metadata: { revokedSessions: hashes.length },
          ip: ctx.ip,
          requestId: ctx.requestId,
        });
        return { revoked: hashes, created: newSession };
      });
      await sessions.evict(revoked);

      return {
        token: created.token,
        csrfToken: created.csrfToken,
        user: { id: user.id, email: user.email, displayName: user.displayName, role: user.role },
      };
    },

    async updateProfile(
      session: CurrentSession,
      input: { displayName: string },
      ctx: RequestContext,
    ): Promise<SessionUser> {
      const user = await loadUser(session.userId);
      await db.transaction(async (tx) => {
        await setDisplayName(tx, user.id, input.displayName, clock());
        await recordAuditEvent(tx, {
          action: 'auth.profile.update',
          actorId: user.id,
          resourceType: 'user',
          resourceId: user.id,
          metadata: { fields: ['displayName'] },
          ip: ctx.ip,
          requestId: ctx.requestId,
        });
      });
      return { id: user.id, email: user.email, displayName: input.displayName, role: user.role };
    },

    /**
     * Starts an email change (docs/SECURITY.md → Email change): needs a recent step-up. The
     * worker sends a confirmation link to the new address, and the old address is told. The
     * answer is the same whether or not another account has the new address, so this is not
     * an enumeration oracle; a taken address simply gets no link.
     */
    async requestEmailChange(
      session: CurrentSession,
      newEmail: string,
      ctx: RequestContext,
    ): Promise<void> {
      assertRecentStepUp(session);
      const user = await loadUser(session.userId);
      if (newEmail === user.email) {
        throw new AppError(
          'BUSINESS_RULE_VIOLATION',
          422,
          'This is already the email address of your account.',
        );
      }
      const taken = (await findUserByEmailForAuth(db, newEmail)) !== null;
      await db.transaction(async (tx) => {
        if (!taken) {
          await enqueueOutboxJob(tx, {
            type: SEND_EMAIL_CHANGE_JOB,
            payload: { userId: user.id, newEmail },
          });
        }
        await enqueueOutboxJob(
          tx,
          sendEmailJob({
            template: 'email-change-requested',
            to: user.email,
            displayName: user.displayName,
            newEmail,
          }),
        );
        await recordAuditEvent(tx, {
          action: 'auth.email.change.request',
          actorId: user.id,
          resourceType: 'user',
          resourceId: user.id,
          metadata: { outcome: taken ? 'address_taken' : 'link_sent' },
          ip: ctx.ip,
          requestId: ctx.requestId,
        });
      });
    },

    async listSessions(session: CurrentSession): Promise<SessionListItem[]> {
      const rows = await sessions.list(session.userId);
      return rows.map((row) => ({
        id: row.id,
        current: row.id === session.id,
        userAgent: row.userAgent,
        ip: row.ip,
        createdAt: row.createdAt.toISOString(),
        lastSeenAt: row.lastSeenAt.toISOString(),
      }));
    },

    /**
     * Revokes one of the caller's sessions. Revoking the current one is a logout; revoking
     * another needs a recent step-up. Someone else's session id answers 404, like a missing one.
     * `wasCurrent` tells the caller to clear the cookie.
     */
    async revokeSession(
      session: CurrentSession,
      sessionId: string,
      ctx: RequestContext,
    ): Promise<{ wasCurrent: boolean }> {
      const wasCurrent = sessionId === session.id;
      if (!wasCurrent) assertRecentStepUp(session);
      if (!(await sessions.revokeOne(session.userId, sessionId))) {
        throw new AppError('RESOURCE_NOT_FOUND', 404, 'Session not found');
      }
      await recordAuditEvent(db, {
        action: 'auth.session.revoke',
        actorId: session.userId,
        resourceType: 'session',
        resourceId: sessionId,
        metadata: { scope: wasCurrent ? 'current' : 'other' },
        ip: ctx.ip,
        requestId: ctx.requestId,
      });
      return { wasCurrent };
    },

    /** "Sign out everywhere else": needs a recent step-up. Returns how many were revoked. */
    async revokeOtherSessions(session: CurrentSession, ctx: RequestContext): Promise<number> {
      assertRecentStepUp(session);
      const revoked = await sessions.revokeOthers(session.userId, session.id);
      await recordAuditEvent(db, {
        action: 'auth.session.revoke',
        actorId: session.userId,
        metadata: { scope: 'others', revokedSessions: revoked },
        ip: ctx.ip,
        requestId: ctx.requestId,
      });
      return revoked;
    },
  };
}
