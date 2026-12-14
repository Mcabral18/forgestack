import { and, eq, sql, type SQL } from 'drizzle-orm';
import type { DbExecutor } from '../../infrastructure/database/client.js';
import { auditLogs, users } from '../../infrastructure/database/schema/index.js';

export type AuditRow = {
  action: string;
  actorId: string | null;
  resourceType: string | null;
  resourceId: string | null;
  metadata: Record<string, unknown>;
  ip: string | null;
  requestId: string | null;
};

export async function insertAuditLog(executor: DbExecutor, row: AuditRow): Promise<void> {
  await executor.insert(auditLogs).values(row);
}

// --- admin reader (Phase 4d) -----------------------------------------------------------------

export type AuditFilters = {
  actorId?: string;
  /** Exact action, or a prefix when it ends with a dot. */
  action?: string;
  resourceType?: string;
  resourceId?: string;
  from?: string;
  to?: string;
};

export type AuditListRow = AuditRow & {
  id: string;
  actorEmail: string | null;
  actorName: string | null;
  /** `created_at` as UTC text with microseconds: a JS Date would drop them and break keysets. */
  createdAt: string;
};

const createdAtText = sql<string>`to_char(${auditLogs.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

/** Newest first; keyset on (created_at, id), each filter served by its own index. */
export function selectAuditLogs(
  db: DbExecutor,
  input: { filters: AuditFilters; limit: number; after?: { createdAt: string; id: string } },
): Promise<AuditListRow[]> {
  const f = input.filters;
  const conditions: (SQL | undefined)[] = [
    f.actorId === undefined ? undefined : eq(auditLogs.actorId, f.actorId),
    f.action === undefined
      ? undefined
      : f.action.endsWith('.')
        ? sql`starts_with(${auditLogs.action}, ${f.action})`
        : eq(auditLogs.action, f.action),
    f.resourceType === undefined ? undefined : eq(auditLogs.resourceType, f.resourceType),
    f.resourceId === undefined ? undefined : eq(auditLogs.resourceId, f.resourceId),
    // Compared as text cast by Postgres: a JS Date would drop microseconds.
    f.from === undefined ? undefined : sql`${auditLogs.createdAt} >= ${f.from}::timestamptz`,
    f.to === undefined ? undefined : sql`${auditLogs.createdAt} < ${f.to}::timestamptz`,
    input.after === undefined
      ? undefined
      : sql`(${auditLogs.createdAt}, ${auditLogs.id}) < (${input.after.createdAt}::timestamptz, ${input.after.id}::uuid)`,
  ];
  return db
    .select({
      id: auditLogs.id,
      action: auditLogs.action,
      actorId: auditLogs.actorId,
      actorEmail: users.email,
      actorName: users.displayName,
      resourceType: auditLogs.resourceType,
      resourceId: auditLogs.resourceId,
      metadata: auditLogs.metadata,
      ip: auditLogs.ip,
      requestId: auditLogs.requestId,
      createdAt: createdAtText,
    })
    .from(auditLogs)
    .leftJoin(users, eq(users.id, auditLogs.actorId))
    .where(and(...conditions))
    .orderBy(sql`${auditLogs.createdAt} desc nulls last`, sql`${auditLogs.id} desc nulls last`)
    .limit(input.limit);
}
