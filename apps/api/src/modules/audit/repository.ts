import type { DbExecutor } from '../../infrastructure/database/client.js';
import { auditLogs } from '../../infrastructure/database/schema/index.js';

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
