import { z } from 'zod';
import type { Db } from '../../infrastructure/database/client.js';
import { verifyEmailTemplate, type EmailTransport } from '../../infrastructure/email/index.js';
import { PermanentJobError, type OutboxHandlers } from '../../infrastructure/outbox/index.js';
import type { Clock } from '../../shared/clock.js';
import { generateToken, sha256 } from '../../shared/crypto.js';
import { findUserById } from '../users/index.js';
import { insertVerificationToken, supersedeVerificationTokens } from './repository.js';

export const SEND_VERIFICATION_EMAIL_JOB = 'auth.send-verification-email';
export const VERIFICATION_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

const userJobPayload = z.object({ userId: z.uuid() });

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

  return {
    async [SEND_VERIFICATION_EMAIL_JOB](rawPayload) {
      const parsed = userJobPayload.safeParse(rawPayload);
      if (!parsed.success) throw new PermanentJobError('Invalid verification email payload');

      const user = await findUserById(db, parsed.data.userId);
      // Deleted, already verified or inactive: nothing to send (idempotent).
      if (!user || user.emailVerifiedAt || user.status !== 'active') return;

      const token = generateToken();
      const now = clock();
      await db.transaction(async (tx) => {
        await supersedeVerificationTokens(tx, user.id, now);
        await insertVerificationToken(tx, {
          userId: user.id,
          tokenHash: sha256(token),
          now,
          expiresAt: new Date(now.getTime() + VERIFICATION_TOKEN_TTL_MS),
        });
      });

      const email = verifyEmailTemplate({
        displayName: user.displayName,
        link: emailLink(appOrigin, '/verify-email', token),
      });
      await transport.send({ to: user.email, ...email });
    },
  };
}
