import type { ProjectRole } from '@forgestack/shared';

/**
 * Project permissions (docs/ARCHITECTURE.md → Authorization model). Pure functions, tested as a
 * matrix. Visibility is not a permission here: a non-member never reaches these checks, because
 * every query is scoped to the caller's membership and answers 404.
 */
export type ProjectAction =
  | 'project.view'
  | 'project.update'
  | 'project.archive'
  | 'project.delete'
  | 'project.transfer'
  | 'members.view'
  | 'members.manage'
  | 'task.create'
  | 'task.update'
  | 'task.delete.any'
  | 'task.delete.own';

const ALLOWED: Readonly<Record<ProjectAction, readonly ProjectRole[]>> = {
  'project.view': ['owner', 'admin', 'member', 'viewer'],
  'project.update': ['owner', 'admin'],
  'project.archive': ['owner'],
  'project.delete': ['owner'],
  'project.transfer': ['owner'],
  'members.view': ['owner', 'admin', 'member', 'viewer'],
  'members.manage': ['owner', 'admin'],
  'task.create': ['owner', 'admin', 'member'],
  'task.update': ['owner', 'admin', 'member'],
  'task.delete.any': ['owner', 'admin'],
  'task.delete.own': ['owner', 'admin', 'member'],
};

export function can(role: ProjectRole, action: ProjectAction): boolean {
  return ALLOWED[action].includes(role);
}

const RANK: Readonly<Record<ProjectRole, number>> = { owner: 4, admin: 3, member: 2, viewer: 1 };

/**
 * "Manage members (≤ own role)": the actor may add, change or remove a member whose current
 * role (and new role, when changing) is not above their own. The owner is never managed here:
 * ownership moves only by transfer.
 */
export function canManageMember(
  actor: ProjectRole,
  target: ProjectRole | null,
  newRole?: ProjectRole,
): boolean {
  if (!can(actor, 'members.manage')) return false;
  if (target === 'owner' || newRole === 'owner') return false;
  if (target !== null && RANK[target] > RANK[actor]) return false;
  if (newRole !== undefined && RANK[newRole] > RANK[actor]) return false;
  return true;
}
