import { sql } from 'drizzle-orm';
import { check, index, inet, jsonb, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { appSchema, users } from './users.js';

/**
 * Append-only security audit trail. The application role has INSERT and SELECT only
 * (granted in the migration). Metadata must never contain secrets.
 */
export const auditLogs = appSchema.table(
  'audit_logs',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    /** Null for anonymous actions, and after the actor is deleted (the entry survives). */
    actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
    action: text('action').notNull(),
    resourceType: text('resource_type'),
    resourceId: uuid('resource_id'),
    metadata: jsonb('metadata')
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    ip: inet('ip'),
    requestId: text('request_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // Admin viewer (Phase 4d): newest first, keyset on (created_at, id), one index per filter.
    index('audit_logs_actor_id_created_at_id_idx').on(t.actorId, t.createdAt.desc(), t.id.desc()),
    index('audit_logs_resource_created_at_id_idx').on(
      t.resourceType,
      t.resourceId,
      t.createdAt.desc(),
      t.id.desc(),
    ),
    index('audit_logs_created_at_id_idx').on(t.createdAt.desc(), t.id.desc()),
    check('audit_logs_action_length_check', sql`char_length(action) between 1 and 100`),
    check('audit_logs_metadata_size_check', sql`pg_column_size(metadata) <= 4096`),
    check('audit_logs_request_id_length_check', sql`char_length(request_id) <= 64`),
  ],
);
