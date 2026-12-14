import type { DbExecutor } from '../../infrastructure/database/client.js';
import { insertAuditLog, selectAuditLogs, type AuditListRow } from './repository.js';

/**
 * Closed set of audit actions (docs/SECURITY.md → Logging and sensitive data). New features add
 * their actions here, so the set stays reviewable.
 */
export const AUDIT_ACTIONS = [
  'auth.register',
  'auth.email.verify',
  'auth.login.success',
  'auth.login.failure',
  'auth.logout',
  'auth.password.reset.request',
  'auth.password.reset.complete',
  'auth.password.change',
  'auth.session.revoke',
  'auth.reauthenticate',
  'auth.reauthenticate.failure',
  'auth.profile.update',
  'auth.email.change.request',
  'auth.email.change.complete',
  'admin.user.bootstrap',
  'admin.user.list',
  'admin.audit.list',
  'project.create',
  'project.update',
  'project.archive',
  'project.restore',
  'project.delete',
  'project.member.add',
  'project.member.role_change',
  'project.member.remove',
  'project.ownership.transfer',
  'task.create',
  'task.update',
  'task.delete',
] as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[number];

/** Keys that must never appear in audit metadata, at any depth. */
const FORBIDDEN_METADATA_KEY =
  /pass(word)?|token|secret|hash|cookie|authorization|csrf|session_?id/i;

export type AuditEvent = {
  action: AuditAction;
  actorId?: string | null;
  resourceType?: string;
  resourceId?: string;
  /** Small, non-sensitive context. Never passwords, tokens or hashes. */
  metadata?: Record<string, unknown>;
  ip?: string | null;
  requestId?: string | null;
};

function assertNoSecrets(value: unknown, path: string): void {
  if (value === null || typeof value !== 'object') return;
  for (const [key, nested] of Object.entries(value)) {
    if (FORBIDDEN_METADATA_KEY.test(key)) {
      throw new Error(`Audit metadata must not contain "${path}${key}"`);
    }
    assertNoSecrets(nested, `${path}${key}.`);
  }
}

/**
 * Appends an audit entry. Pass the business transaction so the entry commits with the change.
 * The application role can only INSERT and SELECT this table.
 */
export async function recordAuditEvent(executor: DbExecutor, event: AuditEvent): Promise<void> {
  const metadata = event.metadata ?? {};
  assertNoSecrets(metadata, '');
  await insertAuditLog(executor, {
    action: event.action,
    actorId: event.actorId ?? null,
    resourceType: event.resourceType ?? null,
    resourceId: event.resourceId ?? null,
    metadata,
    ip: event.ip ?? null,
    requestId: event.requestId ?? null,
  });
}

/** For the admin audit viewer (Phase 4d). Reading is itself audited by the caller. */
export function listAuditLogs(
  executor: DbExecutor,
  input: Parameters<typeof selectAuditLogs>[1],
): Promise<AuditListRow[]> {
  return selectAuditLogs(executor, input);
}
