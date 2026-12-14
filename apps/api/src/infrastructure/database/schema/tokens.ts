import { sql } from 'drizzle-orm';
import { check, index, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { bytea } from './column-types.js';
import { appSchema, users } from './users.js';

/**
 * Single-use tokens sent by email (docs/SECURITY.md → Token handling). Only `sha256(token)` is
 * stored. A token is valid while `used_at IS NULL AND expires_at > now()`.
 */
function tokenColumns() {
  return {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: bytea('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  };
}

export const emailVerificationTokens = appSchema.table(
  'email_verification_tokens',
  tokenColumns(),
  (t) => [
    uniqueIndex('email_verification_tokens_token_hash_key').on(t.tokenHash),
    index('email_verification_tokens_user_id_idx').on(t.userId),
    check('email_verification_tokens_hash_length_check', sql`octet_length(token_hash) = 32`),
  ],
);

export const passwordResetTokens = appSchema.table('password_reset_tokens', tokenColumns(), (t) => [
  uniqueIndex('password_reset_tokens_token_hash_key').on(t.tokenHash),
  index('password_reset_tokens_user_id_idx').on(t.userId),
  check('password_reset_tokens_hash_length_check', sql`octet_length(token_hash) = 32`),
]);

/**
 * Email change (docs/SECURITY.md → Email change): the link goes to the new address, and the
 * change applies only when it is opened. `new_email` is stored lower-cased.
 */
export const emailChangeTokens = appSchema.table(
  'email_change_tokens',
  { ...tokenColumns(), newEmail: text('new_email').notNull() },
  (t) => [
    uniqueIndex('email_change_tokens_token_hash_key').on(t.tokenHash),
    index('email_change_tokens_user_id_idx').on(t.userId),
    check('email_change_tokens_hash_length_check', sql`octet_length(token_hash) = 32`),
    check('email_change_tokens_new_email_length_check', sql`char_length(new_email) <= 254`),
  ],
);
