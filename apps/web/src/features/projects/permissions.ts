import type { ProjectRole } from '@forgestack/shared';

/**
 * What the UI offers to each project role. This only hides controls that would fail: the API
 * (`apps/api/src/modules/projects/policies.ts`) decides every request on its own.
 */
const RANK: Readonly<Record<ProjectRole, number>> = { owner: 4, admin: 3, member: 2, viewer: 1 };

export const canEditProject = (role: ProjectRole) => role === 'owner' || role === 'admin';
export const isOwner = (role: ProjectRole) => role === 'owner';
export const canManageMembers = (role: ProjectRole) => role === 'owner' || role === 'admin';

/** Whether `actor` may change or remove a member with role `target` (never the owner). */
export function canManageMember(actor: ProjectRole, target: ProjectRole): boolean {
  return canManageMembers(actor) && target !== 'owner' && RANK[target] <= RANK[actor];
}

/** The roles `actor` may grant: never `owner`, never above their own. */
export function grantableRoles(actor: ProjectRole): ('admin' | 'member' | 'viewer')[] {
  return (['admin', 'member', 'viewer'] as const).filter((role) => RANK[role] <= RANK[actor]);
}
