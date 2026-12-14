import type { Db } from '../../infrastructure/database/client.js';
import type { Clock } from '../../shared/clock.js';
import { deleteExpiredSessions, deleteSpentTokens, type EmailTokenKind } from './repository.js';

export const AUTH_CLEANUP_INTERVAL_MS = 24 * 60 * 60 * 1000;
const BATCH_SIZE = 1000;
/** Upper bound of batches per table and run, so one run never holds the database for long. */
const MAX_BATCHES = 100;

async function drain(deleteBatch: () => Promise<number>): Promise<number> {
  let total = 0;
  for (let i = 0; i < MAX_BATCHES; i += 1) {
    const deleted = await deleteBatch();
    total += deleted;
    if (deleted < BATCH_SIZE) break;
  }
  return total;
}

/**
 * Deletes expired sessions and used or expired email tokens (docs/SECURITY.md → Secure session
 * handling → Cleanup). Expired rows are already rejected on lookup; this only reclaims space.
 * Safe to run concurrently in several processes.
 */
export async function cleanupExpiredAuthData(
  db: Db,
  clock: Clock,
): Promise<{
  sessions: number;
  verificationTokens: number;
  resetTokens: number;
  emailChangeTokens: number;
}> {
  const now = clock();
  const tokens = (kind: EmailTokenKind) =>
    drain(() => deleteSpentTokens(db, kind, now, BATCH_SIZE));
  return {
    sessions: await drain(() => deleteExpiredSessions(db, now, BATCH_SIZE)),
    verificationTokens: await tokens('verification'),
    resetTokens: await tokens('reset'),
    emailChangeTokens: await tokens('email_change'),
  };
}
