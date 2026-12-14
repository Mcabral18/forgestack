import type { SessionUser } from '@forgestack/shared';
import type { Db } from '../../infrastructure/database/client.js';
import { sendEmailJob } from '../../infrastructure/email/index.js';
import { enqueueOutboxJob } from '../../infrastructure/outbox/index.js';
import { AppError } from '../../shared/app-error.js';
import type { Clock } from '../../shared/clock.js';
import { sha256 } from '../../shared/crypto.js';
import { recordAuditEvent } from '../audit/index.js';
import {
  createUser,
  findUserByEmailForAuth,
  findUserById,
  markEmailVerified,
  setPasswordHash,
  setVerifiedEmail,
} from '../users/index.js';
import { SEND_PASSWORD_RESET_EMAIL_JOB, SEND_VERIFICATION_EMAIL_JOB } from './emails.js';
import { checkPasswordPolicy, type PasswordHasher } from './password.js';
import {
  consumeEmailChangeToken,
  consumeToken,
  deleteSessionsOfUser,
  findValidToken,
  supersedeTokens,
} from './repository.js';
import type { SessionService } from './sessions.js';

/** Same text whether or not the address has an account (no enumeration). */
export const ACCEPTED_MESSAGE =
  'If the address can be used, we have sent an email with the next step.';

/** Request metadata recorded with security events. */
export type RequestContext = {
  ip: string | null;
  userAgent: string | null;
  requestId: string;
};

const invalidCredentials = () =>
  new AppError('INVALID_CREDENTIALS', 401, 'Invalid email or password');

const invalidToken = () =>
  new AppError('INVALID_TOKEN', 400, 'This link is invalid or has expired.');

/** Rejects a new password that breaks the policy (STACK.md §11.4), before any hashing. */
export function assertPasswordPolicy(password: string, path = 'body.password'): void {
  const violation = checkPasswordPolicy(password);
  if (violation) {
    throw new AppError('VALIDATION_FAILED', 400, 'Request validation failed', {
      details: [{ path, issue: violation }],
    });
  }
}

export type AuthService = ReturnType<typeof createAuthService>;

export function createAuthService(deps: {
  db: Db;
  hasher: PasswordHasher;
  sessions: SessionService;
  clock: Clock;
}) {
  const { db, hasher, sessions, clock } = deps;

  return {
    /**
     * Both branches hash once and write one outbox job, so status, body and timing are the same
     * for new and existing addresses (docs/ARCHITECTURE.md → Registration).
     */
    async register(
      input: { email: string; password: string; displayName: string },
      ctx: RequestContext,
    ): Promise<void> {
      assertPasswordPolicy(input.password);
      const passwordHash = await hasher.hash(input.password);
      const now = clock();

      await db.transaction(async (tx) => {
        const userId = await createUser(tx, {
          email: input.email,
          passwordHash,
          displayName: input.displayName,
          now,
        });
        if (userId) {
          await enqueueOutboxJob(tx, { type: SEND_VERIFICATION_EMAIL_JOB, payload: { userId } });
          await recordAuditEvent(tx, {
            action: 'auth.register',
            actorId: userId,
            ip: ctx.ip,
            requestId: ctx.requestId,
          });
          return;
        }
        // The address is taken. Tell its owner (not the requester) what happened.
        const existing = await findUserByEmailForAuth(tx, input.email);
        if (!existing) return;
        await enqueueOutboxJob(
          tx,
          existing.emailVerifiedAt
            ? sendEmailJob({
                template: 'account-exists',
                to: existing.email,
                displayName: existing.displayName,
              })
            : { type: SEND_VERIFICATION_EMAIL_JOB, payload: { userId: existing.id } },
        );
      });
    },

    async verifyEmail(token: string, ctx: RequestContext): Promise<void> {
      const now = clock();
      await db.transaction(async (tx) => {
        const userId = await consumeToken(tx, 'verification', sha256(token), now);
        if (!userId) throw invalidToken();
        await markEmailVerified(tx, userId, now);
        await recordAuditEvent(tx, {
          action: 'auth.email.verify',
          actorId: userId,
          ip: ctx.ip,
          requestId: ctx.requestId,
        });
      });
    },

    /**
     * Applies an email change from the link sent to the new address. The link is the proof, so
     * no session is needed. 409 when another account took the address since the request.
     */
    async confirmEmailChange(token: string, ctx: RequestContext): Promise<void> {
      const now = clock();
      await db.transaction(async (tx) => {
        const change = await consumeEmailChangeToken(tx, sha256(token), now);
        if (!change) throw invalidToken();
        const user = await findUserById(tx, change.userId);
        if (user?.status !== 'active') throw invalidToken();
        if (!(await setVerifiedEmail(tx, user.id, change.newEmail, now))) {
          throw new AppError('CONFLICT', 409, 'This email address is now used by another account.');
        }
        await supersedeTokens(tx, 'email_change', user.id, now);
        await enqueueOutboxJob(
          tx,
          sendEmailJob({
            template: 'email-changed',
            to: user.email,
            displayName: user.displayName,
          }),
        );
        await recordAuditEvent(tx, {
          action: 'auth.email.change.complete',
          actorId: user.id,
          resourceType: 'user',
          resourceId: user.id,
          ip: ctx.ip,
          requestId: ctx.requestId,
        });
      });
    },

    /** Always "accepted": sends only for an existing, unverified account. */
    async resendVerification(email: string): Promise<void> {
      const user = await findUserByEmailForAuth(db, email);
      if (!user || user.emailVerifiedAt || user.status !== 'active') return;
      await enqueueOutboxJob(db, {
        type: SEND_VERIFICATION_EMAIL_JOB,
        payload: { userId: user.id },
      });
    },

    /**
     * Unknown email and wrong password return the same 401 after the same Argon2 work. Distinct
     * answers (unverified, disabled) are given only after the password was proven correct.
     */
    async login(
      input: { email: string; password: string; previousToken: string | undefined },
      ctx: RequestContext,
    ): Promise<{ token: string; csrfToken: string; user: SessionUser }> {
      const user = await findUserByEmailForAuth(db, input.email);
      const failure = async (actorId: string | null, reason: string) => {
        await recordAuditEvent(db, {
          action: 'auth.login.failure',
          actorId,
          metadata: { reason },
          ip: ctx.ip,
          requestId: ctx.requestId,
        });
      };

      if (!user) {
        await hasher.verifyDummy(input.password);
        await failure(null, 'unknown_account');
        throw invalidCredentials();
      }
      if (!(await hasher.verify(user.passwordHash, input.password))) {
        await failure(user.id, 'wrong_password');
        throw invalidCredentials();
      }
      if (user.status !== 'active') {
        await failure(user.id, 'account_inactive');
        throw new AppError('FORBIDDEN', 403, 'This account is not active.');
      }
      if (!user.emailVerifiedAt) {
        await failure(user.id, 'email_not_verified');
        throw new AppError(
          'EMAIL_NOT_VERIFIED',
          403,
          'Please confirm your email address before signing in.',
        );
      }

      const now = clock();
      if (hasher.needsRehash(user.passwordHash)) {
        // Transparent upgrade to the current Argon2 parameters (STACK.md §11.4).
        await setPasswordHash(db, user.id, await hasher.hash(input.password), now);
      }

      // Rotation: a login never reuses or keeps the session the browser already had.
      if (input.previousToken) await sessions.revokeByToken(input.previousToken);

      const created = await db.transaction(async (tx) => {
        const session = await sessions.create(tx, {
          userId: user.id,
          userAgent: ctx.userAgent,
          ip: ctx.ip,
        });
        await recordAuditEvent(tx, {
          action: 'auth.login.success',
          actorId: user.id,
          resourceType: 'session',
          resourceId: session.id,
          ip: ctx.ip,
          requestId: ctx.requestId,
        });
        return session;
      });

      return {
        token: created.token,
        csrfToken: created.csrfToken,
        user: { id: user.id, email: user.email, displayName: user.displayName, role: user.role },
      };
    },

    async logout(
      session: { id: string; userId: string; token: string },
      ctx: RequestContext,
    ): Promise<void> {
      await sessions.revokeByToken(session.token);
      await recordAuditEvent(db, {
        action: 'auth.logout',
        actorId: session.userId,
        resourceType: 'session',
        resourceId: session.id,
        ip: ctx.ip,
        requestId: ctx.requestId,
      });
    },

    /**
     * Always "accepted". Sends a reset link only to an existing, active account; the token is
     * created by the worker (docs/adr/0002).
     */
    async requestPasswordReset(email: string, ctx: RequestContext): Promise<void> {
      const user = await findUserByEmailForAuth(db, email);
      const known = user?.status === 'active';
      await db.transaction(async (tx) => {
        if (known) {
          await enqueueOutboxJob(tx, {
            type: SEND_PASSWORD_RESET_EMAIL_JOB,
            payload: { userId: user.id },
          });
        }
        await recordAuditEvent(tx, {
          action: 'auth.password.reset.request',
          actorId: known ? user.id : null,
          ...(known ? {} : { metadata: { reason: 'unknown_or_inactive_account' } }),
          ip: ctx.ip,
          requestId: ctx.requestId,
        });
      });
    },

    /**
     * Sets a new password with a reset token: single use, 30 min, newest link only. Every
     * session of the account is revoked, and the owner is told by email.
     */
    async confirmPasswordReset(
      input: { token: string; password: string },
      ctx: RequestContext,
    ): Promise<void> {
      assertPasswordPolicy(input.password);
      const tokenHash = sha256(input.token);
      // Cheap check first, so an invalid token never costs an Argon2 hash.
      if (!(await findValidToken(db, 'reset', tokenHash, clock()))) throw invalidToken();
      const passwordHash = await hasher.hash(input.password);

      const now = clock();
      const revoked = await db.transaction(async (tx) => {
        // The conditional UPDATE is the real check: a concurrent confirm loses here.
        const userId = await consumeToken(tx, 'reset', tokenHash, now);
        if (!userId) throw invalidToken();
        const user = await findUserById(tx, userId);
        if (user?.status !== 'active') throw invalidToken();

        await supersedeTokens(tx, 'reset', userId, now);
        await setPasswordHash(tx, userId, passwordHash, now);
        // Following the link proved control of the inbox.
        await markEmailVerified(tx, userId, now);
        const hashes = await deleteSessionsOfUser(tx, userId);
        await enqueueOutboxJob(
          tx,
          sendEmailJob({
            template: 'password-changed',
            to: user.email,
            displayName: user.displayName,
          }),
        );
        await recordAuditEvent(tx, {
          action: 'auth.password.reset.complete',
          actorId: userId,
          metadata: { revokedSessions: hashes.length },
          ip: ctx.ip,
          requestId: ctx.requestId,
        });
        return hashes;
      });
      await sessions.evict(revoked);
    },

    async sessionUser(userId: string): Promise<SessionUser> {
      const user = await findUserById(db, userId);
      if (!user) throw new AppError('UNAUTHENTICATED', 401, 'Authentication required');
      return { id: user.id, email: user.email, displayName: user.displayName, role: user.role };
    },
  };
}
