import { sql } from 'drizzle-orm';
import { check, index, inet, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { bytea } from './column-types.js';
import { appSchema, users } from './users.js';

/**
 * Server-side sessions (STACK.md §11.2). Only SHA-256 hashes of the session token and the CSRF
 * token are stored. The raw values exist only in the cookie / SPA memory.
 */
export const sessions = appSchema.table(
  'sessions',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: bytea('token_hash').notNull(),
    csrfHash: bytea('csrf_hash').notNull(),
    /** Truncated by the application. */
    userAgent: text('user_agent'),
    ip: inet('ip'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    idleExpiresAt: timestamp('idle_expires_at', { withTimezone: true }).notNull(),
    absoluteExpiresAt: timestamp('absolute_expires_at', { withTimezone: true }).notNull(),
    /** Last time the user proved knowledge of the password (step-up). */
    reauthenticatedAt: timestamp('reauthenticated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('sessions_token_hash_key').on(t.tokenHash),
    index('sessions_user_id_idx').on(t.userId),
    index('sessions_absolute_expires_at_idx').on(t.absoluteExpiresAt),
    check('sessions_token_hash_length_check', sql`octet_length(token_hash) = 32`),
    check('sessions_csrf_hash_length_check', sql`octet_length(csrf_hash) = 32`),
    check('sessions_user_agent_length_check', sql`char_length(user_agent) <= 512`),
  ],
);
