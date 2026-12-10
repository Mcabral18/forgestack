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
} from '../users/index.js';
import { SEND_VERIFICATION_EMAIL_JOB } from './emails.js';
import { checkPasswordPolicy, type PasswordHasher } from './password.js';
import { consumeVerificationToken } from './repository.js';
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

export type AuthService = ReturnType<typeof createAuthService>;

export function createAuthService(deps: {
  db: Db;
  hasher: PasswordHasher;
  sessions: SessionService;
  clock: Clock;
}) {
  const { db, hasher, sessions, clock } = deps;

  function assertPasswordPolicy(password: string): void {
    const violation = checkPasswordPolicy(password);
    if (violation) {
      throw new AppError('VALIDATION_FAILED', 400, 'Request validation failed', {
        details: [{ path: 'body.password', issue: violation }],
      });
    }
  }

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
        const userId = await consumeVerificationToken(tx, sha256(token), now);
        if (!userId) {
          throw new AppError('INVALID_TOKEN', 400, 'This link is invalid or has expired.');
        }
        await markEmailVerified(tx, userId, now);
        await recordAuditEvent(tx, {
          action: 'auth.email.verify',
          actorId: userId,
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

    async sessionUser(userId: string): Promise<SessionUser> {
      const user = await findUserById(db, userId);
      if (!user) throw new AppError('UNAUTHENTICATED', 401, 'Authentication required');
      return { id: user.id, email: user.email, displayName: user.displayName, role: user.role };
    },
  };
}
