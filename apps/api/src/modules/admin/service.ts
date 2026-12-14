import type {
  AdminListAuditLogsQuery,
  AdminListUsersQuery,
  AdminUser,
  AuditLogEntry,
  PaginationMeta,
} from '@forgestack/shared';
import { z } from 'zod';
import type { Db } from '../../infrastructure/database/client.js';
import { decodeCursor, toPage } from '../../shared/cursor.js';
import { listAuditLogs, recordAuditEvent, type AuditListRow } from '../audit/index.js';
import { listUsersForAdmin, type AdminUserRow } from '../users/index.js';

export type AdminActor = { userId: string; ip: string | null; requestId: string };
type Page<T> = { items: T[]; pagination: PaginationMeta };

const userCursorSchema = z.object({ id: z.uuid() }).strict();
const auditCursorSchema = z
  .object({
    createdAt: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/),
    id: z.uuid(),
  })
  .strict();

function toAdminUser(row: AdminUserRow): AdminUser {
  return {
    id: row.id,
    email: row.email,
    displayName: row.displayName,
    role: row.role,
    status: row.status,
    emailVerifiedAt: row.emailVerifiedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

function toEntry(row: AuditListRow): AuditLogEntry {
  return {
    id: row.id,
    action: row.action,
    actor:
      row.actorId === null
        ? null
        : { id: row.actorId, email: row.actorEmail ?? '', displayName: row.actorName ?? '' },
    resourceType: row.resourceType,
    resourceId: row.resourceId,
    metadata: row.metadata,
    ip: row.ip,
    requestId: row.requestId,
    createdAt: row.createdAt,
  };
}

/** Which filters were used, without their values (a search term may be an email address). */
function filtersUsed(query: object): string[] {
  return Object.entries(query)
    .filter(([key, value]) => value !== undefined && key !== 'limit' && key !== 'cursor')
    .map(([key]) => key)
    .sort();
}

export type AdminService = ReturnType<typeof createAdminService>;

/**
 * Global-admin reads (docs/SECURITY.md → Attack surface: /api/v1/admin/**). The route checks
 * the role; every read is audited, so "who looked at what" is itself on record. Admins see
 * accounts and the audit trail, never project content (least privilege).
 */
export function createAdminService(deps: { db: Db }) {
  const { db } = deps;

  function auditRead(
    actor: AdminActor,
    action: 'admin.user.list' | 'admin.audit.list',
    query: object,
  ) {
    return recordAuditEvent(db, {
      action,
      actorId: actor.userId,
      metadata: {
        filters: filtersUsed(query),
        page: 'cursor' in query && query.cursor ? 'next' : 'first',
      },
      ip: actor.ip,
      requestId: actor.requestId,
    });
  }

  return {
    async listUsers(actor: AdminActor, query: AdminListUsersQuery): Promise<Page<AdminUser>> {
      const after = decodeCursor(query.cursor, userCursorSchema);
      const rows = await listUsersForAdmin(db, {
        ...(query.q === undefined ? {} : { q: query.q }),
        ...(query.role === undefined ? {} : { role: query.role }),
        ...(query.status === undefined ? {} : { status: query.status }),
        limit: query.limit + 1,
        ...(after ? { afterId: after.id } : {}),
      });
      await auditRead(actor, 'admin.user.list', query);
      return toPage(rows, query.limit, toAdminUser, (row) => ({ id: row.id }));
    },

    async listAuditLogs(
      actor: AdminActor,
      query: AdminListAuditLogsQuery,
    ): Promise<Page<AuditLogEntry>> {
      const after = decodeCursor(query.cursor, auditCursorSchema);
      const { limit, cursor: _cursor, ...filters } = query;
      // Recorded first, so the viewer's own read is the newest entry it can show next time.
      await auditRead(actor, 'admin.audit.list', query);
      const rows = await listAuditLogs(db, {
        filters: Object.fromEntries(
          Object.entries(filters).filter(([, value]) => value !== undefined),
        ),
        limit: limit + 1,
        ...(after ? { after } : {}),
      });
      return toPage(rows, limit, toEntry, (row) => ({ createdAt: row.createdAt, id: row.id }));
    },
  };
}
