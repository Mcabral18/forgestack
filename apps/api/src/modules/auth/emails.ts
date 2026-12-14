import { z } from 'zod';
import type { Db } from '../../infrastructure/database/client.js';
import {
  confirmEmailChangeTemplate,
  passwordResetTemplate,
  verifyEmailTemplate,
  type EmailTransport,
  type RenderedEmail,
} from '../../infrastructure/email/index.js';
import { PermanentJobError, type OutboxHandlers } from '../../infrastructure/outbox/index.js';
import type { Clock } from '../../shared/clock.js';
import { generateToken, sha256 } from '../../shared/crypto.js';
import { findUserByEmailForAuth, findUserById } from '../users/index.js';
import {
  insertEmailChangeToken,
  insertToken,
  supersedeTokens,
  type EmailTokenKind,
} from './repository.js';

export const SEND_VERIFICATION_EMAIL_JOB = 'auth.send-verification-email';
export const VERIFICATION_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
export const SEND_PASSWORD_RESET_EMAIL_JOB = 'auth.send-password-reset-email';
export const PASSWORD_RESET_TOKEN_TTL_MS = 30 * 60 * 1000;
export const SEND_EMAIL_CHANGE_JOB = 'auth.send-email-change';
export const EMAIL_CHANGE_TOKEN_TTL_MS = 60 * 60 * 1000;

const userJobPayload = z.object({ userId: z.uuid() });
const emailChangeJobPayload = z.object({ userId: z.uuid(), newEmail: z.email().max(254) });

/**
 * Builds a link whose token is in the URL fragment: browsers never send the fragment to a
 * server, so the token stays out of access logs, proxies and `Referer` headers.
 */
export function emailLink(appOrigin: string, path: string, token: string): string {
  // A protocol-relative path ("//host") would resolve to another host.
  if (!path.startsWith('/') || path.startsWith('//')) throw new Error('Invalid link path');
  const url = new URL(path, appOrigin);
  url.hash = `token=${token}`;
  return url.href;
}

/**
 * Outbox handlers of the auth module. Each creates its token here, inside the worker, so the
 * plaintext token exists only in memory and in the email (docs/adr/0002).
 */
export function createAuthEmailHandlers(deps: {
  db: Db;
  transport: EmailTransport;
  appOrigin: string;
  clock: Clock;
}): OutboxHandlers {
  const { db, transport, appOrigin, clock } = deps;

  /** Supersedes older links, stores the new token's hash, then sends the email. */
  async function issueTokenEmail(
    kind: EmailTokenKind,
    ttlMs: number,
    user: { id: string; email: string },
    render: (token: string) => RenderedEmail,
  ): Promise<void> {
    const token = generateToken();
    const now = clock();
    await db.transaction(async (tx) => {
      await supersedeTokens(tx, kind, user.id, now);
      await insertToken(tx, kind, {
        userId: user.id,
        tokenHash: sha256(token),
        now,
        expiresAt: new Date(now.getTime() + ttlMs),
      });
    });
    await transport.send({ to: user.email, ...render(token) });
  }

  return {
    async [SEND_VERIFICATION_EMAIL_JOB](rawPayload) {
      const parsed = userJobPayload.safeParse(rawPayload);
      if (!parsed.success) throw new PermanentJobError('Invalid verification email payload');

      const user = await findUserById(db, parsed.data.userId);
      // Deleted, already verified or inactive: nothing to send (idempotent).
      if (!user || user.emailVerifiedAt || user.status !== 'active') return;

      await issueTokenEmail('verification', VERIFICATION_TOKEN_TTL_MS, user, (token) =>
        verifyEmailTemplate({
          displayName: user.displayName,
          link: emailLink(appOrigin, '/verify-email', token),
        }),
      );
    },

    /** The confirmation link goes to the NEW address; opening it applies the change. */
    async [SEND_EMAIL_CHANGE_JOB](rawPayload) {
      const parsed = emailChangeJobPayload.safeParse(rawPayload);
      if (!parsed.success) throw new PermanentJobError('Invalid email change payload');
      const { userId, newEmail } = parsed.data;

      const user = await findUserById(db, userId);
      if (!user || user.status !== 'active' || user.email === newEmail) return;
      // Taken since the request: a link would only fail later.
      if (await findUserByEmailForAuth(db, newEmail)) return;

      const token = generateToken();
      const now = clock();
      await db.transaction(async (tx) => {
        await supersedeTokens(tx, 'email_change', user.id, now);
        await insertEmailChangeToken(tx, {
          userId: user.id,
          newEmail,
          tokenHash: sha256(token),
          now,
          expiresAt: new Date(now.getTime() + EMAIL_CHANGE_TOKEN_TTL_MS),
        });
      });
      await transport.send({
        to: newEmail,
        ...confirmEmailChangeTemplate({
          displayName: user.displayName,
          link: emailLink(appOrigin, '/confirm-email-change', token),
        }),
      });
    },

    async [SEND_PASSWORD_RESET_EMAIL_JOB](rawPayload) {
      const parsed = userJobPayload.safeParse(rawPayload);
      if (!parsed.success) throw new PermanentJobError('Invalid password reset email payload');

      const user = await findUserById(db, parsed.data.userId);
      // A locked or disabled account cannot be recovered by email.
      if (!user || user.status !== 'active') return;

      await issueTokenEmail('reset', PASSWORD_RESET_TOKEN_TTL_MS, user, (token) =>
        passwordResetTemplate({
          displayName: user.displayName,
          link: emailLink(appOrigin, '/reset-password', token),
        }),
      );
    },
  };
}
